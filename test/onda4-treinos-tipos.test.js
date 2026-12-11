/*
  Onda 4 / item 8: nomes/campos de exercicio com tipo errado ({toString:1}, objeto, array) devolvem 400,
  nunca 500, em POST /api/aluno/treinos e PUT /api/aluno/fichas.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call } = ctx;
let c;
const treino = (body) => call('POST', '/api/aluno/treinos', { token: c.tokenAluno, body });
const ficha = (body) => call('PUT', '/api/aluno/fichas', { token: c.tokenAluno, body });

before(async () => { c = await ctx.cenario('tip'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('feliz: treino e ficha com campos de texto continuam validos', async () => {
  const t = await treino({ tipo: 'Musculação', minutos: 40, exercicios: [{ nome: 'Supino', series: '4x10' }] });
  assert.equal(t.status, 201);
  assert.equal(t.body.treino.xp, 100);
  const f = await ficha({ fichas: { A: { grupo: 'Peito', minutos: 40, exercicios: [{ id: 'a1', nome: 'Supino', series: '4x10', concluido: true }] } } });
  assert.equal(f.status, 200);
});

test('erro: treino com nome/series de exercicio nao-texto responde 400 e nao registra', async () => {
  for (const ex of [{ nome: { toString: 1 } }, { nome: ['a'] }, { nome: 'Supino', series: { toString: 1 } }, { nome: 7 }]) {
    const r = await treino({ tipo: 'Musculação', minutos: 40, exercicios: [ex] });
    assert.equal(r.status, 400, JSON.stringify(ex) + ' -> ' + r.status);
  }
  const r = await treino({ tipo: { toString: 1 }, minutos: 40, exercicios: [] });
  assert.equal(r.status, 400);
});

test('erro: ficha com nome/series/grupo/minutos/id nao-texto responde 400 e preserva a ficha salva', async () => {
  const casos = [
    { A: { exercicios: [{ nome: { toString: 1 } }] } },
    { A: { exercicios: [{ nome: 'x', series: { toString: 1 } }] } },
    { A: { exercicios: [{ nome: 'x', id: { toString: 1 } }] } },
    { A: { grupo: { toString: 1 }, exercicios: [] } },
    { A: { minutos: { toString: 1 }, exercicios: [] } }
  ];
  for (const fichas of casos) {
    const r = await ficha({ fichas });
    assert.equal(r.status, 400, JSON.stringify(fichas) + ' -> ' + r.status);
  }
  const g = await call('GET', '/api/aluno/fichas', { token: c.tokenAluno });
  assert.equal(g.body.fichas.A.exercicios[0].nome, 'Supino');
});

test('borda: campos ausentes ou nulos continuam aceitos (nome padrao, series padrao)', async () => {
  const f = await ficha({ fichas: { B: { grupo: null, minutos: null, exercicios: [{ nome: 'Remada', series: null }] } } });
  assert.equal(f.status, 200);
  assert.equal(f.body.fichas.B.exercicios[0].series, '3x12');
});
