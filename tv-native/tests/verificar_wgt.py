"""Valida o WGT Samsung real, inclusive a ordem de carregamento do AVPlay."""
import json
from pathlib import Path
import xml.etree.ElementTree as ET
from zipfile import ZipFile

raiz = Path(__file__).resolve().parents[2]
pasta = raiz / 'build/tv'
versao = json.loads((raiz / 'package.json').read_text())['version']
with ZipFile(pasta / 'SaimoTV-Samsung.wgt') as pacote:
    assert pacote.testzip() is None
    nomes = pacote.namelist()
    assert len(nomes) == len(set(nomes))
    assert not any(n.endswith(('.bak', '.p12', '.pem', '.ipk', '.ts', '.wgt')) for n in nomes)
    xml = pacote.read('config.xml')
    assert xml == (raiz / 'tv/tizen/config.xml').read_bytes().replace(b'%VERSAO%', versao.encode())
    app = ET.fromstring(xml).find('{http://tizen.org/ns/widgets}application')
    assert app.get('id') == 'SaimoTV001.SaimoTV' and app.get('required_version') == '5.5'
    assert pacote.read('icon.png') == (raiz / 'tv/tizen/icon.png').read_bytes()
    html = pacote.read('index.html').decode()
    assert 'type="module"' not in html and '<script defer src="./saimo-tv.js">' in html
    assert html.count('<script src="$WEBAPIS/webapis/webapis.js"></script>') == 1
    assert 'id="tv-video"' in html
    js = pacote.read('saimo-tv.js')
    for chave in (b'PLAYER_BUFFER_FOR_RESUME', b'zeroDelayVodTizen', b'diagnostico-tizen'):
        assert chave in js
    for pasta_publica in ['fonts', 'img']:
        origem = raiz / 'tv-native/public'
        for arq in (origem / pasta_publica).rglob('*'):
            if arq.is_file():
                assert pacote.read(str(arq.relative_to(origem))) == arq.read_bytes()
    print(f'Saimo TV {versao}, Tizen 5.5, {len(nomes)} entradas verificadas')
