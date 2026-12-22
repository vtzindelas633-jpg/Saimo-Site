/**
 * Player HLS/MSE com hls.js leve.
 * Usado no Navegador/Simulador de Desenvolvimento e como segunda tentativa.
 */

import Hls from 'hls.js';
import { Platform } from '../core/Platform';
import { Storage } from '../core/Storage';
import {
  TVPlayerInstance, PlaybackSource, PlayerEvents, AudioTrack, SubtitleTrack,
  ehMidiaProgressiva, configurarXhrHeaders,
} from './TVPlayer';

const PLAYLIST_FATAL = new Set<string>([
  Hls.ErrorDetails.MANIFEST_LOAD_ERROR,
  Hls.ErrorDetails.MANIFEST_LOAD_TIMEOUT,
  Hls.ErrorDetails.MANIFEST_PARSING_ERROR,
  Hls.ErrorDetails.LEVEL_LOAD_ERROR,
  Hls.ErrorDetails.LEVEL_EMPTY_ERROR,
]);

// Apenas o TizenAVPlayer cria uma instância isolada a cada abertura.
interface SessaoTizen {
  inicio: number;
  velocidade: number;
  pausado: boolean;
  reserva: number;
  baixaLatencia: boolean;
  aoUsarVideo: () => void;
  aoFalhar: (erro: string, transitorio: boolean) => void;
}

export class HlsPlayer implements TVPlayerInstance {
  private video: HTMLVideoElement;
  private hls: Hls | null = null;
  private events: PlayerEvents;
  private playGen = 0;
  private currentSource: PlaybackSource | null = null;
  private triedDirectFallback = false;
  /** "Continuar de onde parou": o pedido chega antes de o vídeo ter metadados e seria perdido. */
  private pendingSeek: number | null = null;

  private manifestoPronto = false;
  private removerOuvintes: (() => void)[] = [];
  constructor(videoElement: HTMLVideoElement, events: PlayerEvents, private tizen?: SessaoTizen) {
    this.video = videoElement;
    this.events = events;
    this.setupListeners();
  }

  private setupListeners() {
    const ouvir = (nome: string, callback: () => void) => {
      this.video.addEventListener(nome, callback);
      if (this.tizen) this.removerOuvintes.push(() => this.video.removeEventListener(nome, callback));
    };
    ouvir('timeupdate', () => {
      if (this.tizen && (this.pendingSeek !== null || this.video.seeking || !this.video.readyState)) return;
      this.events.onTimeUpdate?.(this.video.currentTime, this.video.duration || 0);
    });

    ouvir('waiting', () => {
      this.events.onBuffering?.(true);
    });

    ouvir('playing', () => {
      if (this.tizen && this.video.paused) return;
      this.events.onBuffering?.(false);
      // O hls.js pode recolocar o vídeo no início ao começar a carregar: confere uma vez.
      if (this.pendingSeek !== null) {
        const alvo = this.pendingSeek;
        this.pendingSeek = null;
        if (Math.abs(this.video.currentTime - alvo) > 3) this.video.currentTime = alvo;
      }
    });

    ouvir('loadedmetadata', () => {
      if (this.pendingSeek !== null) this.video.currentTime = Math.min(this.pendingSeek, this.video.duration || this.pendingSeek);
    });

    ouvir('ended', () => {
      if (!this.tizen || this.video.ended) this.events.onEnded?.();
    });

    ouvir('error', () => {
      // Com o hls.js no comando, ele mesmo se recupera dos erros de mídia e
      // avisa os fatais pelo evento dele. Repassar este derrubava a fonte que
      // estava tocando (a troca de fonte sem motivo).
      if (this.hls || !this.currentSource || (this.tizen && !this.video.error)) return;
      if (this.tizen) {
        const rede = this.video.error?.code === 2;
        this.tizen.aoFalhar(rede ? 'Erro de rede HTML5' : 'Erro de mídia HTML5', rede);
      } else this.events.onError?.('Erro no elemento de vídeo');
    });
  }

