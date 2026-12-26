# Instruções para a IA

Este é o **MovieIA local-first**: estúdio de vídeos curtos (Shorts, Reels e TikTok) e
episódios que roda no computador de quem usa. Antes de qualquer coisa, leia **[GUIA-DA-IA.md](GUIA-DA-IA.md)** inteiro e siga-o.

As regras que valem sempre:

- Vídeo, transcrição, `base.json`, chave e os textos do canal da pessoa **nunca** entram no git.
- O código é de **uso pessoal** (veja `LICENSE`): não publique nem redistribua.
- Rode `npm test` antes e depois de mexer no código (usa uma pasta de dados temporária).
- Linha de comando antes da tela: a janela só desenha o que o núcleo resolve.
- Toda data passa por `src/core/tempo.js`. Funciona no macOS e no Windows.
- Nada é enviado, publicado ou apagado sem a pessoa pedir. Pergunte o que só ela sabe.
