/*
  Onda 6 / item 1 (front): o painel nao busca /api/catraca/estatisticas a cada 30 s.
  Estatisticas: no carregamento, ao abrir a view (se tiver mais de 60 s) e a cada ~5 min; o status da catraca
  continua a cada 30 s. Executa admin-painel.js real num contexto vm com relogio e DOM minimos.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin-painel.js'), 'utf8');

function montar({ estatisticas = async () => ({ totalAcessos: 7, grid: {} }) } = {}) {
  let agora = 1_800_000_000_000;
  class DataFalsa extends Date { static now() { return agora; } }
  const ativa = { 'view-catraca': true };
  const els = {
    tableCatracaAlunos: { innerHTML: '' }, tableCatracaLogs: { innerHTML: '' },
    'view-catraca': { classList: { contains: () => Boolean(ativa['view-catraca']) } }
  };
  const textos = {};
  const reqs = [];
  const timers = [];
  const ctx = {
    console, Date: DataFalsa,
    document: { readyState: 'loading', visibilityState: 'visible', addEventListener() {}, getElementById: (id) => els[id] || null },
    window: { addEventListener() {} },
    FG: { session: { get: () => 'Academia Teste' } },
    escapeHtml: (s) => String(s),
    setTxt: (id, v) => { textos[id] = v; },
    showToast() {},
    renderPlanos() {}, renderTabelaAlunos() {}, renderTabelaVencimentos() {}, renderEquipamentos() {},
    renderFinanceiro() {}, renderTabelaDespesas() {}, renderAvisos() {},
    reqAdmin: async (url) => {
      reqs.push(url);
      if (url.includes('catraca/estatisticas')) return estatisticas();
      if (url.includes('catraca/status')) return { totalPresentes: 1, historico: [], entradasHoje: 2, saidasHoje: 1 };
      return url.includes('financeiro') ? {} : [];
    },
    setInterval: (fn, ms) => { const t = { fn, ms }; timers.push(t); return timers.length; },
    clearInterval: (id) => { if (timers[id - 1]) timers[id - 1].apagado = true; }
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  const n = (trecho) => reqs.filter((u) => u.includes(trecho)).length;
  return { ctx, ativa, textos, reqs, n, timers, avancar: (ms) => { agora += ms; } };
}
const vivo = (timers) => timers.filter((t) => !t.apagado).pop();

test('feliz: carregarTudo (boot e acoes do usuario, nunca em loop) busca estatisticas uma vez por rodada; simultaneos coalescem', async () => {
  const m = montar();
  await m.ctx.carregarTudo();
  assert.equal(m.n('catraca/estatisticas'), 1);
  assert.equal(m.textos.kpiAcessosMes, 7);
  await Promise.all([1, 2, 3, 4, 5].map(() => m.ctx.carregarTudo()));
  assert.ok(m.n('catraca/estatisticas') <= 3, `5 chamadas simultaneas: ${m.n('catraca/estatisticas')} estatisticas (maximo 1 + 2 rodadas)`);
});

test('feliz: 20 ticks de 30 s (10 min) na view da catraca = 20 status e so 2 estatisticas extras (nao 20)', async () => {
  const m = montar();
  await m.ctx.carregarTudo(); // t=0: 1 estatistica
  m.ctx.syncCatracaAutoRefresh('view-catraca');
  const tick = vivo(m.timers);
  assert.equal(tick.ms, 30000, 'status continua a cada 30 s');
  for (let i = 0; i < 20; i++) { m.avancar(30000); await tick.fn(); }
  assert.equal(m.n('catraca/status'), 1 + 20);
  assert.equal(m.n('catraca/estatisticas'), 3, '1 do carregamento + t=300 s + t=600 s');
});

test('borda: abrir view de estatisticas com dados novos (<60 s) nao busca; com dados velhos busca e redesenha', async () => {
  const m = montar();
  await m.ctx.carregarTudo();
  m.ctx.syncCatracaAutoRefresh('view-resultados');
  await new Promise((r) => setImmediate(r));
  assert.equal(m.n('catraca/estatisticas'), 1, 'dados de agora: nada novo');
  m.avancar(61_000);
  await m.ctx.atualizarEstatisticasAoAbrir('view-resultados');
  assert.equal(m.n('catraca/estatisticas'), 2);
  await m.ctx.atualizarEstatisticasAoAbrir('view-resultados'); // reabrir logo em seguida
  assert.equal(m.n('catraca/estatisticas'), 2);
  await m.ctx.atualizarEstatisticasAoAbrir('view-alunos'); // outras views nunca buscam
  assert.equal(m.n('catraca/estatisticas'), 2);
});

test('concorrencia: varias aberturas/ticks simultaneos compartilham uma unica requisicao', async () => {
  const m = montar();
  m.avancar(0);
  await Promise.all([
    m.ctx.atualizarEstatisticasAoAbrir('view-catraca'), m.ctx.atualizarEstatisticasAoAbrir('view-resultados'),
    m.ctx.atualizarCatracaAgora(), m.ctx.atualizarCatracaAgora(), m.ctx.carregarTudo()
  ]);
  assert.equal(m.n('catraca/estatisticas'), 1);
});

test('erro: falha nas estatisticas mantem os dados anteriores e nao martela o servidor a cada tick', async () => {
  let falhar = false;
  const m = montar({ estatisticas: async () => { if (falhar) throw new Error('fora'); return { totalAcessos: 9, grid: {} }; } });
  await m.ctx.carregarTudo();
  assert.equal(m.textos.kpiAcessosMes, 9);
  falhar = true;
  m.ctx.syncCatracaAutoRefresh('view-catraca');
  const tick = vivo(m.timers);
  m.avancar(301_000); await tick.fn(); // tentativa que falha
  m.avancar(30_000); await tick.fn(); // 30 s depois: nao tenta de novo
  assert.equal(m.n('catraca/estatisticas'), 2);
  assert.equal(m.textos.kpiAcessosMes, 9, 'continua mostrando o ultimo valor bom');
});

test('truncado: o painel mostra "+" quando a contagem bateu no teto', async () => {
  const m = montar({ estatisticas: async () => ({ totalAcessos: 20000, truncado: true, grid: {} }) });
  await m.ctx.carregarTudo();
  assert.equal(m.textos.kpiAcessosMes, '20000+');
  assert.equal(m.textos['heatmap-status-badge'], '20000+ acessos');
  assert.equal(m.textos.heatmapTotalFoot, '20000+ acessos registrados');
});

test('status truncado: entradas e saidas de hoje aparecem com "+"; sem truncado, so o numero', async () => {
  const m = montar();
  m.ctx.stateMembers = [];
  m.ctx.renderCatraca({ totalPresentes: 1, historico: [], entradasHoje: 10000, saidasHoje: 9000, truncado: true }, {});
  assert.equal(m.textos.kpiCatracaEntradas, '10000+');
  assert.equal(m.textos.kpiCatracaSaidas, '9000+');
  m.ctx.renderCatraca({ totalPresentes: 1, historico: [], entradasHoje: 3, saidasHoje: 2 }, {});
  assert.equal(m.textos.kpiCatracaEntradas, 3);
  assert.equal(m.textos.kpiCatracaSaidas, 2);
});
