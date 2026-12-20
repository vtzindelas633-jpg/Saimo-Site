import { Storage } from './Storage';

interface Leitura {
  motor: 'AVPlay' | 'HLS' | 'HTML5';
  buffer: string;
  estado: string;
  tentativas: number;
  erro: string;
}

let painel: HTMLDivElement | null = null;
let dados: Partial<Leitura> | null = null;
let ativo = false;
let tamanho = '';

function formato(motor: Leitura['motor']): string {
  try {
    if (motor === 'AVPlay') {
      const av = window.webapis?.avplay;
      if (!av || !['READY', 'PLAYING', 'PAUSED'].includes(av.getState())) return '';
      for (const faixa of av.getCurrentStreamInfo()) {
        if (faixa.type !== 'VIDEO') continue;
        const info = typeof faixa.extra_info === 'string' ? JSON.parse(faixa.extra_info) : faixa.extra_info;
        const w = Number(info.Width), h = Number(info.Height);
        if (w > 0 && h > 0) return w + ' × ' + h;
      }
    } else {
      const video = document.getElementById('tv-video') as HTMLVideoElement;
      if (video?.videoWidth) return video.videoWidth + ' × ' + video.videoHeight;
    }
  } catch { /* O fluxo pode não publicar dimensões. */ }
  return '';
}

// Só eventos do player, sem sondas de rede, gravações, relógio ou coleta por quadro.
export function diagnosticoTizen(evento: Partial<Leitura> | null): void {
  if (!evento) {
    painel?.remove();
    painel = null;
    tamanho = '';
    dados = null;
    ativo = false;
    return;
  }
  if (!dados) {
    ativo = !!Storage.getPrefs().diagnosticoTizen;
    dados = {};
  }
  if (!ativo) return;
  if (evento.estado === 'Abrindo' || (evento.motor && dados.motor !== evento.motor)) tamanho = '';
  Object.assign(dados, evento);
  if (!dados.motor) return;
  if (!painel) {
    painel = document.createElement('div');
    painel.id = 'diagnostico-tizen';
    painel.style.cssText = 'position:fixed;right:36px;top:28px;z-index:9999;pointer-events:none;' +
      'padding:12px 18px;border-radius:10px;background:rgba(0,0,0,.82);color:#fff;font-size:22px;line-height:1.4;white-space:pre-line';
    document.body.appendChild(painel);
  }
  if (!tamanho && dados.estado === 'Reproduzindo') tamanho = formato(dados.motor);
  const linhas = [[dados.motor, tamanho, dados.estado].filter(Boolean).join(' · ')];
  if (dados.buffer) linhas.push((dados.motor === 'AVPlay' ? 'Buffer inicial / retomada  ' : 'Buffer  ') + dados.buffer);
  if (dados.tentativas) linhas.push('Reconexões solicitadas  ' + dados.tentativas);
  if (dados.erro) linhas.push(navigator.onLine === false ? 'TV sem conexão de rede' : dados.erro);
  painel.textContent = linhas.join('\n');
}
