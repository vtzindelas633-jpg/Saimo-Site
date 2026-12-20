// Opcional. Requer as dependências de tv-native, Playwright e Chromium.
// node /caminho/para/tv-native/tests/telas-tizen.cjs
// CHROMIUM pode apontar para outro executável. Todos os pedidos são locais.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { build } = require('esbuild');
const { chromium } = require('playwright');

async function compilarTelas() {
  const modulos = [
    'core/State', 'core/Storage', 'core/Platform', 'core/SpatialNav', 'core/Api',
    'core/MinhasListas', 'core/Addons', 'components/Rail', 'screens/GuideScreen',
    'screens/PlayerScreen', 'screens/LiveScreen',
  ];
  const exportacoes = modulos.map(m => `export { ${path.basename(m)} } from './${m}';`);
  const pacote = await build({
    stdin: {
      contents: ["import './core/polyfills';", ...exportacoes].join('\n'),
      resolveDir: path.resolve(__dirname, '../src'),
      loader: 'ts',
    },
    bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'SaimoTest',
    // O catálogo de teste é texto local. Não requer chaves geradas na montagem.
    plugins: [{
      name: 'catalogo-simulado',
      setup(bundler) {
        bundler.onLoad({ filter: /[\\/]core[\\/]cofre\.ts$/ }, () => ({
          contents: 'export function fetchDasListas(url, bases, init) { return window.fetch(url, init); }',
        }));
      },
    }],
  });
  return pacote.outputFiles[0].text;
}

