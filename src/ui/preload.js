'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/**
 * A ponte entre a janela e o núcleo.
 *
 * `contextIsolation` está ligado: a página não tem Node nem o núcleo, só o que está listado
 * aqui. A lista é explícita de propósito: um `invoke` genérico seria mais curto e abriria a
 * porta inteira.
 */
const canais = [
  'versao', 'ajustes',
  // Hoje e o primeiro uso
  'hoje', 'configurar', 'configurarPularYoutube', 'googleCliente', 'googleConectar', 'drivePasta', 'abrirLink',
  'perfilDefinir', 'perfilTextos',
  // a mesa e o estúdio dos Shorts
  'shorts', 'shortsTakes', 'shortsLimpar', 'shortsInstalarProjeto', 'shortsInstalando', 'canalOlho', 'drivePastas', 'drivePastasEscolher', 'canalRodar', 'falhaVista',
  'shortEditar', 'shortAprovar', 'shortDescartar', 'shortGerar', 'shortDesfazer', 'shortAbrir', 'shortReprovar', 'shortRefazer', 'shortMotion', 'shortTirarMotion',
  'shortDrive', 'shortSalvarEnviar', 'shortConferencia', 'shortQuadrosConferencia', 'shortCortes', 'shortPreviaPlayer', 'shortPreparar',
  'shortTempo', 'shortAparar', 'shortRemover', 'shortRestaurar', 'shortLiberar', 'shortQuadroCensura',
  'shortLegenda', 'shortLegendaFazer', 'shortLegendaLigar', 'shortCorrigirPalavra', 'shortApagarPalavra', 'shortInserirPalavra',
  // a Equipe
  'canal', 'canalTeleprompter', 'diretor', 'diretorConversar', 'diretorAoVivo', 'diretorAcao',
  'episodios', 'episodioDefinir', 'episodioPasta', 'analises', 'analisarEpisodio', 'radar', 'radarAtualizar', 'radarTema',
  'entregas', 'entregasBuscar', 'youtubeChave',
  // o editor do episódio longo
  'longoEpisodios', 'longoEdicao', 'longoAlternar', 'longoMotivo', 'longoAjustar', 'longoAprovar', 'longoTranscrever', 'longoPremiere', 'longoBaixar', 'longoCenas', 'longoExportar', 'longoMexer', 'longoDesfazer', 'longoProposta', 'longoPicos', 'longoLeves', 'longoTirarApoio', 'longoTirarTexto', 'longoZoom',
];

const api = {};
for (const c of canais) api[c] = (dados) => ipcRenderer.invoke(c, dados);

// o caminho de um arquivo ARRASTADO para a janela (o editado em baixa, para a análise): o Electron
// tirou o `file.path`, e a página isolada não tem como saber o caminho sem isto
api.caminhoDoArquivo = (arquivo) => webUtils.getPathForFile(arquivo);

contextBridge.exposeInMainWorld('movieia', api);
