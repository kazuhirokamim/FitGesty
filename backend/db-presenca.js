/*
  Presença & catraca (isolada por academia): entradas, saídas, status e estatísticas.
*/

const { sbFetch, sbFetchPaginadoInfo, TZ_APP, JANELA_PRESENCA_MS, diaLocal } = require('./db-core');
const { getMembers } = require('./db-membros');

const MAX_PAGINAS_CATRACA = 20;

// Formatador criado uma vez (por chamada custa ~95 µs). Mesmas opções do toLocaleString antigo.
const FMT_HORA_LOCAL = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ_APP, hour12: false,
  year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric'
});

function dataLocalDe(dt) {
  if (Number.isNaN(dt.getTime())) return new Date(NaN);
  return new Date(FMT_HORA_LOCAL.format(dt));
}

// ── PRESENÇA & CATRACA (ISOLADA POR ACADEMIA) ─────────────────────────────

async function ultimaPresenca(alunoId) {
  return await sbFetch('acessos', {
    query: `aluno_id=eq.${encodeURIComponent(alunoId)}&order=data_hora.desc,id.desc&limit=1`,
    single: true
  });
}

function isPlanoVencido(member) {
  if (!member || !member.planEndDate) return false;
  const hoje = diaLocal(new Date().toISOString());
  return String(member.planEndDate).slice(0, 10) < hoje;
}

async function temEntradaAberta(alunoId) {
  const ultimo = await ultimaPresenca(alunoId);
  return Boolean(
    ultimo && ultimo.tipo === 'ENTRADA'
    && Date.now() - new Date(ultimo.data_hora).getTime() < JANELA_PRESENCA_MS
  );
}

async function registrarEntradaApp({ academyId, alunoId, alunoNome, dataHora }) {
  if (!dataHora) {
    const ultimo = await ultimaPresenca(alunoId);
    if (ultimo && ultimo.tipo === 'ENTRADA'
        && Date.now() - new Date(ultimo.data_hora).getTime() < JANELA_PRESENCA_MS) {
      return { registrada: false, jaPresente: true, desde: ultimo.data_hora };
    }
  }
  const agora = dataHora ? new Date(dataHora).toISOString() : new Date().toISOString();
  await sbFetch('acessos', {
    method: 'POST',
    single: true,
    body: {
      academy_id: academyId,
      aluno_id: alunoId,
      aluno_nome: alunoNome,
      tipo: 'ENTRADA',
      metodo: 'app',
      data_hora: agora
    }
  });
  return { registrada: true, jaPresente: false, desde: agora };
}

async function registrarPresencaBiometrica({ academyId, alunoId, alunoNome }) {
  const ultimo = await ultimaPresenca(alunoId);
  if (ultimo && ultimo.tipo === 'ENTRADA' &&
      Date.now() - new Date(ultimo.data_hora).getTime() < JANELA_PRESENCA_MS) {
    return { registrada: false, jaPresente: true, desde: ultimo.data_hora };
  }
  const agora = new Date().toISOString();
  await sbFetch('acessos', {
    method: 'POST',
    single: true,
    body: {
      academy_id: academyId,
      aluno_id: alunoId,
      aluno_nome: alunoNome,
      tipo: 'ENTRADA',
      metodo: 'biometria-login',
      data_hora: agora
    }
  });
  return { registrada: true, jaPresente: false, desde: agora };
}

async function registrarSaidaCatraca({ academyId, alunoId, alunoNome, metodo = 'finalizar-treino', dataHora }) {
  const agora = dataHora ? new Date(dataHora).toISOString() : new Date().toISOString();
  await sbFetch('acessos', {
    method: 'POST',
    single: true,
    body: {
      academy_id: academyId,
      aluno_id: alunoId,
      aluno_nome: alunoNome,
      tipo: 'SAIDA',
      metodo,
      data_hora: agora
    }
  });
  return { tipo: 'SAIDA', data_hora: agora };
}

// Status do painel (chamado a cada 30 s): lê a janela de 36 h (cobre o dia local inteiro e os 3 h de presença),
// paginada de 1000 em 1000 (teto de 10 páginas; acima disso truncado: true). Antes lia só 1000 linhas e, com
// movimento grande, contava entradas/saídas de menos e podia perder presentes.
const JANELA_STATUS_MS = 36 * 60 * 60 * 1000;
const MAX_PAGINAS_STATUS = 10;
const TAMANHO_HISTORICO = 25;

async function getStatusPresenca(academyId) {
  if (!academyId || !String(academyId).trim()) {
    return { totalPresentes: 0, presentesAgora: [], entradasHoje: 0, saidasHoje: 0, historico: [], truncado: false };
  }
  const base = `academy_id=eq.${encodeURIComponent(academyId)}`;
  const ordem = 'order=data_hora.desc,id.desc';
  const desde = new Date(Date.now() - JANELA_STATUS_MS).toISOString();
  const { rows: todos, truncado } = await sbFetchPaginadoInfo('acessos', {
    query: `${base}&data_hora=gte.${encodeURIComponent(desde)}&${ordem}`,
    maxPaginas: MAX_PAGINAS_STATUS
  });
  // Academia parada (menos de 25 linhas na janela): o histórico mostra as 25 últimas de qualquer data.
  const historico = todos.length >= TAMANHO_HISTORICO
    ? todos.slice(0, TAMANHO_HISTORICO)
    : (await sbFetch('acessos', { query: `${base}&${ordem}&limit=${TAMANHO_HISTORICO}` })) || [];

  const hoje = diaLocal(new Date().toISOString());
  let entradasHoje = 0;
  let saidasHoje = 0;
  for (const reg of todos) {
    if (!reg.data_hora || diaLocal(reg.data_hora) !== hoje) continue;
    if (reg.tipo === 'ENTRADA') entradasHoje++;
    else if (reg.tipo === 'SAIDA') saidasHoje++;
  }

  const ultimoPorAluno = new Map();
  for (let i = todos.length - 1; i >= 0; i--) ultimoPorAluno.set(todos[i].aluno_id, todos[i]);

  const presentesAgora = [];
  ultimoPorAluno.forEach((reg) => {
    if (reg.tipo === 'ENTRADA' && Date.now() - new Date(reg.data_hora).getTime() < JANELA_PRESENCA_MS) {
      presentesAgora.push({ aluno_id: reg.aluno_id, aluno_nome: reg.aluno_nome, entrada_em: reg.data_hora });
    }
  });

  return { totalPresentes: presentesAgora.length, presentesAgora, entradasHoje, saidasHoje, historico, truncado };
}

