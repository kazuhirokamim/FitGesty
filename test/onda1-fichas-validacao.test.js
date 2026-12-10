/*
  Onda 1 / item 6: PUT /api/aluno/fichas valida o formato (400) e nunca apaga fichas com dado malformado.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
let c;
const put = (body) => call('PUT', '/api/aluno/fichas', { token: c.tokenAluno, body });
const FICHA_OK = { A: { grupo: 'Peito', minutos: 40, exercicios: [{ id: 'a1', nome: 'Supino', series: '4x10' }] } };

before(async () => { c = await ctx.cenario('fic'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('feliz: ficha valida e salva e volta no GET', async () => {
  const r = await put({ fichas: FICHA_OK, ativa: 'A' });
  assert.equal(r.status, 200);
  const g = await call('GET', '/api/aluno/fichas', { token: c.tokenAluno });
  assert.equal(g.body.fichas.A.exercicios[0].nome, 'Supino');
});

test('erro: exercicios:[null] responde 400 (antes 500) e preserva as fichas', async () => {
  const r = await put({ fichas: { A: { grupo: 'x', exercicios: [null] } } });
  assert.equal(r.status, 400);
  const g = await call('GET', '/api/aluno/fichas', { token: c.tokenAluno });
  assert.equal(g.body.fichas.A.exercicios[0].nome, 'Supino');
});

test('erro: fichas:null responde 400 e NAO apaga as fichas existentes', async () => {
  const r = await put({ fichas: null });
  assert.equal(r.status, 400);
  const g = await call('GET', '/api/aluno/fichas', { token: c.tokenAluno });
  assert.equal(g.body.fichas.A.grupo, 'Peito');
});

test('borda: array, string, numero e ficha nao-objeto respondem 400; exercicios nao-array tambem', async () => {
  for (const fichas of [[], 'abc', 7, { A: 'texto' }, { A: { exercicios: 'x' } }, { A: { exercicios: [1] } }, { B: { exercicios: [[]] } }]) {
    assert.equal((await put({ fichas })).status, 400, JSON.stringify(fichas));
  }
  const g = await call('GET', '/api/aluno/fichas', { token: c.tokenAluno });
  assert.equal(g.body.fichas.A.grupo, 'Peito');
});

test('borda: objeto vazio e letras sem ficha continuam aceitos', async () => {
  assert.equal((await put({ fichas: {} })).status, 200);
  assert.equal((await put({ fichas: { A: null, B: { grupo: 'Costas' } } })).status, 200);
});
