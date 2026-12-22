import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';

const codigo = buildSync({
  stdin: {
    contents: "export { PlayerFactory } from './PlayerFactory'; export { HlsPlayer } from './HlsPlayer';",
    resolveDir: fileURLToPath(new URL('../src/player/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true, format: 'cjs', platform: 'node', write: false,
  external: ['hls.js', '../core/Storage', '../core/DiagnosticoTizen', '../core/Platform'],
}).outputFiles[0].text;

const filme = { url: 'https://exemplo.invalid/filme.mp4?senha=privada', isLive: false };
const queda = 'PLAYER_ERROR_CONNECTION_FAILED';

function simular(t, prefs = {}, plataforma = { isTizen: true }, semAVPlay = false) {
  const falhas = [], diagnostico = [], motores = [], hls = [], eventos = [];
  const tempo = t.mock.timers;
  tempo.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
  let av;
  const avplay = {
    open(url) {
      av = { url, estado: 'IDLE', buffer: [], buscas: [], headers: [], faixas: [], closes: 0 };
      motores.push(av);
    },
    getState: () => av.estado,
    getDuration: () => 3600000,
    getCurrentTime: () => 0,
    getTotalTrackInfo: () => [{ type: 'AUDIO', index: 4, extra_info: '{"language":"pt"}' }],
    setBufferingParam(nome, unidade, valor) {
      av.buffer.push([av.estado, nome, unidade, valor]);
    },
    setStreamingProperty(k, v) { av.headers.push([k, v]); },
    setSelectTrack(tipo, idx) { av.faixas.push([tipo, idx]); },
    setListener(listener) { av.listener = listener; },
    prepareAsync(ok, erro) {
      const atual = av;
      atual.pronto = () => { atual.estado = 'READY'; ok(); };
      atual.erro = erro;
    },
    seekTo(ms, ok, erro) { av.buscas.push({ ms, ok, erro }); },
    play() { av.estado = 'PLAYING'; },
    pause() { av.estado = 'PAUSED'; },
    suspend() { av.anterior = av.estado; av.estado = 'NONE'; },
    restore() { av.estado = av.anterior; },
    stop() { av.estado = 'IDLE'; av.listener?.onerror(queda); },
    close() { av.closes++; av.estado = 'NONE'; },
  };
  class Hls {
    static isSupported() { return true; }
    static Events = { MANIFEST_PARSED: 'manifest', ERROR: 'error' };
    static ErrorTypes = { NETWORK_ERROR: 'network' };
    static ErrorDetails = { MANIFEST_PARSING_ERROR: 'parsing' };
    constructor(config) { this.config = config; this.eventos = {}; hls.push(this); }
    on(nome, fn) { this.eventos[nome] = fn; }
    loadSource(url) { this.url = url; }
    attachMedia() {}
    destroy() { this.destruido = true; }
  }
  const video = Object.assign(new EventTarget(), {
    style: {}, currentTime: 0, duration: 3600, readyState: 0, playbackRate: 1, paused: true,
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
    load() { this.currentTime = 0; this.readyState = 0; },
    removeAttribute() {},
  });
  const dependencias = {
    'hls.js': Hls,
    '../core/DiagnosticoTizen': { diagnosticoTizen: d => diagnostico.push(d) },
    '../core/Platform': { Platform: plataforma },
    '../core/Storage': { Storage: { getPrefs: () => ({ recuperarTizen: true, ...prefs }) } },
  };
  const mod = {};
  const janela = { webapis: semAVPlay ? {} : { avplay } };
  const doc = { documentElement: { classList: { toggle() {} } } };
  new Function('module', 'require', 'window', 'document', codigo)(mod, k => dependencias[k], janela, doc);
  const player = mod.exports.PlayerFactory.create(video, {
    onError: msg => falhas.push(msg), onEnded: () => eventos.push('fim'),
    onTracksReady: audio => eventos.push(audio[0]?.language),
  });
  t.after(() => player.destroy());
  return { player, motores, avplay, hls, video, tempo, diagnostico, falhas, eventos, HlsPlayer: mod.exports.HlsPlayer };
}

test('AVPlay só configura em IDLE, respeita o mínimo e separa VOD do ao vivo', async t => {
  const { player, motores } = simular(t, { zeroDelay: 'agressivo' });
  await player.play(filme);
  await player.play({ ...filme, isLive: true });
  assert.deepEqual(motores.map(m => m.buffer.map(b => b[3])), [[4, 8], [4, 4]]);
  for (const { buffer } of motores) {
    assert.deepEqual(buffer.map(b => b[1]), ['PLAYER_BUFFER_FOR_PLAY', 'PLAYER_BUFFER_FOR_RESUME']);
    assert.ok(buffer.every(([estado, , unidade, n]) => estado === 'IDLE' && unidade === 'PLAYER_BUFFER_SIZE_IN_SECOND' && n >= 4));
  }
});

test('reconecta duas vezes na posição certa, restaura faixas, preserva cabeçalhos e ignora erros antigos', async t => {
  const { player, motores, tempo, falhas, eventos, diagnostico } = simular(t);
  await player.play({ ...filme, referer: 'privado', userAgent: 'TV' });
  const primeiro = motores[0];
  primeiro.pronto();
  player.setAudioTrack(4);
  primeiro.listener.oncurrentplaytime(91000);
  primeiro.listener.onerror(queda);
  primeiro.listener.onerror(queda);
  primeiro.erro('atrasado');
  assert.equal(player.getCurrentTime(), 91);
  tempo.tick(999);
  assert.equal(motores.length, 1);
  tempo.tick(1);
  const segundo = motores[1];
  segundo.pronto();
  assert.deepEqual(segundo.buffer.map(b => b[3]), [8, 12]);
  assert.deepEqual(segundo.headers, primeiro.headers);
  assert.equal(segundo.buscas[0].ms, 91000);
  segundo.buscas[0].ok();
  assert.deepEqual(segundo.faixas, [['AUDIO', 4]]);
  primeiro.listener.onstreamcompleted();
  primeiro.listener.oncurrentplaytime(0);
  assert.deepEqual(eventos, ['pt', 'pt']);
  assert.equal(player.getCurrentTime(), 91);
  segundo.listener.onerror(queda);
  tempo.tick(3000);
  motores[2].listener.onerror(queda);
  tempo.tick(60000);
  assert.equal(falhas.length, 1);
  assert.deepEqual(motores.map(m => m.closes), [1, 1, 1]);
  assert.doesNotMatch(JSON.stringify(diagnostico), /https|privad/);
});

test('busca inicial travada, toques rápidos e callbacks atrasados não sobrepõem buscas', async t => {
  const { player, motores, tempo } = simular(t);
  await player.play(filme);
  player.seek(55);
  motores[0].pronto();
  player.seek(70);
  player.seek(89);
  assert.equal(motores[0].buscas.length, 1);
  tempo.tick(30000);
  tempo.tick(1000);
  motores[1].pronto();
  assert.equal(motores[1].buscas[0].ms, 89000);
  motores[0].buscas[0].ok();
  assert.equal(motores[1].estado, 'READY');
  player.seek(5000);
  motores[1].buscas[0].ok();
  motores[1].buscas[0].ok();
  assert.equal(motores[1].buscas[1].ms, 3598000);
  assert.equal(motores[1].buscas.length, 2);
  motores[1].buscas[1].ok();
  assert.equal(motores[1].estado, 'PLAYING');
});

test('sem reconexão por pausa ou suspensão, vigia detecta posição repetida e stop cancela a espera', async t => {
  const { player, motores, tempo } = simular(t);
  await player.play(filme);
  motores[0].pronto();
  player.pause();
  tempo.tick(60000);
  player.suspender();
  tempo.tick(60000);
  player.retomar();
  assert.equal(motores[0].estado, 'PAUSED');
  player.resume();
  motores[0].listener.oncurrentplaytime(2000);
  tempo.tick(15000);
  motores[0].listener.oncurrentplaytime(2000);
  tempo.tick(15000);
  assert.equal(motores[0].closes, 1);
  player.stop();
  tempo.tick(60000);
  assert.equal(motores.length, 1);
});

test('fim prematuro avisa erro com recuperação desligada, fim real é emitido uma vez', async t => {
  const { player, motores, falhas, eventos, tempo } = simular(t, { recuperarTizen: false });
  await player.play(filme);
  motores[0].pronto();
  motores[0].listener.onstreamcompleted();
  tempo.tick(60000);
  assert.equal(falhas.length, 1);
  assert.equal(motores.length, 1);
  await player.play(filme);
  motores[1].pronto();
  motores[1].listener.oncurrentplaytime(3599000);
  motores[1].listener.onstreamcompleted();
  motores[1].listener.onstreamcompleted();
  tempo.tick(60000);
  assert.deepEqual(eventos, ['pt', 'pt', 'fim']);
  assert.equal(motores.length, 2);
});

test('formato incompatível alterna uma vez para HLS e preserva tempo, sem sobrepor rede', async t => {
  const { player, motores, hls, video, falhas, tempo } = simular(t);
  await player.play({ url: 'https://exemplo.invalid/filme.m3u8' });
  motores[0].pronto();
  motores[0].listener.oncurrentplaytime(120000);
  motores[0].listener.onerror('PLAYER_ERROR_NOT_SUPPORTED_FORMAT');
  assert.equal(hls[0].config.startPosition, 120);
  video.readyState = 1;
  video.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(video.currentTime, 120);
  hls[0].eventos.error(null, { type: 'network', fatal: true, response: { code: 403 } });
  tempo.tick(60000);
  assert.equal(hls.length, 1);
  assert.ok(hls[0].destruido);
  assert.deepEqual(falhas, ['HTTP 403']);
});

test('sem AVPlay o vídeo direto mantém velocidade e posição na reconexão', async t => {
  const { player, video, tempo, motores } = simular(t, {}, { isTizen: true }, true);
  await player.play(filme);
  player.setVelocidade(1.5);
  video.readyState = 1;
  video.currentTime = 84;
  video.dispatchEvent(new Event('timeupdate'));
  video.error = { code: 2 };
  video.dispatchEvent(new Event('error'));
  tempo.tick(1000);
  video.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(video.currentTime, 84);
  assert.equal(video.playbackRate, 1.5);
  assert.equal(motores.length, 0);
});

test('navegador mantém a configuração original e o controle direto da velocidade', async t => {
  const { player, motores, hls, diagnostico } = simular(t, {}, { isTizen: false });
  await player.play({ url: 'https://exemplo.invalid/filme.m3u8' });
  assert.equal(player.setVelocidade, undefined);
  assert.equal(motores.length, 0);
  assert.equal(hls[0].config.backBufferLength, 60);
  assert.equal(hls[0].config.maxMaxBufferLength, undefined);
  await player.play({ url: 'https://exemplo.invalid/canal.m3u8', isLive: true });
  assert.equal(hls[1].config.lowLatencyMode, true);
  assert.deepEqual(diagnostico, []);
});

test('retomada HLS aguarda manifesto e uma busca feita durante reconexão vence a posição anterior', async t => {
  const { player, hls, video, tempo, motores } = simular(t);
  await player.play({ url: 'https://exemplo.invalid/filme.txt' });
  player.suspender();
  player.retomar();
  assert.equal(video.paused, true);
  hls[0].eventos.manifest(null, {});
  assert.equal(video.paused, false);
  video.readyState = 1;
  video.currentTime = 120;
  video.dispatchEvent(new Event('timeupdate'));
  hls[0].eventos.error(null, { type: 'network', fatal: true });
  player.seek(200);
  tempo.tick(1000);
  assert.equal(hls[1].config.startPosition, 200);
  hls[0].eventos.error(null, { type: 'network', fatal: true });
  hls[1].eventos.error(null, { type: 'media', fatal: true });
  motores[0].pronto();
  assert.equal(motores[0].buscas[0].ms, 200000);
});

test('troca de título cancela prepare antigo e seleção de áudio espera a busca e o fim da pausa', async t => {
  const { player, motores, falhas } = simular(t);
  await player.play(filme);
  await player.play({ url: 'https://exemplo.invalid/novo.mp4' });
  motores[0].pronto();
  motores[0].erro('NotSupportedError');
  motores[1].pronto();
  player.seek(30);
  player.pause();
  player.setAudioTrack(4);
  motores[1].buscas[0].ok();
  assert.equal(motores[1].estado, 'PAUSED');
  assert.deepEqual(motores[1].faixas, []);
  player.resume();
  assert.deepEqual(motores[1].faixas, [['AUDIO', 4]]);
  assert.deepEqual(falhas, []);
});

test('AVPlay ignora relógio antigo após seek, pausa, restore e reconexão', async t => {
  const { player, motores, tempo, avplay } = simular(t);
  await player.play(filme);
  const primeiro = motores[0];
  primeiro.pronto();
  primeiro.listener.oncurrentplaytime(400000);
  player.seek(100);
  primeiro.buscas[0].ok();
  primeiro.listener.oncurrentplaytime(400000);
  assert.equal(player.getCurrentTime(), 100);
  primeiro.listener.oncurrentplaytime(98500);
  assert.equal(player.getCurrentTime(), 98.5);
  player.pause();
  tempo.tick(30000);
  primeiro.listener.oncurrentplaytime(0);
  assert.equal(player.getCurrentTime(), 98.5);
  player.resume();
  player.suspender();
  tempo.tick(30000);
  avplay.restore = () => { primeiro.estado = 'PLAYING'; primeiro.listener.oncurrentplaytime(0); };
  player.retomar();
  assert.equal(player.getCurrentTime(), 98.5);
  primeiro.listener.onerror(queda);
  tempo.tick(1000);
  const segundo = motores[1];
  segundo.pronto();
  assert.equal(segundo.buscas[0].ms, 98500);
  tempo.tick(10000);
  segundo.buscas[0].ok();
  segundo.listener.oncurrentplaytime(0);
  assert.equal(player.getCurrentTime(), 98.5);
  segundo.listener.oncurrentplaytime(99000);
  assert.equal(player.getCurrentTime(), 99);
  player.seek(0);
  segundo.buscas[1].ok();
  segundo.listener.oncurrentplaytime(0);
  assert.equal(player.getCurrentTime(), 0);
});

test('baixa latência HLS segue Zero Delay ao vivo somente na Samsung', async t => {
  const canal = { url: 'https://exemplo.invalid/canal.txt', isLive: true };
  const prefs = { zeroDelay: 'off', zeroDelayVodTizen: true };
  const { player, hls } = simular(t, prefs);
  await player.play(canal);
  assert.equal(hls[0].config.lowLatencyMode, false);
  prefs.zeroDelay = 'agressivo';
  await player.play(canal);
  assert.equal(hls[1].config.lowLatencyMode, true);
  await player.play({ ...canal, isLive: false });
  assert.equal(hls[2].config.lowLatencyMode, false);
});

test('segundo canal da Multitela Samsung respeita Zero Delay sem ocupar o AVPlay', async t => {
  const prefs = { zeroDelay: 'off' };
  const { video, HlsPlayer, hls, motores } = simular(t, prefs);
  const segundo = new HlsPlayer(video, {});
  t.after(() => segundo.destroy());
  const canal = { url: 'https://exemplo.invalid/canal.m3u8', isLive: true };
  await segundo.play(canal);
  assert.equal(hls[0].config.lowLatencyMode, false);
  prefs.zeroDelay = 'equilibrado';
  await segundo.play(canal);
  assert.equal(hls[1].config.lowLatencyMode, true);
  assert.equal(motores.length, 0);
});
