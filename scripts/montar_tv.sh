#!/bin/bash
#
# Monta os pacotes nativos do Saimo TV para Samsung (Tizen) e LG (webOS).
# 100% nativo, zero carregador remoto, zero dependência externa em runtime.
#
set -euo pipefail
cd "$(dirname "$0")/.."

VERSAO="$(python3 -c "import json;print(json.load(open('package.json'))['version'])")"
SAIDA="build/tv"
# --loja: versão das lojas oficiais (Samsung Apps TV, LG Content Store), sem
# endereços do Saimo, addons, Eventos, Apoie e aviso de versão (tv-native/src/loja.ts).
# Sai em build/tv-loja, com os mesmos nomes de arquivo.
if [ "${1:-}" = "--loja" ]; then
  export SAIMO_LOJA=1
  SAIDA="build/tv-loja"
fi
# --samsung gera apenas o WGT e não apaga pacotes de outras plataformas.
if [ "${1:-}" = "--samsung" ]; then
  rm -rf "$SAIDA/tizen" "$SAIDA/SaimoTV-Samsung.wgt"
else
  rm -rf "$SAIDA"
fi
mkdir -p "$SAIDA"

# listas.ts, compartilhado com a conta, importa também o módulo gerado do site.
# Não sobrescrever uma configuração de desenvolvimento já existente.
if [ "${1:-}" = "--samsung" ] && [ ! -f src/services/chavesListas.ts ]; then
  node scripts/chaves_site.mjs
fi

echo "==> Compilando motor nativo Smart TV (tv-native)..."
(
  cd tv-native
  if [ ! -d "node_modules" ]; then
    npm install --silent
  fi
  # Chave das listas cifradas (tv-native/src/core/chavesListas.ts, fora do Git).
  # Sem o arquivo de chaves (máquina de teste), o pacote sai com chave zerada: o app
  # não abre o envelope cifrado e busca as listas pelo caminho comum. Serve para
  # testar na TV; a versão das lojas (--loja) continua exigindo a chave de verdade.
  if ! node scripts/chaves.mjs tizen webos; then
    if [ -n "${SAIMO_LOJA:-}" ]; then echo "ERRO: a versão das lojas precisa das chaves das listas"; exit 1; fi
    echo "    AVISO: sem chaves das listas, pacote de TESTE com chave zerada."
    node -e "
      const z = '[' + Array(32).fill(0).join(', ') + ']';
      const b = \"{ id: 'sem-chave', a: \" + z + ', b: ' + z + ', c: ' + z + ' }';
      require('fs').writeFileSync('src/core/chavesListas.ts', '// Gerado por montar_tv.sh SEM chaves (pacote de teste). Fora do Git.\\nexport const CHAVES_LISTAS = {\\n  tizen: ' + b + ',\\n  webos: ' + b + ',\\n};\\n');
    "
  fi
  npm run build
)
echo "==> Transpilando bundle para ES5 (compatibilidade webOS 3/4 e Tizen antigo)..."
node scripts/tv_es5.mjs tv-native/dist/saimo-tv.js

preparar() { # preparar pasta
  local pasta="$1"
  mkdir -p "$pasta"
  cp tv-native/dist/index.html "$pasta/"
  cp tv-native/dist/saimo-tv.js "$pasta/"
  cp -R tv-native/dist/fonts tv-native/dist/img "$pasta/"
  [ -f tv-native/dist/saimo-tv.css ] && cp tv-native/dist/saimo-tv.css "$pasta/"
  # Transforma o script em defer comum para compatibilidade universal com TVs antigas (Chrome 53+) e modernas
  sed -i.bak 's/type="module" crossorigin/defer/g' "$pasta/index.html"
  rm "$pasta/index.html.bak"
  if [ -d "public/icons" ]; then
    cp -R public/icons "$pasta/"
  fi
  if [ -f "public/favicon.png" ]; then
    cp public/favicon.png "$pasta/"
  fi
}

