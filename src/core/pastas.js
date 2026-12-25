'use strict';

/**
 * O que o caminho de uma pasta do Drive ("Youtube / 3. Título / 1. Editado!") quer dizer. Um lugar
 * só: cada tela com a sua regra fazia o mesmo vídeo existir numa e sumir na outra.
 */

const partes = (pasta) => String(pasta || '').split(' / ').map((p) => p.trim()).filter(Boolean);

/** O episódio da pasta ("V3"), ou null. Vale qualquer pasta-mãe que tenha "Youtube" no nome. */
function episodioDaPasta(pasta) {
  const ps = partes(pasta);
  const k = ps.findIndex((p) => /youtube/i.test(p));
  const m = k >= 0 && /^0*(\d{1,3})\./.exec(ps[k + 1] || '');
  return m ? `V${Number(m[1])}` : null;
}

/** Pasta de Short pronto ("Shorts", "2. Shorts", "8. Shorts"): o que saiu daqui não é material. */
const ehDeShorts = (pasta) => /^(\d+\.\s*)?shorts$/i.test(partes(pasta).at(-1) || '');
const ehDeEditado = (pasta) => /^(\d+\.\s*)?editado!?$/i.test(partes(pasta).at(-1) || '');
/** Alguma pasta do caminho é a do editado ou a dos Shorts: o que está ali não é gravação bruta. */
const ehBruto = (pasta) => !partes(pasta).some((p) => ehDeShorts(p) || ehDeEditado(p));

module.exports = { episodioDaPasta, ehDeShorts, ehDeEditado, ehBruto };