  private playDirect(source: PlaybackSource, gen: number): Promise<void> {
    if (this.tizen && this.hls && !source.isLive && this.pendingSeek === null) {
      this.pendingSeek = this.video.currentTime || null;
    }
    this.destroyHls();
    this.tizen?.aoUsarVideo();
    this.video.src = source.url;
    // Atribuir src já inicia a carga. load() aqui pode repetir a requisição.
    if (!this.tizen) this.video.load();
    else {
      this.video.playbackRate = this.tizen.velocidade;
      if (this.tizen.pausado) return Promise.resolve();
    }
    return this.video.play().catch((e: Error) => {
      if (gen !== this.playGen) return;
      if (e?.name === 'AbortError') return;
      this.events.onError?.(e?.message || 'Erro ao tocar vídeo direto');
    });
  }

  async play(source: PlaybackSource): Promise<void> {
    if (!this.tizen || this.currentSource) this.stop();
    const gen = ++this.playGen;
    this.currentSource = source;
    this.pendingSeek = this.tizen?.inicio || null;
    this.triedDirectFallback = false;

    if (!ehMidiaProgressiva(source.url) && Hls.isSupported()) {
      let retries = 0;
      // O segundo canal da Multitela usa HlsPlayer diretamente, sem sessão de AVPlay.
      const baixaLatencia = Boolean(source.isLive) && (this.tizen
        ? this.tizen.baixaLatencia
        : !Platform.isTizen || Storage.getPrefs().zeroDelay !== 'off');
      const hls = new Hls({
        enableWorker: false, // Em TVs antigas web workers podem causar overhead de memória
        lowLatencyMode: baixaLatencia,
        backBufferLength: source.isLive ? 15 : 60,
        maxBufferSize: 30 * 1000 * 1000,
        maxBufferLength: 20,
        xhrSetup: configurarXhrHeaders(source.headers),
        // Limita também o teto temporal, que por padrão cresce em streams de bitrate baixo.
        ...(this.tizen && !source.isLive ? {
          startPosition: this.tizen.inicio || -1,
          maxBufferLength: this.tizen.reserva,
          maxMaxBufferLength: this.tizen.reserva + 8,
          backBufferLength: 10,
        } : {}),
      });
      this.hls = hls;

      if (!this.tizen) {
        hls.loadSource(source.url);
        hls.attachMedia(this.video);
      }

      hls.on(Hls.Events.MANIFEST_PARSED, (_, data) => {
        if (gen !== this.playGen || (this.tizen && hls !== this.hls)) return;
        if (this.tizen) {
          this.manifestoPronto = true;
          this.video.playbackRate = this.tizen.velocidade;
        }
        if (!this.tizen?.pausado) this.video.play().catch((e: Error) => {
          if (gen !== this.playGen || e?.name === 'AbortError' || (this.tizen && hls !== this.hls)) return;
          this.events.onError?.(e?.message || 'Falha ao reproduzir HLS');
        });
        const audioTracks: AudioTrack[] = (data.audioTracks || []).map((t, idx) => ({
          index: idx,
          name: t.name || `Áudio ${idx + 1}`,
          language: t.lang || 'und',
        }));
        const subTracks: SubtitleTrack[] = (data.subtitleTracks || []).map((t, idx) => ({
          index: idx,
          name: t.name || `Legenda ${idx + 1}`,
          language: t.lang || 'und',
        }));
        this.events.onTracksReady?.(audioTracks, subTracks);
      });

      hls.on(Hls.Events.ERROR, (_, errData) => {
        if (gen !== this.playGen || !errData.fatal || (this.tizen && hls !== this.hls)) return;
        // Stream sem extensão (rádio AAC/MP3, TS cru): se não é claramente HLS, tenta <video> direto uma vez.
        const urlLower = source.url.toLowerCase();
        const explicitHls = urlLower.includes('.m3u8') || urlLower.includes('.txt') || urlLower.includes('cloudfront-net.lat');
        if (errData.details === Hls.ErrorDetails.MANIFEST_PARSING_ERROR && !explicitHls && !this.triedDirectFallback) {
          this.triedDirectFallback = true;
          void this.playDirect(source, gen);
          return;
        }
        // No VOD Samsung só o controlador externo decide reabrir após um erro fatal.
        if (this.tizen && !source.isLive) {
          const status = errData.response?.code || 0;
          const rede = errData.type === Hls.ErrorTypes.NETWORK_ERROR &&
            errData.details !== Hls.ErrorDetails.MANIFEST_PARSING_ERROR;
          const definitivo = status >= 400 && status < 500 && status !== 408 && status !== 429;
          const motivo = status >= 400 && status <= 599 ? 'HTTP ' + status : rede ? 'Erro de rede HLS' : 'Erro de mídia HLS';
          this.tizen.aoFalhar(motivo, rede && !definitivo);
          return;
        }
        if (PLAYLIST_FATAL.has(errData.details) || retries >= 3) {
          const msg = `Erro HLS fatal: ${errData.details}`;
          this.destroyHls();
          this.events.onError?.(msg);
          return;
        }
        retries++;
        if (errData.type === Hls.ErrorTypes.NETWORK_ERROR) {
          console.warn('[HlsPlayer] Erro fatal de rede, tentando recuperar...');
          this.hls?.startLoad();
        } else if (errData.type === Hls.ErrorTypes.MEDIA_ERROR) {
          console.warn('[HlsPlayer] Erro fatal de mídia, recuperando...');
          this.hls?.recoverMediaError();
        } else {
          const msg = `Erro HLS fatal: ${errData.details}`;
          this.destroyHls();
          this.events.onError?.(msg);
        }
      });
      if (this.tizen) {
        hls.loadSource(source.url);
        if (this.hls === hls) hls.attachMedia(this.video);
      }
    } else {
      await this.playDirect(source, gen);
    }
  }

