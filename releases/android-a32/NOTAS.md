Build independente de **Saimo 3.9.4 para celulares ARM64** (Android 7 ou superior), com foco no Galaxy A32 4G. Base [SaimoTV-Android 4ad61ec](https://github.com/SaimoTV/SaimoTV-Android/tree/4ad61ec7976602fcd8aafc414e2ff191e9f1f680), variante nativa `celular`. Não é uma publicação oficial do SaimoTV.

### Antes de instalar

- O identificador continua sendo `com.saimo.tv`. A assinatura própria impede instalar por cima do aplicativo oficial ou manter ambos no mesmo perfil. **Desinstalar o original pode apagar favoritos, histórico, listas e ajustes.** Só prossiga se tiver uma cópia recuperável dos dados ou use outro aparelho para teste. Atualizações oficiais também exigem a assinatura de origem.
- As chaves de catálogo do distribuidor não estão no código público. A compilação usa chaves independentes. Catálogos cifrados para a versão oficial não abrem neste APK. As rotinas de listas próprias, M3U e Xtream permanecem disponíveis. Nenhum conteúdo ou credencial acompanha o APK.
- Baixe o APK anexado a esta release. Os artefatos de teste do Actions usam assinatura temporária quando os secrets do fork estão ausentes.

### Alterações

Em **Mais → Desempenho**, escolha modo automático, alto desempenho ou economia, buffer automático, equilibrado ou de estabilidade máxima, recuperação automática, animações de capas e controles e diagnóstico de reprodução. Reabra a reprodução para aplicar o perfil.

- Media3/ExoPlayer prioriza decodificadores de vídeo por hardware, com alternativa por software. O buffer considera conteúdo ao vivo ou sob demanda, rede tarifada, perfil e memória.
- Retentativas limitadas após interrupções, retomada pela posição no vídeo sob demanda e retorno ao ponto atual da transmissão ao vivo. Fontes sem suporte a busca podem impedir a retomada.
- Removido o limite automático de 720p após travamentos no celular. A seleção adaptativa padrão de streams com múltiplas faixas continua disponível, assim como os controles manuais originais.
- Cancelamento de legendas e capas obsoletas, reciclagem de imagens, pré-carregamento por perfil, busca em segundo plano, atualização parcial do guia e classificação limitada dos destaques.
- Suspensão de trabalho fora da tela e liberação de listeners, vídeo e player. Diagnóstico opcional de buffer e quadros descartados.

### Validação em aparelho

Ainda é necessário validar instalação, conteúdo e sincronismo de áudio, legendas e vídeo, troca entre Wi-Fi e rede móvel, reprodução prolongada, PiP, memória, bateria, temperatura e fluidez em 60/90/120 Hz. A reprodução 4K depende do codec, perfil, taxa de quadros e capacidade do aparelho. Não há benchmarks de dispositivo nesta release.

A suíte local registrou 94 aprovações, zero falhas e três testes ignorados por falta de arquivos externos de temas e M3U. [Compilação e verificação no GitHub Actions](https://github.com/vtzindelas633-jpg/Saimo-Site/actions/runs/50905697973). Para reproduzir o build com suas chaves, use JDK 21 e `cd android && ./gradlew assembleCelularRelease -PcelularArm64=true` com `SAIMO_CHAVES_LISTAS` e `keystore-celular.properties` conforme o Gradle original. O workflow aceita os secrets `SAIMO_LISTAS_BASE64`, `SAIMO_KEYSTORE_BASE64`, `SAIMO_STORE_PASSWORD`, `SAIMO_KEY_ALIAS` e, se diferente da senha do arquivo, `SAIMO_KEY_PASSWORD`.
