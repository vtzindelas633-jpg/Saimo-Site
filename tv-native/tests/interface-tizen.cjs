// Teste local opcional com Playwright e Chromium. Não abre servidores externos.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const raiz = path.resolve(__dirname, '../../build/tv/tizen');

async function verificar(browser, samsung) {
  const erros = [], pedidos = [];
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  page.setDefaultTimeout(4000);
  page.on('pageerror', erro => { erros.push(erro.message); console.error(erro.message); });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.host === 'tv.test') {
      if (url.pathname.includes('$WEBAPIS')) return route.fulfill({contentType:'text/javascript', body:''});
      return route.fulfill({path: path.join(raiz, url.pathname)});
    }
    if (url.pathname === '/v1/temas') return route.fulfill({json:{temas:[{id:'azul',nome:'Azul',autor:'TV'}]}});
    if (url.pathname === '/v1/temas/azul/aparelho') return route.fulfill({json:{
      tema:{layout:{menu:{posicao:'lateral',recolhido:true,disposicao:null}},
        cores:{primaria:'#E50914FF'},fundo:{cor:{gradiente:['#000000FF','#111111FF']}}},
      arquivos:[],sha:'123'}});
    pedidos.push(url.pathname);
    if (url.pathname === '/catalogo.txt') {
      return route.fulfill({contentType:'text/plain', body: 'Canal: Teste\nFonte: https://teste.invalid/live.m3u8\n'});
    }
    return route.fulfill({status:404,body:''});
  });
  await page.addInitScript(tizen => {
    if (tizen) {
      window.tizen = { tvinputdevice: { registerKey() {} } };
      let state = 'NONE', listener;
      window.calls = [];
      window.webapis = { avplay: {
        getState: () => state,
        open() { window.calls.push('open'); state = 'IDLE'; },
        setListener(l) { listener = l; },
        setBufferingParam(_,unit,n) { window.calls.push([state,unit,n]); },
        setDisplayRect() {}, setDisplayMethod() {},
        prepareAsync(ok) { setTimeout(() => { state = 'READY'; ok(); }, 10); },
        getDuration: () => 0, getTotalTrackInfo: () => [],
        getCurrentStreamInfo: () => [{type:'VIDEO',extra_info:'{"Width":"1920","Height":"1080"}'}],
        play() { state = 'PLAYING'; listener.oncurrentplaytime(1000); },
        stop() { state = 'IDLE'; }, close() { window.calls.push('close'); state = 'NONE'; },
      }};
    }
    localStorage.setItem('saimo-boas-vindas-feito','1');
    localStorage.setItem('saimo_zero_delay_off_v1','1');
    if (!localStorage.getItem('saimo_tv_prefs')) localStorage.setItem('saimo_tv_prefs',
      JSON.stringify({zeroDelay:'agressivo',audioInteligente:false,urlCanais:'https://listas.invalid/'}));
  }, samsung);
  await page.goto('https://tv.test/index.html');
  const ajustes = async () => {
    await page.locator('[data-tab-id="ajustes"]').click();
    await page.locator('#setting-grupo-reproducao').click();
    await page.locator('#setting-regionais.nav-focused').waitFor();
  };
  if (samsung) {
    const tecla = k => page.keyboard.press(k);
    await page.locator('[data-tab-id="ajustes"]').click();
    await page.locator('#setting-grupo-aparencia').click();
    await page.locator('#setting-temas.nav-focused').waitFor();
    await tecla('Enter');
    await page.getByText('Azul · TV').waitFor();
    await tecla('ArrowDown');
    assert.equal(await page.locator('aside h2').innerText(),'Azul');
    await tecla('Enter');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('saimo_tema'))?.id === 'azul');
    assert.equal(await page.locator('html').getAttribute('data-menu'),'esquerda');
    assert.equal(await page.locator('#tv-menu-tabs').evaluate(e => getComputedStyle(e).flexDirection),'column');
    assert.ok(await page.locator('#menu-tab-perfil .tv-perfil-avatar').isVisible());
    assert.ok(await page.locator('[data-tema-fundo]').evaluate(e => e.parentElement.style.backgroundImage.includes('gradient')));
    await tecla('Enter');
    await tecla('Escape');
    await page.locator('#setting-temas.nav-focused').waitFor();
    await tecla('Enter');
    await tecla('Enter');
    assert.equal(await page.evaluate(() => localStorage.getItem('saimo_tema')), null);
    await tecla('Escape');
    assert.equal(await page.locator('html').getAttribute('data-menu'),null);
    await page.locator('#setting-grupo-perfis').click();
    await page.locator('#setting-perfis').click();
    await page.locator('.tv-perfil.editando.nav-focused').waitFor();
    await tecla('Enter');
    await tecla('Enter');
    await page.locator('#perfil-nome:focus').waitFor();
    await tecla('Backspace');
    assert.equal(await page.inputValue('#perfil-nome'), '');
    await page.keyboard.insertText('Vitória');
    await tecla('Enter');
    const salvar = page.locator('[data-acao="salvar"].nav-focused');
    for (let i = 0; i < 18 && !(await page.locator(".tv-perfis-acoes .nav-focused").count()); i++) await tecla("ArrowDown");
    if (!(await salvar.count())) await tecla("ArrowLeft");
    await salvar.waitFor();
    await tecla('Enter');
    await page.reload();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('saimo-perfis'))[0].nome),'Vitória');
  }
  await ajustes();
  const valor = id => page.locator('#setting-' + id + ' .tv-settings-item-value').innerText();
  assert.equal(await valor('audio-inteligente'),'Desativado');
  if (samsung) {
    assert.equal(await valor('zeroDelayVodTizen'), 'Desativado');
    assert.equal(await valor('recuperarTizen'), 'Ativado');
    assert.equal(await valor('bufferTizen'), 'Automático');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await page.locator('#setting-bufferTizen.nav-focused').waitFor();
    for (const nome of ['Equilibrado','Estabilidade máxima','Automático']) {
      await page.keyboard.press('Enter');
      assert.equal(await valor('bufferTizen'), nome);
      assert.equal(await page.locator('#setting-bufferTizen.nav-focused').count(),1);
    }
    await page.locator('#setting-semAnimacoesTizen').click();
    await page.locator('#setting-diagnosticoTizen').click();
    await page.evaluate(() => localStorage.setItem('saimo_tema', JSON.stringify({
      id: 'teste', tema: { fundo: { video: 'fundo' } }, padroes: {}, urls: { fundo: 'https://teste.invalid/fundo.mp4' },
    })));
    await page.reload();
    await page.locator('html.tizen-sem-animacoes.tizen-alto-desempenho').waitFor();
    const fundo = page.locator('video[data-tema-fundo]');
    await fundo.waitFor({state:'attached'});
    assert.equal(await fundo.getAttribute('src'), null);
    await ajustes();
    await page.locator('#setting-semAnimacoesTizen').click();
    assert.equal(await fundo.getAttribute('src'), 'https://teste.invalid/fundo.mp4');
    const prefs = await page.evaluate(() => JSON.parse(localStorage.getItem('saimo_tv_prefs')));
    assert.equal(prefs.zeroDelay,'agressivo');
    assert.equal(prefs.audioInteligente,false);
    assert.equal(prefs.zeroDelayVodTizen,false);
    await page.locator('[data-tab-id="ao_vivo"]').click();
    await page.getByText(/AVPlay.*1920 × 1080.*Reproduzindo/).waitFor();
    assert.equal(await fundo.getAttribute('src'), null);
    assert.equal(await fundo.isVisible(), false);
    await page.locator('[data-tab-id="inicio"]').click();
    assert.equal(await fundo.getAttribute('src'), 'https://teste.invalid/fundo.mp4');
    await page.locator('#diagnostico-tizen').waitFor({state:'detached'});
    const calls = await page.evaluate(() => window.calls);
    assert.deepEqual(calls,['open',['IDLE','PLAYER_BUFFER_SIZE_IN_SECOND',4],['IDLE','PLAYER_BUFFER_SIZE_IN_SECOND',4],'close']);
    assert.equal(pedidos.filter(p => p === '/c/k').length,0);
  } else {
    assert.equal(await page.locator('#setting-bufferTizen').count(),0);
    assert.equal(await page.locator('html.tizen-alto-desempenho').count(),0);
  }
  assert.deepEqual(erros,[]);
  console.log(samsung ? 'Tizen simulado' : 'Navegador sem Tizen', 'OK');
  await page.close();
}

(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',headless:true});
  try { await verificar(browser,true); await verificar(browser,false); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
