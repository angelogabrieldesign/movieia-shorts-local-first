'use strict';

/**
 * "Configurar o MovieIA": o primeiro uso em cinco passos, com um anel que enche. Dizer só "não
 * conectado" não ensina o que fazer; aqui cada passo mostra o que vem depois.
 *
 *   1. canal    — nome, quem grava e o assunto: é daqui que a equipe de agentes parte
 *   2. google   — o cliente colado e a conta conectada (sem isso nada vai ao Drive)
 *   3. pasta    — a pasta do canal, para saber onde cada vídeo e cada Short mora
 *   4. youtube  — a chave de API da pessoa. OPCIONAL: só as Referências e as hashtags usam; pular
 *                 conta como feito, senão o anel nunca fecha para quem não quer a chave
 *   5. primeiro — o primeiro Short no Drive: é aí que o app passou a servir
 *
 * Só lê o estado; quem grava é o handler de cada passo (o mesmo que a CLI usa).
 */

const google = require('./google');
const perfil = require('./perfil');
const shorts = require('./shorts');
const envio = require('./envio');

const PASSOS = [
  { id: 'canal', nome: 'Seu canal', opcional: false },
  { id: 'google', nome: 'Google', opcional: false },
  { id: 'pasta', nome: 'Pasta', opcional: false },
  { id: 'youtube', nome: 'YouTube', opcional: true },
  { id: 'primeiro', nome: 'Primeiro vídeo curto', opcional: false },
];

function estado(base, diretorioDados, { conectado = google.estado(diretorioDados).conectado, noDrive = envio.videoNoDrive } = {}) {
  const feito = {
    canal: perfil.preenchido(base),
    google: !!base.googleCliente?.clientId && conectado,
    pasta: !!base.canalDrive?.pastaId,
    youtube: !!base.youtubeChave || !!base.youtubePulado,
    primeiro: Object.values(shorts.garantir(base)).some((sh) => noDrive(sh)),
  };
  const passos = PASSOS.map((p) => ({ ...p, feito: feito[p.id] }));
  // o passo da vez é o primeiro que falta; com tudo feito, nenhum
  const atual = passos.findIndex((p) => !p.feito);
  const feitos = passos.filter((p) => p.feito).length;
  return {
    passos,
    atual: atual === -1 ? null : passos[atual].id,
    feitos,
    porcento: Math.round((feitos / passos.length) * 100),
    pronto: atual === -1,
    // o que já dá para fazer: com Google e pasta, o app manda ao Drive
    podeEnviar: feito.google && feito.pasta,
  };
}

/** Pular a chave do YouTube (o passo opcional): fica anotado, e o anel anda. */
function pularYoutube(base) {
  base.youtubePulado = true;
  return true;
}

module.exports = { PASSOS, estado, pularYoutube };
