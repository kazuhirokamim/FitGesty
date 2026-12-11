/*
  Onda 8 / item 2 (front): um fetch de /api/catraca/estatisticas que NUNCA termina nao pode travar o painel.
  Antes: a promessa compartilhada (estatCatraca.emCurso) nunca soltava, entao o status da catraca (poll de 30 s) e o
  carregarTudo ficavam presos para sempre. Agora: timeout de 20 s na busca compartilhada (com AbortController no fetch),
  emCurso limpo no finally, e o status renderiza sem esperar as estatisticas (que redesenham quando chegam).
  Executa admin-painel.js real num contexto vm com relogio, timers e DOM minimos.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin-painel.js'), 'utf8');
const TIMEOUT_MS = 20000;

function montar({ estatisticas }) {
  let agora = 1_800_000_000_000;
  class DataFalsa extends Date { static now() { return agora; } }
  const els = {
    tableCatracaAlunos: { innerHTML: '' }, tableCatracaLogs: { innerHTML: '' },
    'view-catraca': { classList: { contains: () => true } }
  };
  const textos = {};
  const chamadas = { planos: 0, estatisticas: [], status: 0 };
  const timeouts = [];
  const ctx = {
    console, Date: DataFalsa, AbortController,
    document: { readyState: 'loading', visibilityState: 'visible', addEventListener() {}, getElementById: (id) => els[id] || null },
    window: { addEventListener() {} },
    FG: { session: { get: () => 'Academia Teste' } },
    escapeHtml: (s) => String(s),
    setTxt: (id, v) => { textos[id] = v; },
    showToast() {},
    renderPlanos() { chamadas.planos++; }, renderTabelaAlunos() {}, renderTabelaVencimentos() {}, renderEquipamentos() {},
    renderFinanceiro() {}, renderTabelaDespesas() {}, renderAvisos() {},
    reqAdmin: (url, metodo, corpo, extra) => {
      if (url.includes('catraca/estatisticas')) { chamadas.estatisticas.push(extra && extra.signal); return estatisticas(); }
      if (url.includes('catraca/status')) { chamadas.status++; return Promise.resolve({ totalPresentes: 4, historico: [], entradasHoje: 2, saidasHoje: 1 }); }
      return Promise.resolve(url.includes('financeiro') ? {} : []);
    },
    setTimeout: (fn, ms) => { const t = { fn, ms, apagado: false, disparado: false }; timeouts.push(t); return t; },
    clearTimeout: (t) => { if (t) t.apagado = true; },
    setInterval: () => 1, clearInterval() {},
    stateMembers: [] // global do admin-alunos.js, lido por renderCatraca
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  // Dispara, na ordem, os timers pendentes com este atraso (como o relogio do navegador faria).
  const disparar = (ms) => {
    for (const t of timeouts.filter((x) => x.ms === ms && !x.apagado && !x.disparado)) { t.disparado = true; t.fn(); }
  };
  return { ctx, textos, chamadas, timeouts, disparar, avancar: (ms) => { agora += ms; } };
}
const pendurada = () => new Promise(() => {});
const esperarUmTick = () => new Promise((r) => setImmediate(r));
const settled = async (p) => Promise.race([p.then(() => true, () => true), esperarUmTick().then(() => esperarUmTick()).then(() => false)]);
const ESPERA = (m) => m.timeouts.find((t) => t.ms !== TIMEOUT_MS && !t.apagado && !t.disparado);

test('feliz: estatisticas respondem a tempo, o limite de 20 s e criado e limpo, e os totais aparecem', async () => {
  const m = montar({ estatisticas: async () => ({ totalAcessos: 7, grid: {} }) });
  await m.ctx.carregarTudo();
  assert.equal(m.textos.kpiAcessosMes, 7);
  const limite = m.timeouts.find((t) => t.ms === TIMEOUT_MS);
  assert.ok(limite, 'a busca compartilhada tem limite de 20 s');
  assert.equal(limite.apagado, true, 'timer limpo quando a resposta chega');
  assert.ok(m.chamadas.estatisticas[0] && m.chamadas.estatisticas[0].aborted === false, 'o fetch recebe um AbortSignal');
});

test('erro (PoC performance): fetch que nunca termina nao trava o poll de status da catraca', async () => {
  const m = montar({ estatisticas: pendurada });
  const tick = m.ctx.atualizarCatracaAgora();
  assert.equal(await settled(tick), false, 'o tick segue esperando as estatisticas (ainda dentro do limite)');
  assert.equal(m.textos.kpiCatracaPresentes, 4, 'status JA renderizado, sem esperar as estatisticas');
  assert.equal(m.textos.kpiCatracaEntradas, 2);
  m.disparar(TIMEOUT_MS); // 20 s depois
  assert.equal(await settled(tick), true, 'tick termina quando o limite estoura');
  assert.equal(m.chamadas.estatisticas[0].aborted, true, 'o fetch pendurado e abortado');

  // emCurso liberado: 40 ticks seguintes (rede de volta) buscam de novo e nao ficam presos.
  const m2 = montar({ estatisticas: pendurada });
  const t0 = m2.ctx.atualizarCatracaAgora();
  m2.disparar(TIMEOUT_MS); await t0;
  m2.avancar(301_000);
  const t1 = m2.ctx.atualizarCatracaAgora();
  await esperarUmTick();
  assert.equal(m2.chamadas.estatisticas.length, 2, 'nova tentativa apos o limite (emCurso foi limpo)');
  m2.disparar(TIMEOUT_MS); await t1;
});

test('erro (PoC performance): carregarTudo com estatisticas penduradas renderiza o painel e termina', async () => {
  const m = montar({ estatisticas: pendurada });
  const rodada = m.ctx.carregarTudo();
  assert.equal(await settled(rodada), false);
  assert.equal(m.chamadas.planos, 1, 'o resto do painel ja renderizou');
  assert.equal(m.textos.kpiCatracaPresentes, 4, 'status da catraca ja renderizado');
  const espera = ESPERA(m);
  assert.ok(espera && espera.ms <= 5000, 'a rodada espera as estatisticas so por uma folga curta');
  m.disparar(espera.ms);
  assert.equal(await settled(rodada), true, 'carregarTudo termina mesmo com a busca pendurada');
  // A rodada seguinte nao herda a trava.
  const outra = m.ctx.carregarTudo();
  await esperarUmTick();
  assert.equal(m.chamadas.planos, 2);
  m.disparar(TIMEOUT_MS);
  for (const t of m.timeouts.filter((x) => !x.apagado && !x.disparado)) { t.disparado = true; t.fn(); }
  assert.equal(await settled(outra), true);
});

test('borda: estatisticas lentas (dentro do limite) redesenham os totais quando chegam', async () => {
  let resolver;
  const m = montar({ estatisticas: () => new Promise((r) => { resolver = r; }) });
  const rodada = m.ctx.carregarTudo();
  await esperarUmTick();
  assert.equal(m.textos.kpiCatracaPresentes, 4);
  assert.notEqual(m.textos.kpiAcessosMes, 99);
  resolver({ totalAcessos: 99, grid: {} });
  await rodada;
  assert.equal(m.textos.kpiAcessosMes, 99);
  assert.equal(m.textos.kpiCatracaPresentes, 4, 'status preservado no redesenho');
});

test('erro: falha rapida nas estatisticas limpa emCurso e o status continua renderizando', async () => {
  const m = montar({ estatisticas: () => Promise.reject(new Error('fora')) });
  await m.ctx.atualizarCatracaAgora();
  assert.equal(m.textos.kpiCatracaPresentes, 4);
  assert.equal(vm.runInContext('estatCatraca.emCurso', m.ctx), null);
  m.avancar(301_000);
  await m.ctx.atualizarCatracaAgora();
  assert.equal(m.chamadas.estatisticas.length, 2, 'tenta de novo no proximo intervalo, sem travar');
});

test('borda: reqAdmin repassa o AbortSignal ao fetch (sem isso o limite nao cancela a conexao)', async () => {
  const admin = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin.js'), 'utf8');
  const ini = admin.indexOf('async function reqAdmin');
  const fim = admin.indexOf('// Logout real', ini);
  assert.ok(ini >= 0 && fim > ini);
  let opcoes;
  const ctx = { FG: { apiFetch: async (u, o) => { opcoes = o; return { status: 200, ok: true, text: async () => '{"a":1}' }; } }, logout() {} };
  vm.createContext(ctx);
  vm.runInContext(`${admin.slice(ini, fim)}\nthis.reqAdmin = reqAdmin;`, ctx);
  const sinal = new AbortController().signal;
  assert.equal(JSON.stringify(await ctx.reqAdmin('/api/x', 'GET', null, { signal: sinal })), '{"a":1}');
  assert.equal(opcoes.signal, sinal);
  assert.equal(opcoes.method, 'GET');
  await ctx.reqAdmin('/api/x', 'POST', { b: 2 }); // chamada antiga (3 argumentos) segue igual
  assert.equal(opcoes.method, 'POST');
  assert.equal(opcoes.body, '{"b":2}');
  assert.equal(opcoes.signal, undefined);
});
