/*
  admin-painel.js: guarda simetrica setTimeout/clearTimeout nas buscas com limite.
  - Ambiente sem clearTimeout nao pode descartar resposta valida nem lancar ReferenceError.
  - Nenhum timer pode ficar pendurado (sem clearTimeout, nem cria o timer).
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin-painel.js'), 'utf8');

function montar({ comClear }) {
  const timers = new Set();
  const ctx = {
    console,
    document: { readyState: 'loading', visibilityState: 'visible', addEventListener() {}, getElementById: () => null },
    window: { addEventListener() {} },
    FG: { session: { get: () => 'Academia Teste' } },
    reqAdmin: async () => ({ total: 42 }),
    setTimeout: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); timers.add(t); return t; }
  };
  if (comClear) ctx.clearTimeout = (t) => { timers.delete(t); clearTimeout(t); };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, timers };
}

test('sem clearTimeout: estatisticas validas sao mantidas e nenhum timer e criado', async () => {
  const { ctx, timers } = montar({ comClear: false });
  const stats = await ctx.estatisticasCatraca();
  assert.deepEqual(JSON.parse(JSON.stringify(stats)), { total: 42 });
  assert.equal(timers.size, 0, 'nao deve haver timer pendurado');
});

test('com clearTimeout: estatisticas mantidas e timer limpo ao terminar', async () => {
  const { ctx, timers } = montar({ comClear: true });
  const stats = await ctx.estatisticasCatraca();
  assert.deepEqual(JSON.parse(JSON.stringify(stats)), { total: 42 });
  assert.equal(timers.size, 0, 'timer deve ser limpo');
});

test('redesenharQuandoChegarem sem clearTimeout nao lanca nem cria timer', async () => {
  const { ctx, timers } = montar({ comClear: false });
  await ctx.redesenharQuandoChegarem(Promise.resolve({}), null);
  assert.equal(timers.size, 0);
});

test('redesenharQuandoChegarem com clearTimeout limpa o timer da folga', async () => {
  const { ctx, timers } = montar({ comClear: true });
  await ctx.redesenharQuandoChegarem(Promise.resolve({}), null);
  assert.equal(timers.size, 0);
});

test('captacao.test.js: sandbox do painel injeta clearTimeout junto de setTimeout', () => {
  const src = fs.readFileSync(path.join(__dirname, 'captacao.test.js'), 'utf8');
  assert.match(src, /Promise, Date, console, setTimeout, clearTimeout\s*\n/);
});