async function verificarTelas() {
  const {
    State, Storage, Platform, SpatialNav, Api, Addons, MinhasListas,
    Rail, GuideScreen, PlayerScreen, LiveScreen,
  } = window.SaimoTest;

  function verificar(condicao, mensagem) {
    if (!condicao) throw new Error(mensagem);
    console.log('OK ' + mensagem);
  }

  const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));
  const canal = i => ({
    name: 'Teste ' + i, category: 'Canal', number: i + 1, id: String(i),
    variants: [{ url: 'teste.m3u8' }],
  });
  Platform.isTizen = Platform.altoDesempenhoTizen = true;

  // O pedido antigo termina por último, inclusive após troca de lista ou perfil.
  const pendentes = [];
  MinhasListas.canais = () => new Promise(resolve => pendentes.push(resolve));
  Api.canaisDeAddon = async () => [];
  const antigo = Api.fetchChannels();
  const compartilhado = Api.fetchChannels();
  verificar(pendentes.length === 1, 'telas simultâneas compartilham o pedido');
  const novo = Api.fetchChannels(true);
  verificar(pendentes.length === 2, 'atualização explícita inicia uma nova leitura');
  pendentes[1]([canal(2)]);
  await novo;
  pendentes[0]([canal(1)]);
  verificar((await antigo)[0].id === '2' && (await compartilhado)[0].id === '2' &&
    Api.getCachedChannelsSync()[0].id === '2', 'resposta atrasada não substitui a atualização');

  const antesDaTroca = Api.fetchChannels(true);
  MinhasListas.listas = () => [{ id: 'lista', ativa: true, link: 'https://tv.test/lista' }];
  const aposTroca = Api.fetchChannels();
  verificar(pendentes.length === 4, 'troca de lista separa as requisições');
  pendentes[2]([canal(3)]);
  pendentes[3]([canal(4)]);
  verificar((await aposTroca)[0].id === '4' && (await antesDaTroca)[0].id === '4',
    'pedido antigo acompanha a lista nova ainda pendente');

  const antesDoPerfil = Api.fetchChannels(true);
  localStorage.setItem('saimo-perfis', JSON.stringify([{ id: 'teste', nome: 'Teste' }]));
  localStorage.setItem('saimo-perfil-ativo', 'teste');
  const perfilNovo = Api.fetchChannels();
  verificar(pendentes.length === 6, 'troca de perfil não reaproveita o pedido anterior');
  pendentes[5]([canal(6)]);
  await perfilNovo;
  pendentes[4]([canal(5)]);
  verificar((await antesDoPerfil)[0].id === '6', 'perfil antigo não repõe os canais anteriores');

  // Uma cópia local da mesma origem ainda serve quando a rede cai.
  MinhasListas.canais = async () => [];
  const downloads = [];
  window.fetch = () => new Promise(resolve => downloads.push(nome => resolve({
    ok: true, text: async () => 'Canal: ' + nome + '\nFonte: https://tv.test/canal.m3u8\n',
  })));
  Storage.savePrefs({ urlCanais: 'https://tv.test/a/' });
  const origemA = Api.fetchChannels();
  Storage.savePrefs({ urlCanais: 'https://tv.test/b/' });
  const origemB = Api.fetchChannels();
  downloads[1]('B');
  await origemB;
  downloads[0]('A');
  await origemA;
  verificar(Storage.getCachedChannels()?.[0].name === 'B', 'resposta tardia não substitui o cache em disco');
  window.fetch = async () => { throw new Error('Sem conexão'); };
  Storage.savePrefs({ urlCanais: 'https://tv.test/b/' });
  Api.channelsCache = [];
  verificar((await Api.fetchChannels(true))[0]?.name === 'B', 'cache da mesma origem funciona offline');
  Storage.savePrefs({ urlCanais: 'https://tv.test/c/' });
  verificar(Api.getCachedChannelsSync().length === 0, 'outra origem não recebe canais antigos');

  // A TU8000 ignora loading="lazy". Conferimos a atribuição efetiva do src.
  const rail = new Rail('Episódios');
  document.body.appendChild(rail.getElement());
  rail.setCards(Array.from({ length: 120 }, (_, i) => ({
    title: 'Episódio ' + i, id: String(i), image: '/ep' + i + '.jpg', onClick() {},
  })));
  verificar(rail.getElement().querySelectorAll('img[src]').length === 8,
    '120 episódios começam com 8 capas');
  SpatialNav.focus(document.getElementById('card-95'));
  verificar(document.querySelector('#card-95 img').hasAttribute('src'), 'foco no episódio 95 carrega a capa');

  State.channels = Array.from({ length: 500 }, (_, i) => canal(i));
  State.currentScreen = 'guide';
  Api.fetchEPG = async () => {};
  const guia = new GuideScreen();
  document.body.appendChild(guia.getElement());
  guia.enter();
  verificar(document.querySelectorAll('.tv-guide-channel-item').length === 32, 'guia abre com 32 de 500 canais');
  for (let i = 1; i < 500; i++) SpatialNav.focus(document.getElementById('guide-ch-' + i), false);
  verificar(SpatialNav.getCurrent().id === 'guide-ch-499', 'guia alcança o último canal');
  guia.leave();
  verificar(!document.querySelectorAll('.tv-guide-channel-item').length, 'saída libera os itens do guia');

  let posicao = 0;
  const fontes = [], buscas = [];
  const player = {
    async play(fonte) { fontes.push(fonte.url); posicao = 0; },
    seek(s) { buscas.push(s); posicao = s; },
    getCurrentTime: () => posicao, getDuration: () => 700,
    stop() {}, pause() {}, resume() {}, setSubtitleTrack() {}, setAudioTrack() {},
  };
  Addons.fetchMediaSubtitles = async () => [];
  Addons.hasStreamAddons = () => false;
  const vod = new PlayerScreen(player);
  State.currentScreen = 'player';
  State.currentVOD = { title: 'Título', isSeries: false, sources: ['1.mp4', '2.mp4'] };
  document.body.appendChild(vod.getElement());
  await vod.enter();
  posicao = 24;
  State.emit('player-erro');
  await esperar(0);
  verificar(fontes.join(',') === '1.mp4,2.mp4' && buscas[0] === 24, 'troca de fonte em 24 s');

  vod.osd.hide();
  const tempo = document.getElementById('osd-cur-time');
  const anterior = tempo.textContent;
  vod.osd.updateProgress(121, 700);
  verificar(tempo.textContent === anterior, 'OSD oculto não escreve no DOM');
  vod.osd.show();
  verificar(tempo.textContent === '02:01', 'OSD visível recupera progresso');
  State.emit('app-oculto');
  verificar(vod.saveProgressTimer === undefined, 'suspensão cancela relógio de progresso');
  State.emit('app-visivel');
  verificar(vod.saveProgressTimer !== undefined, 'retomada reativa relógio de progresso');

  vod.externalSubtitles = [{ url: '/legenda.srt' }];
  let terminar;
  window.fetch = async () => ({ ok: true, text: () => new Promise(resolve => { terminar = resolve; }) });
  const pedido = vod.activateExternalSubtitle(0);
  await esperar(0);
  vod.clearExternalSubtitles();
  terminar('1\n00:00:21,000 --> 00:00:27,000\nlegenda');
  await pedido;
  verificar(vod.subTimer === undefined && vod.currentSubCues.length === 0, 'legenda antiga ignorada');

  window.fetch = async () => ({
    ok: true, text: async () => '1\n00:00:02,000 --> 00:00:04,000\nolá\n\n2\n00:00:21,000 --> 00:00:27,000\ntchau',
  });
  await vod.activateExternalSubtitle(0);
  await esperar(300);
  verificar(vod.subTextoEl.textContent === 'tchau', 'legenda atual');
  posicao = 3;
  await esperar(300);
  verificar(vod.subTextoEl.textContent === 'olá', 'legenda após rebobinar');
  vod.leave();
  verificar(!vod.subTimer && !vod.saveProgressTimer, 'saída cancela relógios do VOD');

  const live = new LiveScreen(player);
  document.body.appendChild(live.getElement());
  State.currentScreen = 'live';
  Api.fetchChannels = async () => State.channels;
  State.canalEscolhido = true;
  live.enter();
  live.handleNumericInput('2');
  live.leave();
  State.currentScreen = 'home';
  await esperar(1600);
  verificar(fontes.length === 3, 'saída cancela canal numérico pendente');
}

async function executar() {
  const executablePath = process.env.CHROMIUM || (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const erros = [];
    page.on('pageerror', erro => erros.push(erro.message));
    page.on('console', msg => { if (msg.type() === 'log') console.log(msg.text()); });
    await page.route('**/*', route => route.fulfill({
      contentType: 'text/html', body: '<html><body><video id="tv-video"></video></body></html>',
    }));
    await page.goto('https://tv.test');
    await page.addScriptTag({ content: await compilarTelas() });
    await page.evaluate(verificarTelas);
    assert.deepEqual(erros, []);
  } finally {
    await browser.close();
  }
}

executar().catch(erro => { console.error(erro); process.exitCode = 1; });
