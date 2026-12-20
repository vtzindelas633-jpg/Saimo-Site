# Saimo TV para Samsung TU8000

Base oficial [3.9.0](https://github.com/SaimoTV/saimo-downloads/releases/tag/v3.9.0), código em `90b2d8e`. A variante deste fork mantém o identificador `SaimoTV001.SaimoTV` e o requisito Tizen 5.5. A montagem é a completa, sem a opção de loja.

## Instalação pelo celular

1. Na release deste fork, baixe **SaimoTV-Samsung.wgt**. O arquivo de código-fonte e o ZIP do Actions não são instaláveis. Se o painel aceitar URL, use o endereço do arquivo WGT.
2. Use um instalador de confiança que assine o WGT para a TV. O WGT oficial 3.9.0 e o deste fork são distribuídos sem os arquivos de assinatura. Um painel que só transfere arquivos não resolve a assinatura. A compatibilidade depende do painel e do firmware.
3. Prefira a opção de atualizar o app existente com o mesmo certificado de autor. Se o painel pedir para desinstalar, pare e confira o backup dos dados e o certificado. Uma reinstalação pode apagar as configurações locais.

A [documentação Samsung](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/creating-certificates.html) descreve o perfil com certificado de autor e certificado de distribuidor associado ao DUID da TV. Nenhuma chave privada ou senha de certificado é usada no fluxo público deste fork.

O repositório público não contém as chaves de listas do projeto. O script original gera um pacote de teste quando elas faltam. As fontes, listas pessoais, contas, favoritos e os mecanismos de catálogo continuam no aplicativo. A disponibilidade de conteúdo que só exista em listas cifradas depende das chaves do mantenedor. A versão sem chave usa o caminho comum das listas e evita consultar o envelope que não conseguiria abrir.

## Ajustes na TV

Em **Ajustes → Reprodução**, o alto desempenho e a recuperação automática começam ligados. Zero Delay para filmes e séries, diagnóstico e a desativação completa das animações começam desligados. O ajuste de Zero Delay ao vivo é independente.

| Buffer AVPlay para filmes e séries | Início | Retomada |
| --- | --- | --- |
| Automático | 4 s | 8 s |
| Automático após interrupção com nova tentativa | 8 s | 12 s |
| Equilibrado | 5 s | 8 s |
| Estabilidade máxima | 8 s | 12 s |
| Zero Delay | 4 s | 4 s |

São parâmetros solicitados ao [AVPlay](https://developer.samsung.com/smarttv/develop/api-references/samsung-product-api-references/avplay-api.html#AVPlayManager-setBufferingParam) enquanto está em IDLE. O firmware pode usar os próprios valores. O diagnóstico indica “TV” quando o ajuste é recusado. A resolução exibida vem da primeira informação válida do fluxo. O player mantém a seleção nativa do fluxo adaptativo, sem impor redução de resolução, transcodificação ou conversão de quadros. O AVPlay controla o áudio e o vídeo. A preferência de Áudio Inteligente da edição TV foi preservada, sem adicionar um compressor JavaScript ao caminho nativo.

Uma interrupção temporária de VOD pode gerar duas novas tentativas na mesma fonte, após 1 e 3 segundos. A detecção de falta de progresso considera 30 segundos sem avanço e não atua em pausa ou segundo plano. O player distingue erros de estado, mídia e conexão quando a API permite. Um erro de conexão isolado não identifica o responsável. Compare outras fontes e use **Ajustes → Verificar conexão**. Códigos HTTP do servidor aparecem quando disponíveis no HLS.

## Compilação e verificação

O fluxo **Samsung Tizen 5.5** executa `bash scripts/montar_tv.sh --samsung`, valida a sintaxe ES5, verifica tipos e roda os testes de reprodução e a leitura do WGT. Para a verificação de tipos, a biblioteca ES2019 inclui as declarações de trimStart, trimEnd e flatMap. O aplicativo já tem polyfills para esses métodos.

O artefato contém só `SaimoTV-Samsung.wgt`. Ao enviar uma tag `samsung-tu8000-*`, o Actions publica esse mesmo arquivo como pré-release. A execução em branches não cria releases.

Para os testes opcionais de interface, use Playwright com Chromium e execute `node tv-native/tests/interface-tizen.cjs` e `node tv-native/tests/telas-tizen.cjs` após a montagem. Os testes usam dados simulados. Eles não medem a decodificação, o sincronismo audiovisual nem o desempenho na TU8000.

Para conferir na TV, use o mesmo título e a mesma fonte antes e depois. Compare início, avanço e retrocesso em sequência, retomada após pausa, troca de faixa, legendas, saída e retorno pelo botão Home, episódios e uma interrupção breve da rede. Repita em 1080p e 4K, com diferentes taxas de quadros. Registre motor, resolução informada, modo de buffer e reconexões. Não inclua endereços com tokens ou credenciais.