echo "==> Samsung (Tizen Nativo)"
T="$SAIDA/tizen"; preparar "$T"
sed "s/%VERSAO%/$VERSAO/" tv/tizen/config.xml > "$T/config.xml"
# API da Samsung (webapis.avplay): sem este script a janela não tem `webapis` e o app
# cai no hls.js. O arquivo é da própria TV ($WEBAPIS é resolvido por ela), só na Samsung.
sed -i.bak 's#</head>#<script src="$WEBAPIS/webapis/webapis.js"></script></head>#' "$T/index.html"
rm "$T/index.html.bak"
grep -q 'webapis/webapis.js' "$T/index.html" || { echo "ERRO: webapis.js não entrou no index.html da Samsung"; exit 1; }
cp tv/tizen/icon.png LICENSE "$T/"
cp tv-native/node_modules/hls.js/LICENSE "$T/LICENSE-hls.js.txt"
if [ -n "${SAIMO_TIZEN_PERFIL:-}" ]; then
  command -v tizen >/dev/null || { echo "ERRO: perfil solicitado, mas falta a CLI Tizen"; exit 1; }
  # Caminhos absolutos: o tizen resolve os relativos a partir da pasta dele. O .wgt
  # sai com o nome do app do config.xml ("Saimo TV.wgt").
  tizen package -t wgt -s "$SAIMO_TIZEN_PERFIL" -o "$PWD/$SAIDA" -- "$PWD/$T" >/dev/null
  mv "$SAIDA/Saimo TV.wgt" "$SAIDA/SaimoTV-Samsung.wgt"
  echo "    assinado com o perfil $SAIMO_TIZEN_PERFIL"
else
  ( cd "$T" && zip -qr "../SaimoTV-Samsung.wgt" . -x '.*' )
  echo "    Pacote Tizen (.wgt) sem assinatura. Assine antes de instalar."
fi

if [ "${1:-}" = "--samsung" ]; then
  unzip -tq "$SAIDA/SaimoTV-Samsung.wgt"
  exit 0
fi

echo "==> LG (webOS Nativo)"
W="$SAIDA/webos"; preparar "$W"
sed "s/%VERSAO%/$VERSAO/" tv/webos/appinfo.json > "$W/appinfo.json"
# Ícones com fundo de cor sólida (exigência do QA da LG; mesma cor do iconColor) e splash.
cp tv/webos/icon.png tv/webos/largeIcon.png tv/webos/splash.png "$W/"
npx --yes -p @webosose/ares-cli ares-package "$W" -o "$SAIDA" --no-minify >/dev/null
mv "$SAIDA"/br.com.saimo.tv_*_all.ipk "$SAIDA/SaimoTV-LG.ipk"
echo "    Pacote webOS (.ipk) gerado com sucesso."

# LG 1280x720: TVs HD (sem ele a loja deixa as Full HD de fora). A interface é de 1920:
# o zoom no index.html encolhe tudo para a largura da janela.
W7="$SAIDA/webos-720"; rm -rf "$W7"; cp -R "$W" "$W7"
sed -i '' 's/"resolution": "1920x1080"/"resolution": "1280x720"/' "$W7/appinfo.json"
sips -z 720 1280 "$W7/splash.png" >/dev/null
sed -i '' 's#</head>#<script>(function(){function z(){var w=window.innerWidth||1920;if(w<1900){document.documentElement.style.zoom=String(w/1920);}}z();window.addEventListener("resize",z);})();</script></head>#' "$W7/index.html"
npx --yes -p @webosose/ares-cli ares-package "$W7" -o "$SAIDA" --no-minify >/dev/null
mv "$SAIDA"/br.com.saimo.tv_*_all.ipk "$SAIDA/SaimoTV-LG-720.ipk"
echo "    Pacote webOS 720p (.ipk) gerado com sucesso."

echo ""
echo "==> Pacotes Nativos Prontos em $SAIDA:"
ls -lh "$SAIDA"/*.wgt "$SAIDA"/*.ipk | awk '{print "  " $5 " " $9}'
