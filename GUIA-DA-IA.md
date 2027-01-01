# Guia para a IA: configurar o MovieIA para o canal de quem vai usar

Você é a IA (Claude Code, Codex, Cursor…) de uma pessoa que clonou este repositório para fazer
os vídeos curtos (Shorts, Reels e TikTok) do **próprio** canal. O app vem cru: sem canal, sem conta, sem vídeo. Seu trabalho é
deixá-lo funcionando com ela, conversando.

Fale na língua da pessoa, em frases curtas. Diga o que vai fazer antes de fazer. O que só ela
sabe, pergunte.

---

## 0. Regras que você nunca quebra

1. **Dado da pessoa nunca entra no git:** vídeo, transcrição, `base.json`, chave, token, logo e os
   textos do canal. Eles moram na pasta de dados, fora deste repositório.
2. **Não publique este código.** A licença é de uso pessoal (veja `LICENSE`). Para guardar a versão
   dela no GitHub, o repositório tem de ser **privado**.
3. **Senha, código de verificação e segredo de cliente** quem digita é a pessoa. Não peça para ela
   colar segredo na conversa: ela cola no app.
4. **Avise para onde vão os dados.** Os vídeos ficam no Drive dela. Quadros, transcrição e os textos
   do canal vão ao Claude, pela conta dela, quando ela usa a IA do app.
5. **Rode os testes antes e depois de mexer no código:**
   `npm test` (usa uma pasta de dados temporária). Verde, ou não terminou.
6. **Nada é enviado, publicado ou apagado** sem ela pedir.

## 1. Preparar

```bash
node --version                 # 22.12 ou mais novo
npm install
npm test
npm run cli -- versao          # mostra onde os dados vão morar
npm run cli -- ajuda           # todos os comandos
```

Quase tudo o que a janela faz, a linha de comando também faz (`npm run cli -- <comando>`); a exceção é
marcar as pastas do Drive, que é só na janela. Use a linha de comando para configurar e mostre o resultado na janela (`npm run dev`).

A parte de IA chama o **Claude Code** instalado no computador, com o login da pessoa. Confira com
`claude --version`. Sem ele, o app abre e o estúdio funciona, mas não
propõe nada. Use uma versão recente (o app foi testado com a 2.1.334); quase toda a equipe pede o
modelo Opus, que gasta mais do plano da pessoa.

## 2. Entrevista inicial

Pergunte, uma coisa de cada vez:

1. Nome do canal, quem grava e do que o canal fala, numa linha.
2. O @, o site, a cor da marca e se existe uma logo em SVG ou PNG.
3. Se há uma série em andamento: o que já saiu, o que está em aberto.
4. Como ela gosta do texto na tela e do ritmo. Um vídeo dela que é a cara do canal.
5. O que ela **não** quer: palavras, promessas, assuntos.
6. O que pode aparecer nos vídeos e precisa ser borrado (cliente, endereço, tela de pedido).
7. Onde ficam as gravações hoje.

## 3. O perfil do canal

```bash
npm run cli -- perfil --canal "Canal de Exemplo" --criador "Nome da pessoa" --assunto "marcenaria para iniciantes"
npm run cli -- perfil --arroba "<o @ do canal>" --site "seucanal.example" --cor "#c8642b"
npm run cli -- perfil --hashtagSerie "#SerieDeExemplo" --hashtags "#marcenaria, #madeira"
npm run cli -- perfil                      # confere
```

Os nomes acima são exemplo. Na janela, o botão **Configurar** fica no topo: o passo **Seu canal** pede as
três primeiras respostas, e a ficha **O seu canal**, logo abaixo em Ajustes, tem o resto.

Depois crie os textos do canal:

```bash
npm run cli -- perfil textos
```

São três arquivos em `<pasta de dados>/canal/`, em branco e com instruções dentro:

| Arquivo | O que vai nele |
|---|---|
| `biblia.md` | a história do canal, o tom, as regras de título e de roteiro |
| `estilo.md` | como ela edita: texto na tela, ritmo, marca |
| `episodios.md` | o que cada vídeo respondeu e o que deixou em aberto |

**É aqui que você mais ajuda.** Preencha com ela, a partir da entrevista. Apague os exemplos. Não
invente número nem resultado: o app só deixa a IA citar número que esteja nestes textos ou nos
dados que ela recebe.

