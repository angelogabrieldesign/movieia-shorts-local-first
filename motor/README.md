# Motor de vídeo

Corta, legenda e desenha o vídeo curto (Shorts, Reels e TikTok), com o [Remotion](https://www.remotion.dev). O MovieIA chama este projeto por linha de comando; dá para usar sozinho também.

## Instalar

Precisa do Node.js 20 ou mais novo.

```
npm install
```

No Mac e no Linux, a legenda também precisa de `git`, `make` e um compilador C++ (no Mac: `xcode-select --install`), porque o whisper.cpp é compilado no computador. No Windows ele vem pronto.

Duas coisas são baixadas sozinhas, uma vez só:

- **no primeiro vídeo:** o navegador que o Remotion usa para desenhar;
- **na instalação pelo MovieIA, ou com `npm run whisper`:** o whisper.cpp e o modelo de fala `medium`, com cerca de 1,5 GB.

Para um modelo menor, troque `WHISPER_MODEL` em `whisper-config.mjs` por `"small"` (466 MB) ou `"base"` (142 MB). Eles são mais rápidos e erram mais. O idioma fica em `WHISPER_LANG`, no mesmo arquivo.

A transcrição e o desenho do vídeo rodam no computador.

## Usar

```
node sub.mjs public/takes/meu-video.mp4
npx remotion render Corte out/meu-short.mp4 --props=props.json
npm run previa
npm run studio
```

O primeiro comando grava a legenda ao lado do vídeo; o segundo faz o vídeo curto. `npm run previa` monta a prévia que o app mostra, e `npm run studio` abre o editor do Remotion.

| Pasta | O que vai nela |
|---|---|
| `public/takes/` | os vídeos (1080 × 1920, H.264) |
| `public/canal/` | a sua logo |
| `public/sons/` | os seus efeitos ([quais nomes](public/sons/LEIA-ME.md)) |
| `out/` | os vídeos curtos prontos |

Nada disso vai para o git.

## As props

```json
{
  "video": "takes/meu-video.mp4",
  "inicio": 0,
  "fim": 20,
  "gancho": "O texto que abre",
  "textos": [{ "de": 3, "ate": 5, "texto": "Um letreiro", "impacto": false }],
  "cta": "",
  "legenda": true,
  "censuras": [],
  "motion": [{ "tipo": "numero", "de": 6, "ate": 9, "x": 50, "y": 40, "valor": "R$ 80", "rotulo": "por mês" }],
  "marca": { "nome": "", "arroba": "", "site": "", "cor": "#ee2b37", "corLegenda": "#ffd84d", "logo": "canal/logo.svg" },
  "sons": []
}
```

- `marca` e `sons` são opcionais. Sem logo, aparece o nome ou o @; sem nada, o vídeo sai sem marca.
- `cor` pinta a barra de progresso, os botões e os brilhos. `corLegenda` pinta a palavra que está sendo falada; branca, não há destaque.
- As peças de `motion` são `apontar`, `perfil`, `nfc`, `link`, `numero` e `presente`. Os campos de cada uma estão em `src/Short/motion.tsx`.

## Licenças

O Remotion é grátis para pessoa física e empresa pequena; empresa maior precisa de licença paga. Veja [LICENCAS.md](LICENCAS.md) antes de usar numa empresa.
