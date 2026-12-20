/** Samsung Tizen. Um único motor por vez, com AVPlay como primeira opção. */
import type { Json } from '../core/json';
import Hls from 'hls.js';
import { Storage, TVPreferences } from '../core/Storage';
import { diagnosticoTizen } from '../core/DiagnosticoTizen';
import {
  TVPlayerInstance, PlaybackSource, PlayerEvents, AudioTrack, SubtitleTrack,
  devePreferirHlsJs, ehMidiaProgressiva, exigeCabecalho,
} from './TVPlayer';
import { HlsPlayer } from './HlsPlayer';
import { bufferTizen } from './BufferTizen';

type Motor = 'avplay' | 'hls';
const INTERVALOS = [1000, 3000];
// O timeout padrão do AVPlay é 20 s. Dá margem ao firmware antes de intervir.
const PRAZO_SEM_AVANCO = 30000;
const PRAZO_RELOGIO_ANTIGO = 8000;

export class TizenAVPlayer implements TVPlayerInstance {
  private rect = [0, 0, 1920, 1080];
  private avplay: Json = window.webapis?.avplay;
  private fallbackHls: HlsPlayer | null = null;
  private backend: Motor | null = null;
  private currentSource: PlaybackSource | null = null;
  private prefs: TVPreferences;
  private triedHls = false;
  private triedAvplay = false;
  private playGen = 0;
  private currentDuration = 0;
  private currentPosition = 0;
  private isPrepared = false;
  private velocidade = 1;
  private pausado = false;
  private suspenso = false;
  private terminou = false;
  private tentativas = 0;
  private proximo: Motor | null = null;
  private reconexao: ReturnType<typeof setTimeout> | undefined;
  private vigia: ReturnType<typeof setInterval> | undefined;
  private ultimoAvanco = 0;
  private validarPosicaoAte = 0;
  private buscando = false;
  private destino: number | null = null;
  private audio: number | null = null;
  private legenda: number | null = null;
  private audioPendente = false;
  private legendaPendente = false;

  constructor(private video: HTMLVideoElement, private events: PlayerEvents) {}

