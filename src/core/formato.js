'use strict';

/**
 * Como um número vira texto neste app.
 *
 * Existe para que cada lugar não improvise o seu: o mesmo app dizendo "R$ 4.350,70" numa tela e
 * "41.37 h" na outra. Ponto decimal em português não é só feio: quem lê "1.200" não sabe
 * se são mil e duzentos ou um vírgula dois.
 *
 * O CLI, as telas e os documentos usam ESTAS funções. Um número que apareça com ponto em
 * algum lugar é defeito, com uma exceção: **linha de exemplo de comando**. Ali o número é
 * para ser digitado (`--pausa 1.5`), e `Number('1,5')` não existe.
 *
 * ## Um arquivo, dois mundos
 *
 * O núcleo faz `require` daqui; a janela carrega este mesmo arquivo por `<script>` e acha
 * as funções em `window.fmt`. O motivo é concreto: o preload roda em caixa fechada e **não**
 * consegue `require` de arquivo do projeto. Tentar por lá derruba o preload inteiro, e com ele
 * a janela, que fica parada sem responder a clique nenhum.
 *
 * Duplicar a função na tela resolveria o carregamento e traria de volta o defeito que este
 * arquivo existe para corrigir: duas formatações, dois formatos para o mesmo número.
 *
 * O corpo vive dentro de uma função por isso: carregado por `<script>`, um `const real` no
 * topo do arquivo seria um `const real` GLOBAL da janela, e colidiria com outro `real` que o
 * `app.js` declarasse: erro de sintaxe que mata a página inteira antes da primeira linha.
 */
(function () {

  /** Dinheiro, sempre com dois decimais e separador de milhar. */
  const real = (n) =>
    `R$ ${Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  /**
   * Número comum: até `casas` decimais, sem zero à toa no fim.
   *
   * "2 h" e não "2,0 h"; "1,2 h" e não "1,20 h". O zero sobrando faz parecer que a medida é
   * mais precisa do que é.
   */
  const num = (n, casas = 2) => {
    const v = Number(n || 0);
    return v.toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: casas });
  };

  /** Horas: `num` com a unidade colada. */
  const horas = (n, casas = 2) => `${num(n, casas)} h`;

  /** Porcentagem. */
  const pct = (n, casas = 1) => `${num(n, casas)}%`;

  const fmt = { real, num, horas, pct };

  /* eslint-disable no-undef */
  if (typeof module !== 'undefined' && module.exports) module.exports = fmt;
  if (typeof window !== 'undefined') window.fmt = fmt;
})();
