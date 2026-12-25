# Licenças do que o motor usa

Só a fonte está neste repositório. O resto é baixado no seu computador pelo `npm install` ou no primeiro uso.

## Remotion: leia antes de usar numa empresa

O Remotion tem licença própria, em dois níveis. Pelo `LICENSE.md` da versão 4.0.551, ele é grátis para:

- pessoa física;
- empresa com fins lucrativos de até 3 funcionários;
- organização sem fins lucrativos;
- quem ainda está avaliando, sem uso comercial.

As outras empresas precisam da licença paga. Também não é permitido copiar ou modificar o código do Remotion para vender, alugar, licenciar, relicenciar ou sublicenciar um derivado dele.

Quem usa o motor precisa estar num desses casos ou ter a licença: https://www.remotion.dev/license. Isso vale para `remotion`, `@remotion/cli`, `@remotion/player`, `@remotion/install-whisper-cpp` e os pacotes que eles trazem. `@remotion/captions`, `@remotion/layout-utils` e `@remotion/media-utils` declaram MIT.

## ffmpeg

Vem dentro do `@remotion/compositor-*`, instalado pelo npm. É a versão 7.1, compilada com `--enable-gpl` e com libx264, libx265 e libfdk-aac. Quem for **redistribuir** esse binário, por exemplo dentro de um instalador, precisa cumprir a GPL e conferir a licença do fdk-aac, que tem termos próprios. Usar no próprio computador não pede nada disso.

## Os outros

| O quê | Licença | Como chega |
|---|---|---|
| [Montserrat](https://github.com/JulietaUla/Montserrat) | SIL OFL 1.1 ([texto](public/fontes/OFL.txt)) | neste repositório |
| [whisper.cpp](https://github.com/ggerganov/whisper.cpp) 1.6.0 | MIT | na instalação do motor |
| [modelos do Whisper](https://github.com/openai/whisper) | MIT | na instalação do motor |
| Chrome Headless Shell | a do Chromium e dos componentes dele | no primeiro vídeo |
| React e React DOM | MIT | npm |
| zod | MIT | npm |
| esbuild | MIT | npm |
| TypeScript | Apache-2.0 | npm, só para desenvolver |

As dependências dessas dependências têm as próprias licenças, dentro de `node_modules`.

## Origem do código

- A legenda e a transcrição (`sub.mjs`, `whisper-config.mjs`, `scripts/whisper.mjs`, `scripts/transcrever.mjs` e `src/legenda/`) foram escritas para este motor. Elas usam os pacotes do Remotion só como dependência, instalada pelo npm.
- A peça `numero` foi escrita para este motor. A ideia do contador que gira casa por casa veio do DigitRoll, do [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) (Apache-2.0).