  private setMseActive(active: boolean) {
    document.documentElement.classList.toggle('tizen-mse-ativo', active);
    if (active) {
      const [x, y, w, h] = this.rect;
      Object.assign(this.video.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    }
  }

  async play(source: PlaybackSource): Promise<void> {
    this.stop();
    this.currentSource = source;
    this.prefs = Storage.getPrefs();
    this.suspenso = !!document.hidden;
    const usarHls = !this.avplay || (devePreferirHlsJs(source) && Hls.isSupported());
    this.abrir(usarHls ? 'hls' : 'avplay');
  }

  private abrir(motor: Motor) {
    const source = this.currentSource;
    if (!source) return;
    if (this.suspenso) { this.proximo = motor; return; }
    this.proximo = null;
    this.backend = motor;
    const gen = this.playGen;
    const [inicio, retomada] = bufferTizen(this.prefs, !!source.isLive, this.tentativas);
    this.vigiar();
    this.setMseActive(motor === 'hls');
    diagnosticoTizen({ motor: motor === 'hls' ? 'HLS' : 'AVPlay', estado: 'Abrindo', tentativas: this.tentativas, erro: '' });
    if (motor === 'hls') {
      this.startHls(source, gen, retomada);
    } else {
      this.startAvplay(source, gen, inicio, retomada);
    }
  }

  /** Invalida antes de liberar: stop/close também podem disparar eventos síncronos. */
  private liberar() {
    ++this.playGen;
    clearInterval(this.vigia);
    clearTimeout(this.reconexao);
    this.reconexao = undefined;
    this.proximo = null;
    this.buscando = false;
    this.audioPendente = this.legendaPendente = false;
    this.destino = null;
    this.isPrepared = false;
    const anterior = this.backend;
    this.backend = null;
    if (anterior === 'avplay') {
      try { this.avplay.stop(); } catch { /* ainda preparando */ }
      try { this.avplay.close(); } catch { /* já fechado */ }
    }
    if (this.fallbackHls) {
      this.fallbackHls.destroy();
      this.fallbackHls = null;
      this.video.playbackRate = 1;
      this.setMseActive(false);
    }
  }

  private falhar(gen: number, erro: string, transitorio = true) {
    const source = this.currentSource;
    const motor = this.backend;
    if (!source || !motor || gen !== this.playGen || this.terminou) return;
    this.liberar();
    const espera = INTERVALOS[this.tentativas];
    if (!source.isLive && transitorio && this.prefs.recuperarTizen && espera !== undefined) {
      this.tentativas++;
      diagnosticoTizen({ estado: 'Reconectando', tentativas: this.tentativas, erro });
      this.proximo = motor;
      const vez = this.playGen;
      this.reconexao = setTimeout(() => {
        if (vez !== this.playGen) return;
        this.reconexao = undefined;
        if (!this.pausado && !this.suspenso) this.abrir(motor);
      }, espera);
      this.events.onBuffering?.(true);
      return;
    }
    // Não enviar uma fonte com cabeçalhos exclusivos do AVPlay ao <video>.
    if (!this.triedAvplay && this.avplay) {
      this.abrir('avplay');
    } else if (!this.triedHls && Hls.isSupported() && !exigeCabecalho(source) &&
               !ehMidiaProgressiva(source.url) && !source.clearKey && !/\.mpd([?#]|$)/i.test(source.url)) {
      this.abrir('hls');
    } else {
      diagnosticoTizen({ estado: 'Erro', erro });
      this.events.onBuffering?.(false);
      this.events.onError?.(erro);
    }
  }

  /** Não usa pedidos de teste. Eventos repetidos no mesmo ponto não contam como avanço. */
  private vigiar() {
    clearInterval(this.vigia);
    if (!this.backend || this.currentSource?.isLive || this.pausado || this.suspenso || this.terminou) return;
    const gen = this.playGen;
    this.ultimoAvanco = Date.now();
    if (this.currentPosition > 0) this.validarPosicaoAte = this.ultimoAvanco + PRAZO_RELOGIO_ANTIGO;
    this.vigia = setInterval(() => {
      if (this.playGen !== gen || Date.now() - this.ultimoAvanco < PRAZO_SEM_AVANCO) return;
      if (this.isPrepared && !this.buscando) {
        // Evita reabrir quando apenas a notificação de tempo do firmware se perdeu.
        try {
          const atual = this.avplay.getCurrentTime() / 1000;
          if (atual > this.currentPosition) { this.atualizar(atual, this.currentDuration); return; }
        } catch { /* motor sem resposta */ }
      }
      this.falhar(gen, this.buscando ? 'Busca sem resposta' : 'Reprodução sem avanço');
    }, 3000);
  }

  private atualizar(pos: number, duracao: number) {
    if (!Number.isFinite(pos) || pos < 0 || this.buscando || this.pausado || this.suspenso || this.terminou) return;
    const agora = Date.now();
    // O mesmo listener ainda pode receber o relógio antigo depois do callback de seekTo.
    // Mesma margem da PlayerScreen para o quadro-chave, sem filtrar saltos ao vivo.
    if (this.validarPosicaoAte > agora && !this.currentSource?.isLive &&
        ((pos === 0 && this.currentPosition > 0) || Math.abs(pos - this.currentPosition) > 6)) return;
    if (pos > this.currentPosition) this.ultimoAvanco = agora;
    this.currentPosition = pos;
    if (duracao > 0 && Number.isFinite(duracao)) this.currentDuration = duracao;
    this.events.onTimeUpdate?.(pos, this.currentDuration);
  }

  private buffering(ativo: boolean) {
    if (this.terminou || this.suspenso || this.pausado) return;
    diagnosticoTizen({ estado: ativo ? 'Carregando' : 'Reproduzindo' });
    this.events.onBuffering?.(ativo);
  }

  private concluir() {
    if (this.terminou || this.buscando || this.suspenso) return;
    if (this.currentSource?.isLive || this.currentPosition < this.currentDuration - 30) {
      this.falhar(this.playGen, 'Transmissão interrompida');
      return;
    }
    this.terminou = true;
    clearInterval(this.vigia);
    diagnosticoTizen({ estado: 'Concluído' });
    this.events.onEnded?.();
  }

  private startHls(source: PlaybackSource, gen: number, retomada: number) {
    this.triedHls = true;
    const reserva = source.isLive ? 20 : retomada * 2;
    diagnosticoTizen({ motor: 'HLS', buffer: `Alvo ${reserva} s` });
    const player = new HlsPlayer(this.video, {
      onTimeUpdate: (c, d) => { if (gen === this.playGen) this.atualizar(c, d); },
      onBuffering: b => { if (gen === this.playGen) this.buffering(b); },
      onEnded: () => { if (gen === this.playGen) this.concluir(); },
      onTracksReady: (a, s) => { if (gen === this.playGen) this.faixas(a, s); },
      onError: () => this.falhar(gen, 'Falha ao reproduzir vídeo', false),
    }, {
      inicio: source.isLive ? 0 : this.currentPosition,
      baixaLatencia: this.prefs.zeroDelay !== 'off',
      velocidade: this.velocidade, pausado: this.pausado, reserva,
      aoFalhar: (erro, transitorio) => this.falhar(gen, erro, transitorio),
      aoUsarVideo: () => {
        if (gen === this.playGen) diagnosticoTizen({ motor: 'HTML5', buffer: 'Nativo' });
      },
    });
    this.fallbackHls = player;
    void player.play(source).catch(() => this.falhar(gen, 'Falha ao abrir vídeo'));
  }

  private configurarBuffer(inicio: number, retomada: number) {
    const aplicar = (opcao: string, valor: number) => {
      try {
        if (this.avplay.getState() !== 'IDLE') return 'TV';
        this.avplay.setBufferingParam(opcao, 'PLAYER_BUFFER_SIZE_IN_SECOND', valor);
        return valor + ' s';
      } catch { return 'TV'; }
    };
    const inicial = aplicar('PLAYER_BUFFER_FOR_PLAY', inicio);
    const reposicao = aplicar('PLAYER_BUFFER_FOR_RESUME', retomada);
    diagnosticoTizen({ motor: 'AVPlay', buffer: inicial + ' / ' + reposicao });
  }

  private startAvplay(source: PlaybackSource, gen: number, inicio: number, retomada: number) {
    this.triedAvplay = true;
    if (this.currentPosition > 0 && !source.isLive) this.destino = this.currentPosition;
    try {
      this.avplay.open(source.url);
      try {
        this.avplay.setDisplayRect(...this.rect);
        this.avplay.setDisplayMethod('PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO');
      } catch { /* opcional */ }
      this.configurarBuffer(inicio, retomada);

      // Headers (Referer, User-Agent e proxyHeaders.request de addons Stremio)
      const headerMap: Record<string, string> = {};
      if (source.headers) {
        const keys = Object.keys(source.headers);
        for (let i = 0; i < keys.length; i++) {
          const k = keys[i];
          const v = source.headers[k];
          if (k && v) headerMap[k] = v;
        }
      }
      if (source.referer && !headerMap.Referer && !headerMap.referer) {
        headerMap.Referer = source.referer;
      }
      const ua = source.userAgent || headerMap['User-Agent'] || headerMap['user-agent'];
      if (ua) {
        try { this.avplay.setStreamingProperty?.('USER_AGENT', ua); } catch { /* melhor esforço: segue sem */ }
        delete headerMap['User-Agent'];
        delete headerMap['user-agent'];
      }
      const headerKeys = Object.keys(headerMap);
      if (headerKeys.length > 0) {
        let customHeaders = '';
        for (let i = 0; i < headerKeys.length; i++) {
          const k = headerKeys[i];
          customHeaders += `${k}: ${headerMap[k]}\r\n`;
        }
        try { this.avplay.setStreamingProperty?.('CUSTOM_MESSAGE', customHeaders); } catch { /* melhor esforço: segue sem */ }
      }

      // ClearKey DRM para canais e filmes DASH protegidos
      if (source.clearKey) {
        const [kid, key] = source.clearKey.split(':');
        if (kid && key) {
          const drmParam = JSON.stringify({
            drm_type: 'CLEARKEY',
            keys: [{ key_id: kid, key: key }],
          });
          try { this.avplay.setDrm?.('CLEARKEY', 'SetProperties', drmParam); } catch { /* melhor esforço: segue sem */ }
        }
      }

      this.avplay.setListener({
        onbufferingstart: () => { if (gen === this.playGen) this.buffering(true); },
        onbufferingcomplete: () => {
          if (gen === this.playGen && this.isPrepared && !this.buscando) this.buffering(false);
        },
        oncurrentplaytime: (ms: number) => {
          if (gen === this.playGen && this.isPrepared) this.atualizar(ms / 1000, this.currentDuration);
        },
        onstreamcompleted: () => { if (gen === this.playGen) this.concluir(); },
        onerror: (tipo: string) => {
          if (tipo === 'PLAYER_ERROR_NONE') return;
          switch (tipo) {
            case 'PLAYER_ERROR_CONNECTION_FAILED': return this.falhar(gen, 'Falha na conexão com o servidor');
            case 'PLAYER_ERROR_SEEK_FAILED': return this.falhar(gen, 'Falha na busca');
            case 'PLAYER_ERROR_INVALID_STATE':
            case 'PLAYER_ERROR_INVALID_OPERATION': return this.falhar(gen, 'Estado inválido do AVPlay', false);
            case 'PLAYER_ERROR_NOT_SUPPORTED_FILE':
            case 'PLAYER_ERROR_NOT_SUPPORTED_FORMAT': return this.falhar(gen, 'Formato incompatível', false);
            case 'PLAYER_ERROR_INVALID_URI':
            case 'PLAYER_ERROR_NO_SUCH_FILE': return this.falhar(gen, 'Fonte indisponível', false);
            default: this.falhar(gen, 'Erro AVPlay', false);
          }
        },
      });
      this.avplay.prepareAsync(
        () => {
          if (gen !== this.playGen || this.isPrepared) return;
          this.isPrepared = true;
          try {
            const duracao = this.avplay.getDuration() / 1000;
            if (Number.isFinite(duracao) && duracao > 0) this.currentDuration = duracao;
          } catch { /* sem duração */ }
          this.executarBusca();
        },
        (err: Json) => {
          if (this.isPrepared) return;
          const permanente = /NotSupported|Invalid|NOT_SUPPORTED|INVALID_|NO_SUCH_FILE/.test(err?.name || err);
          this.falhar(gen, 'Falha ao preparar vídeo', !permanente);
        }
      );
    } catch {
      this.falhar(gen, 'Falha ao abrir AVPlay', false);
    }
  }

  // A Samsung não permite comandos durante seekTo. Aplica o último destino,
  // a intenção de pausa e as faixas somente depois do callback correspondente.
  private executarBusca() {
    if (this.buscando || !this.isPrepared || this.suspenso) return;
    const gen = this.playGen;
    const alvo = this.destino;
    this.destino = null;
    if (alvo !== null) {
      const ms = Math.round(this.limitar(alvo) * 1000);
      this.currentPosition = ms / 1000;
      this.buscando = true;
      this.ultimoAvanco = Date.now();
      let finalizada = false;
      const fim = (ok: boolean) => {
        if (gen !== this.playGen || finalizada) return;
        finalizada = true;
        this.buscando = false;
        if (!ok && this.destino === null) {
          this.falhar(gen, 'Falha na busca');
          return;
        }
        if (ok) this.validarPosicaoAte = Date.now() + PRAZO_RELOGIO_ANTIGO;
        if (this.destino === ms / 1000) this.destino = null;
        this.executarBusca();
      };
      try { this.avplay.seekTo(ms, () => fim(true), () => fim(false)); }
      catch { fim(false); }
      return;
    }
    this.sincronizar();
  }

  private sincronizar() {
    if (!this.isPrepared || this.buscando || this.suspenso) return;
    const gen = this.playGen;
    try {
      const estado = this.avplay.getState();
      const inicio = estado === 'READY';
      if (inicio || (estado === 'PAUSED' && !this.pausado)) this.avplay.play();
      if (gen !== this.playGen) return;
      if (inicio) {
        if (this.velocidade !== 1) this.aplicarVelocidadeAvplay(this.velocidade);
        this.extractTracks();
      }
      if (gen !== this.playGen) return;
      if (this.audioPendente && !this.pausado) this.setAudioTrack(this.audio);
      if (this.legendaPendente) this.setSubtitleTrack(this.legenda);
      if (this.pausado && estado !== 'PAUSED') this.avplay.pause();
      if (!this.pausado) this.buffering(false);
    } catch { this.falhar(gen, 'Falha ao iniciar AVPlay'); }
  }

  private extractTracks() {
    try {
      const audio: AudioTrack[] = [];
      const subs: SubtitleTrack[] = [];
      for (const track of this.avplay.getTotalTrackInfo()) {
        if (track.type !== 'AUDIO' && track.type !== 'TEXT') continue;
        let info = track.extra_info;
        if (typeof info === 'string') {
          try { info = JSON.parse(info); } catch { info = null; }
        }
        const lang = info?.language || info?.track_lang;
        const lista = track.type === 'AUDIO' ? audio : subs;
        const tipo = track.type === 'AUDIO' ? 'Áudio' : 'Legenda';
        lista.push({ index: track.index, name: lang || tipo + ' ' + (lista.length + 1), language: lang || 'und' });
      }
      this.faixas(audio, subs);
    } catch { /* sem dados de faixas */ }
  }

  private faixas(audio: AudioTrack[], subs: SubtitleTrack[]) {
    if (audio.some(t => t.index === this.audio)) this.setAudioTrack(this.audio);
    if (subs.some(t => t.index === this.legenda)) this.setSubtitleTrack(this.legenda);
    this.events.onTracksReady?.(audio, subs);
  }

  pause() {
    this.pausado = true;
    clearInterval(this.vigia);
    diagnosticoTizen({ estado: 'Pausado' });
    if (this.fallbackHls) this.fallbackHls.pause();
    else this.sincronizar();
  }

  resume() {
    this.pausado = false;
    if (this.suspenso) return;
    if (this.proximo && this.reconexao === undefined) { this.abrir(this.proximo); return; }
    this.vigiar();
    if (this.fallbackHls) this.fallbackHls.resume();
    else this.executarBusca();
  }

  suspender() {
    if (this.suspenso) return;
    this.suspenso = true;
    clearInterval(this.vigia);
    if (this.fallbackHls) { this.fallbackHls.pause(); return; }
    if (this.backend !== 'avplay') return;
    if (this.isPrepared && !this.buscando) {
      try { this.avplay.suspend(); return; } catch { /* reabre ao voltar */ }
    }
    this.liberar();
    this.proximo = 'avplay';
  }

  retomar() {
    if (!this.suspenso) return;
    this.suspenso = false;
    if (this.proximo && this.reconexao === undefined) {
      if (!this.pausado) this.abrir(this.proximo);
      return;
    }
    if (this.isPrepared) {
      this.validarPosicaoAte = Date.now() + PRAZO_RELOGIO_ANTIGO;
      try { this.avplay.restore(); }
      catch {
        this.liberar();
        this.abrir('avplay');
        return;
      }
    }
    if (!this.pausado) this.resume();
  }

  private aplicarVelocidadeAvplay(v: number): boolean {
    try { this.avplay.setSpeed(v); return true; }
    catch { return false; }
  }

  setVelocidade(v: number): boolean {
    if (v === this.velocidade) return true;
    const fonte = this.currentSource;
    if (this.fallbackHls) {
      this.fallbackHls.setVelocidadeTizen(v);
    } else if (v !== 1 && fonte && !fonte.isLive && !fonte.clearKey && !exigeCabecalho(fonte)) {
      // AVPlay usa avanço inteiro sem áudio. O elemento de vídeo preserva o som.
      this.velocidade = v;
      this.liberar();
      this.abrir('hls');
      return true;
    } else {
      // setSpeed recebe apenas os inteiros documentados, não taxas fracionárias.
      if (![1, 2, 4, 8, 16].includes(v)) return false;
      if (this.isPrepared && (this.suspenso || this.buscando || !this.aplicarVelocidadeAvplay(v))) return false;
    }
    this.velocidade = v;
    return true;
  }

  private limitar(seconds: number) {
    const limite = this.currentDuration > 2 ? this.currentDuration - 2 : seconds;
    return Math.max(0, Math.min(seconds, limite));
  }

  seek(seconds: number) {
    if (!this.currentSource || !Number.isFinite(seconds)) return;
    if (this.terminou) { this.terminou = false; this.vigiar(); }
    this.currentPosition = this.limitar(seconds);
    this.ultimoAvanco = Date.now();
    this.validarPosicaoAte = this.ultimoAvanco + PRAZO_RELOGIO_ANTIGO;
    if (this.fallbackHls) this.fallbackHls.seek(this.currentPosition);
    else if (this.backend === 'avplay') {
      this.destino = this.currentPosition;
      this.executarBusca();
    }
  }

  stop() {
    this.liberar();
    this.currentSource = null;
    this.pausado = this.suspenso = this.terminou = false;
    this.triedAvplay = this.triedHls = false;
    this.audio = this.legenda = null;
    this.velocidade = 1;
    this.validarPosicaoAte = 0;
    this.currentPosition = this.currentDuration = this.tentativas = 0;
    diagnosticoTizen(null);
  }

  setRect(x: number, y: number, w: number, h: number) {
    this.rect = [x, y, w, h];
    if (this.fallbackHls) this.setMseActive(true);
    if (this.backend !== 'avplay' || this.buscando || this.suspenso) return;
    try { this.avplay.setDisplayRect(x, y, w, h); } catch { /* ainda sem vídeo */ }
  }

  destroy() { this.stop(); }
  getDuration() { return this.currentDuration; }
  getCurrentTime() { return this.currentPosition; }

  setAudioTrack(index: number) {
    this.audio = index;
    if (this.fallbackHls) { this.fallbackHls.setAudioTrack(index); return; }
    if (!this.isPrepared) return;
    // Em PAUSED a API só permite selecionar texto.
    this.audioPendente = this.buscando || this.suspenso || this.pausado;
    if (!this.audioPendente) {
      try { this.avplay.setSelectTrack('AUDIO', index); } catch { /* indisponível */ }
    }
  }

  setSubtitleTrack(index: number) {
    this.legenda = index;
    if (this.fallbackHls) { this.fallbackHls.setSubtitleTrack(index); return; }
    if (!this.isPrepared) return;
    this.legendaPendente = this.buscando || this.suspenso;
    if (!this.legendaPendente && index !== -1) {
      try { this.avplay.setSelectTrack('TEXT', index); } catch { /* indisponível */ }
    }
  }
}