// ── ESTATÍSTICAS DE CATRACA & HEATMAP REAL ────────────────────────────────
// O painel mostra "Acessos registrados ... no mês", o movimento da semana (heatmap) e o ranking por aluno:
// uma janela de 30 dias cobre os três. Só as 3 colunas usadas e só ENTRADAs, em páginas de 1000 (teto de
// 20 páginas = 20.000 entradas; acima disso a resposta vem com truncado: true, sem corte silencioso).
const JANELA_ESTATISTICAS_DIAS = 30;
const TTL_ESTATISTICAS_MS = 60 * 1000;
const MAX_ACADEMIAS_CACHE = 200;

// Cache em memória por academia (guarda só o resultado pronto, não as linhas). Guarda a promessa, então
// chamadas simultâneas compartilham UMA busca. Falha não fica em cache. Tamanho limitado (descarta a mais antiga).
const cacheEstatisticas = new Map();

function limparCacheEstatisticas() { cacheEstatisticas.clear(); }
function tamanhoCacheEstatisticas() { return cacheEstatisticas.size; }

function getEstatisticasCatraca(academyId) {
  const agora = Date.now();
  const chave = String(academyId);
  const hit = cacheEstatisticas.get(chave);
  if (hit && hit.expira > agora) return hit.promessa;

  const promessa = calcularEstatisticasCatraca(academyId);
  const entrada = { expira: agora + TTL_ESTATISTICAS_MS, promessa };
  cacheEstatisticas.delete(chave);
  for (const [k, v] of cacheEstatisticas) if (v.expira <= agora) cacheEstatisticas.delete(k);
  while (cacheEstatisticas.size >= MAX_ACADEMIAS_CACHE) cacheEstatisticas.delete(cacheEstatisticas.keys().next().value);
  cacheEstatisticas.set(chave, entrada);
  promessa.catch(() => { if (cacheEstatisticas.get(chave) === entrada) cacheEstatisticas.delete(chave); });
  return promessa;
}

async function calcularEstatisticasCatraca(academyId) {
  const desde = new Date(Date.now() - JANELA_ESTATISTICAS_DIAS * 24 * 60 * 60 * 1000).toISOString();
  const [members, { rows: acessos, truncado }] = await Promise.all([
    getMembers(academyId),
    sbFetchPaginadoInfo('acessos', {
      query: `select=aluno_id,aluno_nome,data_hora&academy_id=eq.${encodeURIComponent(academyId)}&tipo=eq.ENTRADA`
        + `&data_hora=gte.${encodeURIComponent(desde)}&order=data_hora.desc,id.desc`,
      maxPaginas: MAX_PAGINAS_CATRACA
    })
  ]);

  const entradas = acessos || [];
  const totalAlunos = members.length;

  const diasMap = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const faixas = [6, 8, 10, 12, 14, 16, 18, 20, 22];
  const grid = {};
  let maxCelula = 0;

  const contagemPorAluno = new Map();

  for (const reg of entradas) {
    const dt = new Date(reg.data_hora);
    const localDt = dataLocalDe(dt);
    const dia = diasMap[localDt.getDay()];
    const hr = localDt.getHours();

    let faixaEscolhida = faixas[0];
    for (const f of faixas) {
      if (hr >= f) faixaEscolhida = f;
    }
    const chave = `${dia}-${String(faixaEscolhida).padStart(2, '0')}h`;
    grid[chave] = (grid[chave] || 0) + 1;
    if (grid[chave] > maxCelula) maxCelula = grid[chave];

    const prev = contagemPorAluno.get(reg.aluno_id) || { alunoId: reg.aluno_id, nome: reg.aluno_nome, acessos: 0, ultimoAcesso: reg.data_hora };
    prev.acessos += 1;
    contagemPorAluno.set(reg.aluno_id, prev);
  }

  const rankingAlunos = members.map(m => {
    const stat = contagemPorAluno.get(m.id);
    return {
      id: m.id,
      name: m.name,
      plan: m.plan,
      status: m.status,
      totalAcessos: stat ? stat.acessos : 0,
      ultimoAcesso: stat ? stat.ultimoAcesso : null
    };
  }).sort((a, b) => b.totalAcessos - a.totalAcessos);

  return {
    totalAcessos: entradas.length,
    truncado,
    janelaDias: JANELA_ESTATISTICAS_DIAS,
    totalAlunos,
    mediaAcessosPorAluno: totalAlunos > 0 ? Number((entradas.length / totalAlunos).toFixed(1)) : 0,
    grid,
    maxCelula: Math.max(1, maxCelula),
    rankingAlunos
  };
}

module.exports = {
  isPlanoVencido,
  temEntradaAberta,
  registrarEntradaApp,
  registrarPresencaBiometrica,
  registrarSaidaCatraca,
  getStatusPresenca,
  getEstatisticasCatraca,
  limparCacheEstatisticas,
  tamanhoCacheEstatisticas
};