## 4. O Google

O app usa um cliente OAuth **da própria pessoa**. Ele não tem servidor no meio.

1. Em [console.cloud.google.com](https://console.cloud.google.com), criar um projeto.
2. Em **APIs e serviços › Biblioteca**, ativar a **Google Drive API**.
3. Na **tela de consentimento OAuth**, tipo externo, pôr o próprio e-mail como usuário de teste.
4. Em **Credenciais › Criar credenciais › ID do cliente OAuth**, escolher **App para computador**.
5. A pessoa cola o ID e o segredo **no app**, em Configurar, e autoriza no navegador. Existe também
   `google cliente <id> <segredo>`, para ela mesma digitar no terminal.

Dois avisos:

- O app pede acesso ao Drive inteiro, porque precisa ler pastas que ele não criou. Ele lê a pasta
  escolhida, cria pastas e arquivos nela, troca o que ele mesmo enviou e, se a pessoa mudar o título
  de um episódio e pedir, renomeia a pasta dele. Não apaga nem move.
- Com o app do Google em modo **de teste**, a autorização vence em 7 dias, e aí é só conectar de
  novo. Para não vencer, a pessoa publica o app dela na tela de consentimento. O Google mostra um
  aviso de app não verificado, que é esperado num cliente pessoal.

## 5. O motor de vídeo

```bash
npm run motor                   # uma vez; uns 2 GB, com o modelo de fala
npm run cli -- projeto          # confere: "instalado"
```

No Mac e no Linux a legenda é compilada no computador e precisa de `git`, `make` e um compilador C++
(no Mac: `xcode-select --install`, antes de começar). No Windows vem pronta. Se a compilação falhar no
meio, rode `npm run motor` de novo: o que já terminou de baixar fica (um modelo pela metade recomeça).

A instalação já baixa o modelo de fala (~1,5 GB). Pouco espaço ou computador lento?
Antes de `npm run motor`, troque `medium` por `small` em `motor/whisper-config.mjs`: erra um pouco mais.
No app instalado, atualizar o motor volta para o `medium`.

- **Logo:** ponha o arquivo em `motor/public/canal/` e rode
  `npm run cli -- perfil --logo "logo.svg"`. No app instalado, a pasta é `<dados>/motor/public/canal/`.
- **Sons:** nenhum vem junto. Os nomes que o motor procura estão em `motor/public/sons/LEIA-ME.md`.
  Use só som que ela tenha direito de usar, inclusive em vídeo monetizado.
- **Remotion:** grátis para pessoa física e empresa pequena. Leia `LICENCAS-DE-TERCEIROS.md` com ela.

## 6. A pasta no Drive

O app espera esta organização dentro da pasta do canal:

```
Pasta do canal/                 ← é o link que se cola no app
  Youtube/                      ← qualquer nome que tenha "Youtube"
    1. Primeiro vídeo/          ← número, ponto, título
      IMG_0001.MOV              ← as gravações, soltas aqui
      1. Editado!/              ← o vídeo final, se existir
      2. Shorts/                ← o app cria e entrega aqui
```

```bash
npm run cli -- drive pasta "<link da pasta>"
npm run cli -- drive            # lê a lista de arquivos
npm run cli -- canal olho       # a IA assiste os vídeos (alguns quadros de cada)
```

Pastas chamadas "Nota Fiscal" e "Documentos" nunca são lidas. Mesmo assim, use uma pasta só com
material do canal.

Quem não numera os vídeos pode deixar tudo numa pasta comum, dentro da do canal: os vídeos curtos vão para uma
pasta "Shorts" na raiz, que o app cria com o próximo número livre ("3. Shorts", por exemplo).

Na janela, na tela **Vídeos curtos**, a pessoa clica em **Escolher as pastas** e marca de quais pastas
quer tirar vídeo agora, uma ou mais. O app só lê, assiste e corta o que está dentro delas; o botão
**Assistir** manda a IA ver o que for novo. A IA nunca escolhe a pasta sozinha. Depois que há pastas
marcadas, `canal olho` também fica só nelas; `drive` continua lendo tudo.

Vídeo solto na raiz da pasta do canal não aparece nessa escolha: ponha dentro de uma pasta.

## 7. O primeiro vídeo curto

Na janela: **Fazer vídeos curtos** → escolher as pastas (ou um vídeo delas) → esperar → revisar → mandar
ao Drive. Pelo **Enviar ao Drive** da lista, o app mostra antes quadros do vídeo, e só libera o envio depois
deles; pelo estúdio, o vídeo já está à vista e o envio é direto.

Pela linha de comando:

```bash
npm run cli -- short takes                       # os vídeos e os ids
npm run cli -- cortes --take <id> --pedido "a parte em que eu explico o erro"
npm run cli -- short                             # a lista e o estado de cada um
npm run cli -- short <id> enviar                 # exporta, confere e entrega no Drive
```

Junto do vídeo vai um `.post.json` com a legenda e o título para cada rede. O app **não publica**.

**Assista sempre antes de publicar.** A censura automática pode deixar passar alguma coisa.

## 8. Referências e hashtags (opcional)

Precisa de uma chave da **YouTube Data API v3**, do mesmo projeto do Google. A pessoa cola em
Configurar. Os nichos se preenchem ali também, na ficha **O seu canal**.

```bash
npm run cli -- perfil nicho "Marcenaria" --buscas "marcenaria iniciante, móveis sob medida" --fora "woodworking for beginners"
npm run cli -- perfil --sementes "marcenaria, madeira maciça" --termos "marcenaria, madeira, móvel, woodworking"
npm run cli -- radar atualizar
```

`termos` são as palavras que um vídeo precisa ter para contar como referência. Cada busca gasta 100
da cota diária de 10 mil.

## 9. Números de fora (opcional)

A equipe pensa melhor com os números do canal. Se outro programa dela já os tem, ele pode deixar
dois arquivos na raiz da pasta do canal: `fatos-do-canal.json` e `desempenho-do-canal.json`. O
formato, com dados inventados, está em `test/fixtures/entregas/`. Para trazer:
`npm run cli -- entregas buscar`. Sem eles, a leitura da semana fica vazia, o "Postar hoje" não aparece, e o
resto funciona.

**Pré-montagem de episódio** (`episodio V1 montar`): depende do `filmcraft-cli`, um programa de
terceiros que não vem junto. Sem ele, use `longo V1 montar`, que não precisa de nada a mais.

## 10. Instalar como aplicativo

```bash
npm run empacotar               # macOS: gera e instala o MovieIA.app
npm run empacotar:windows       # rode num Mac: gera ~/Desktop/MovieIA-Windows.zip
```

Os dois usam a mesma pasta de dados do `npm run dev`. No app instalado, o motor vai para
`<dados>/motor` e se instala pelo botão da tela Vídeos curtos.

## 11. Se você for mudar o código

- `src/core/` decide, `src/cli/` e `src/ui/` só mostram. Comece pelo núcleo e pela linha de comando.
- Escreva o teste, veja reprovar, corrija, veja passar.
- Data passa por `src/core/tempo.js`, que usa o fuso do computador.
- Um canal novo na janela precisa estar em `src/ui/preload.js` e ter quem responda no processo
  principal: `test/tela.test.js` cobra os dois lados.
- Os textos da equipe ficam em `src/agentes/canal/`. O app confere em código parte do que eles
  pedem, então mudar um limite no texto pede mudar no núcleo também.
- `test/dados-pessoais.test.js` reprova se algum dado de pessoa entrar no repositório.

## 12. Problemas comuns

| Sintoma | O que fazer |
|---|---|
| "não achei o Claude Code" | instalar e fazer login no terminal com `claude`; se estiver em outro lugar, apontar com `MOVIEIA_CLAUDE_BIN` |
| "o motor de vídeo ainda não está instalado" | `npm run motor` |
| "não achei o npm" no app aberto pelo Finder | instalar o Node pelo site oficial |
| O Drive pede para conectar toda semana | o app do Google está em modo de teste (passo 4) |
| "não achei uma pasta com Youtube no nome" | o link colado não é o da pasta que contém a "Youtube" |
| A IA cita número errado ou a resposta é recusada | o número não está nos textos do canal: ponha lá |
| Falta de espaço | os vídeos prontos ficam em `motor/out` e os trechos em `motor/public/takes` |
