# Licenças de terceiros

A [LICENSE](LICENSE) vale para o código do MovieIA. O que é de outros segue a licença de cada um.

## Vai dentro deste repositório

| O quê | Licença | Onde |
|---|---|---|
| [Montserrat](https://github.com/JulietaUla/Montserrat) | SIL OFL 1.1 ([texto](motor/public/fontes/OFL.txt)) | `motor/public/fontes/` e `src/ui/render/fontes/` |

O ícone e o fundo da lateral são arte do autor do MovieIA. Nenhum som, música, vídeo, modelo 3D ou
foto vai junto.

## É baixado no seu computador

| O quê | Licença | Quando |
|---|---|---|
| [Electron](https://github.com/electron/electron) | MIT (e as do Chromium e do Node) | `npm install` |
| [Remotion](https://www.remotion.dev/license) | própria: grátis para pessoa física e empresa pequena | `npm run motor` |
| ffmpeg que vem no Remotion | GPL, com o fdk-aac em termos próprios | `npm run motor` |
| whisper.cpp e os modelos do Whisper | MIT | `npm run motor` |

A lista completa do motor, com os limites do Remotion, está em
[motor/LICENCAS.md](motor/LICENCAS.md). **Leia antes de usar numa empresa.**

Os pacotes gerados por `npm run empacotar` não levam o motor instalado: cada pessoa o instala no
computador dela. Não distribua um pacote com o motor já instalado, por causa da GPL do ffmpeg e da
licença do Remotion.

## Serviços

Google Drive, YouTube Data API e Claude Code têm termos próprios, que valem para a conta de quem usa.
A medição de hashtags também consulta as sugestões de busca do YouTube por um endereço público que
não é uma API oficial: pode parar de funcionar, e o app segue sem ele.