  pause() {
    if (this.tizen) this.tizen.pausado = true;
    this.video.pause();
  }

  private tocavaAoSair = false;

  suspender() {
    this.tocavaAoSair = !this.video.paused && !!this.currentSource;
    if (this.tocavaAoSair) this.video.pause();
  }

  retomar() {
    if (this.tocavaAoSair) this.video.play().catch(() => {});
    this.tocavaAoSair = false;
  }

  resume() {
    if (this.tizen) {
      this.tizen.pausado = false;
      if (this.hls && !this.manifestoPronto) return;
      this.video.play().catch(e => {
        if (this.currentSource && e?.name !== 'AbortError') this.events.onError?.('Falha ao retomar vídeo');
      });
      return;
    }
    this.video.play();
  }

  seek(seconds: number) {
    if (this.tizen && this.hls && this.video.readyState < 1) this.hls.config.startPosition = seconds;
    if (this.video.readyState < 1) { this.pendingSeek = seconds; return; }
    this.pendingSeek = null;
    this.video.currentTime = Math.max(0, Math.min(seconds, this.video.duration || seconds));
  }

  private destroyHls() {
    if (this.hls) {
      try {
        this.hls.destroy();
      } catch { /* melhor esforço: segue sem */ }
      this.hls = null;
    }
  }

  stop() {
    this.playGen++;
    this.currentSource = null;
    this.destroyHls();
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  destroy() {
    for (const remover of this.removerOuvintes) remover();
    this.removerOuvintes = [];
    this.stop();
  }

  getDuration(): number {
    return this.video.duration || 0;
  }

  getCurrentTime(): number {
    return this.video.currentTime || 0;
  }

  setVelocidadeTizen(v: number): boolean {
    if (!this.tizen) return false;
    this.video.playbackRate = v;
    this.tizen.velocidade = v;
    return true;
  }

  setAudioTrack(index: number) {
    if (this.hls && index >= 0) {
      this.hls.audioTrack = index;
    }
  }

  setSubtitleTrack(index: number) {
    if (this.hls) {
      this.hls.subtitleTrack = index;
    }
  }
}
