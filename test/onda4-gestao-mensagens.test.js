/*
  Onda 4 / item 9: equipamentos e despesas devolvem a mensagem de validacao ESPECIFICA (400),
  nao a mensagem generica de falha de operacao; falha de banco continua generica e sem vazar detalhe.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call } = ctx;
let c;
const gestor = (method, url, body) => call(method, url, { token: c.tokenGestor, body });

before(async () => { c = await ctx.cenario('ges'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('feliz: equipamento e despesa validos continuam 201', async () => {
  const e = await gestor('POST', '/api/equipamentos', { name: 'Esteira', category: 'Cardio', quantity: 2 });
  assert.equal(e.status, 201);
  const d = await gestor('POST', '/api/despesas', { descricao: 'Conta de luz', valor: 150 });
  assert.equal(d.status, 201);
});

test('erro: equipamento sem nome e situacao invalida devolvem a mensagem especifica', async () => {
  const sem = await gestor('POST', '/api/equipamentos', { name: '   ' });
  assert.equal(sem.status, 400);
  assert.equal(sem.body.error, 'Informe o nome do equipamento.');
  const e = await gestor('POST', '/api/equipamentos', { name: 'Leg press' });
  const ruim = await gestor('PUT', '/api/equipamentos/' + e.body.id, { status: 'Explodido' });
  assert.equal(ruim.status, 400);
  assert.equal(ruim.body.error, 'Situação inválida.');
});

test('erro: despesa sem descricao e com valor zero devolvem a mensagem especifica', async () => {
  const sem = await gestor('POST', '/api/despesas', { valor: 10 });
  assert.equal(sem.status, 400);
  assert.match(sem.body.error, /descrição da despesa/);
  const zero = await gestor('POST', '/api/despesas', { descricao: 'Agua', valor: 0 });
  assert.equal(zero.status, 400);
  assert.equal(zero.body.error, 'Informe um valor maior que zero.');
});

test('borda: falha de banco (nao validacao) continua com mensagem generica sem vazar detalhe', async () => {
  const db = ctx.db;
  const original = db.inserirDespesa;
  db.inserirDespesa = async () => { throw new Error('relation "despesas" column valor_x does not exist'); };
  const orig = console.error; console.error = () => {};
  try {
    const r = await gestor('POST', '/api/despesas', { descricao: 'X', valor: 5 });
    assert.ok(r.status >= 400);
    assert.equal(r.body.error, 'Não foi possível concluir a operação.');
    assert.doesNotMatch(JSON.stringify(r.body), /relation|column/);
  } finally { db.inserirDespesa = original; console.error = orig; }
});
