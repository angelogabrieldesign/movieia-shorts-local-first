# Sons do motion

Nenhum som vem junto: a maioria das bibliotecas deixa usar o som num vídeo, mas não redistribuir o arquivo. Sem sons, o Short sai igual, só que mudo nas peças.

Para usar os seus, ponha aqui arquivos `.wav` com estes nomes. Não precisa ter todos.

| Arquivo | Quando toca |
|---|---|
| `whoosh.wav` | o perfil e o presente chegam |
| `whoosh-curto.wav` | o anel do `apontar` abre, a placa do `numero` entra |
| `clique.wav` | o botão "Seguir" é apertado |
| `toque.wav` | o contato do `nfc`, a confirmação do `link` |
| `impacto-leve.wav` | o contato do `nfc`, o `numero` para |
| `notificacao.wav` | a notificação do `link` desce |
| `brilho.wav` | o presente abre |

O app lê a pasta e manda a lista na prop `sons`. Usando o motor sozinho, escreva os nomes sem a extensão: `"sons": ["whoosh", "clique"]`. Nome na lista sem o arquivo aqui interrompe o render.

## Fazer o som bater junto com a imagem

O motor começa cada som um quadro depois do movimento dele. Por isso, corte o silêncio do começo do arquivo.

Se o som cresce antes de bater, como um sopro, meça quantos segundos ele leva até o ponto mais forte e escreva em `PICO_DO_SOM`, no arquivo `src/motion/tokens.ts`: `whoosh: 0.25`. O motor começa o som esse tanto antes. Sem nada escrito, vale 0.

Os arquivos `.wav` desta pasta não vão para o git. Confira se a licença dos seus permite o uso que você vai fazer do vídeo.
