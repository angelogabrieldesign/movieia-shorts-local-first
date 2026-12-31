# MovieIA local-first

O estúdio de **vídeos curtos**, para Shorts, Reels e TikTok, que roda **no seu computador**. Você
grava e põe os vídeos numa pasta do Google Drive. A IA assiste, escolhe os trechos e escreve o
gancho; o app corta, põe a legenda, cobre dado pessoal e exporta. Você revisa e aprova.

> **Configure com a sua IA.** Abra esta pasta no Claude Code, Codex ou Cursor e diga:
> **"leia o GUIA-DA-IA.md e me ajude a configurar o app para o meu canal"**.

---

## O que o app faz

- **Vídeos curtos a partir das suas gravações:** você marca as pastas do Drive; a IA vê os vídeos delas, monta uma linha do tempo
  de cada um e propõe de 1 a 3 vídeos curtos com gancho, letreiros e chamada.
- **Um vídeo, três redes:** cada um sai na vertical (1080 × 1920) e serve para Shorts, Reels e TikTok.
  Ao lado vai o texto do post para cada rede. Hoje a legenda do post é a mesma nas três, e o YouTube
  ganha também um título. Quem publica é você.
- **Estúdio:** prévia do vídeo final, corte pela fala, correção da legenda palavra por palavra e
  motion ligado ao que é dito.
- **Legenda no seu computador:** a transcrição usa o whisper local, sem mandar o áudio para fora.
- **Privacidade:** a IA olha quadros do vídeo antes e depois de exportar, e o app borra nome,
  endereço, telefone e código à mostra. Ajuda, mas pode errar: assista antes de publicar.
- **Episódio longo:** transcreve os takes, propõe cortar pausas, tropeços e repetições, e exporta
  o vídeo ou uma sequência para o Premiere.
- **Equipe do canal:** diretor, pautas, roteiro com teleprompter, títulos, hashtags medidas no
  YouTube e referências do que está dando certo no seu nicho.

## Do que ele precisa

| Item | Para quê | Obrigatório? |
|---|---|---|
| [Node.js](https://nodejs.org) 22.12 ou mais novo | rodar o app e o motor | sim |
| [Claude Code](https://claude.com/claude-code) instalado e com login | toda a parte de IA | sim, para as propostas |
| Conta do Google com um cliente OAuth **seu** | ler os vídeos e entregar os vídeos curtos no Drive | sim |
| Uns 3 GB livres | motor de vídeo (~600 MB) e modelo de fala (~1,5 GB) | sim, para exportar |
| Chave da API do YouTube | referências e hashtags | não |
| `git`, `make` e compilador C++ (no Mac: `xcode-select --install`) | compilar a transcrição | só no Mac e no Linux |
| ffmpeg completo | exportar o episódio longo em 2K ou 4K | não |

macOS (15 ou mais novo, no Apple Silicon) e Windows. Esta versão aberta foi testada num Mac com Apple
Silicon; **Windows, Mac Intel e Linux ainda não foram testados**.

## Começar

```bash
npm install          # as dependências e o hook que barra dado no git
npm test             # confere que está tudo funcionando
npm run motor        # instala o motor e o modelo de fala: uns 2 GB, uma vez (há um botão no app)
npm run dev          # abre o app (na primeira vez, baixa o Electron: uns 120 MB)
```

O app abre em **Configurar**, com cinco passos: seu canal, Google, pasta, YouTube (opcional) e o
primeiro vídeo curto. O menu fica no topo da janela, e ⌘K (Ctrl+K no Windows) busca qualquer ação. O passo a passo está no [GUIA-DA-IA.md](GUIA-DA-IA.md).

## Para onde vão os seus dados

Não existe servidor do MovieIA. A base fica só na sua máquina:

| Sistema | Pasta |
|---|---|
| macOS | `~/Library/Application Support/movieia-local-first/` |
| Windows | `%APPDATA%\movieia-local-first\` |
| Linux | `~/.local/share/movieia-local-first/` |

O que sai do computador, e só quando você liga a conta e pede:

- **Google Drive:** o app lê os vídeos da pasta que você escolheu e grava nela os vídeos curtos prontos, com
  um arquivo `.post.json` do texto ao lado. Cria as pastas de que precisa e pode renomear a pasta de
  um episódio quando você muda o título. Nunca apaga nem move arquivo.
- **Claude, pela sua conta:** quadros dos vídeos, a transcrição, os nomes das pastas e dos arquivos,
  os textos do seu canal, os números que você trouxer e a sua pergunta. É assim que a IA enxerga o material.
- **YouTube:** os termos de busca das referências e das hashtags.

Não coloque a pasta de dados dentro do Drive, Dropbox, iCloud ou OneDrive: a sincronização pode
corromper a base.

## Música, sons e logo

Nenhum som, música ou logo vem junto, porque a licença desses arquivos é de quem os comprou ou
criou. O app funciona sem eles. Para usar os seus, veja
[motor/public/sons/LEIA-ME.md](motor/public/sons/LEIA-ME.md) e o passo 5 do guia.

## Estrutura

```
src/core/     o núcleo, sem tela
src/cli/      os comandos de terminal (npm run cli -- ajuda)
src/ui/       a janela (Electron)
src/agentes/  os textos da equipe de IA, e os modelos em branco do seu canal
motor/        o projeto de vídeo (Remotion)
test/         os testes, com dados inventados
```

## Limites que você precisa saber

- Uso **pessoal**: não pode vender, redistribuir nem publicar o código. Veja [LICENSE](LICENSE).
  Por isso este projeto não é "código aberto" no sentido técnico do termo.
- O motor usa o **Remotion**, que é grátis para pessoas e empresas pequenas e pago para as
  maiores. Confira a sua situação em [LICENCAS-DE-TERCEIROS.md](LICENCAS-DE-TERCEIROS.md).
- O app não publica no YouTube, no Instagram nem no TikTok: entrega o vídeo e o texto do post na sua
  pasta do Drive.
- As referências e as hashtags medidas vêm só do YouTube.
- No Drive, os vídeos curtos vão para uma pasta chamada "Shorts". É só o nome da pasta: servem para as
  três redes.

---

Desenvolvido por [Ângelo Gabriel Designer](https://instagram.com/angelogabrieldesigner)
