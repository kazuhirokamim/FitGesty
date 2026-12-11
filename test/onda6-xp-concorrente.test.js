/*
  Onda 6 / item 4: o teto diario de XP (1500) vale mesmo com requisicoes simultaneas do mesmo aluno.
  Antes: N POST em paralelo liam o mesmo "XP do dia" e todos gravavam (ate N x 1200 XP). Agora cada aluno tem
  uma fila em memoria (backend/fila-por-chave.js) cobrindo leitura do XP + gravacao do treino.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');
const { emSerie, tamanhoFilas } = require('../backend/fila-por-chave');

let env; let cen;
before(async () => { env = boot(); cen = await env.cenario('o6x'); });
after(() => env.cleanup());

const exercicios = (n) => Array.from({ length: n }, (_, i) => ({ nome: `Exercicio ${i + 1}`, series: '3x10' }));
const xpTotal = (lista) => lista.reduce((acc, t) => acc + t.xp, 0);

test('fila-por-chave feliz: mesma chave roda em serie e em ordem; chaves diferentes rodam juntas', async () => {
  const ordem = []; let ativos = 0; let maxAtivos = 0;
  const tarefa = (nome, ms) => async () => {
    ativos++; maxAtivos = Math.max(maxAtivos, ativos); ordem.push(`ini-${nome}`);
    await new Promise((r) => setTimeout(r, ms));
    ordem.push(`fim-${nome}`); ativos--; return nome;
  };
  const r = await Promise.all([emSerie('a', tarefa('a1', 15)), emSerie('a', tarefa('a2', 1)), emSerie('a', tarefa('a3', 1))]);
  assert.deepEqual(r, ['a1', 'a2', 'a3']);
  assert.deepEqual(ordem, ['ini-a1', 'fim-a1', 'ini-a2', 'fim-a2', 'ini-a3', 'fim-a3']);
  assert.equal(maxAtivos, 1);
  maxAtivos = 0;
  await Promise.all([emSerie('x', tarefa('x', 10)), emSerie('y', tarefa('y', 10))]);
  assert.equal(maxAtivos, 2, 'alunos diferentes nao esperam um pelo outro');
});

test('fila-por-chave erro: tarefa que falha rejeita so a si mesma e nao trava as seguintes; memoria volta a zero', async () => {
  const r = await Promise.allSettled([
    emSerie('k', async () => { throw new Error('falhou'); }),
    emSerie('k', async () => 'segue'),
    emSerie('k', () => { throw new Error('sincrono'); }),
    emSerie('k', async () => 'fim')
  ]);
  assert.deepEqual(r.map((x) => x.status), ['rejected', 'fulfilled', 'rejected', 'fulfilled']);
  assert.equal(r[1].value, 'segue');
  assert.equal(r[3].value, 'fim');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tamanhoFilas(), 0, 'sem vazamento: chave sem tarefa pendente sai do mapa');
});

test('fila-por-chave borda: muitas chaves distintas nao deixam residuo no mapa', async () => {
  await Promise.all(Array.from({ length: 500 }, (_, i) => emSerie(`aluno-${i}`, async () => i)));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(tamanhoFilas(), 0);
});

test('10 registrarTreino em paralelo do mesmo aluno: o total do dia nunca passa de 1500 XP (12 + 3 exercicios)', async () => {
  const base = { academyId: cen.acad.id, alunoId: cen.aluno.id, alunoNome: 'Aluno Teste', tipo: 'Musculação', minutos: 40, exercicios: exercicios(12) };
  const r = await Promise.all(Array.from({ length: 10 }, () => env.db.registrarTreino(base)));
  assert.equal(r.length, 10);
  assert.equal(xpTotal(r), 1500, 'exatamente o teto: 1200 + 300 + zeros');
  assert.deepEqual(r.map((t) => t.xp).sort((a, b) => b - a), [1200, 300, 0, 0, 0, 0, 0, 0, 0, 0]);
  const gravados = await env.db.getTreinosAluno(cen.aluno.id, 100);
  assert.equal(xpTotal(gravados), 1500);
  assert.equal(tamanhoFilas(), 0);
});

test('10 POST /api/aluno/treinos em paralelo: 201 em todos e total do dia limitado a 1500 XP', async () => {
  const aluno2 = await env.db.insertMemberWithLogin(cen.acad.id, {
    name: 'Aluno Paralelo', email: 'o6x-paralelo@teste.com', phone: '67999990001', plan: 'Mensal',
    planEndDate: '2099-12-31', status: 'Ativo', password: 'senha-aluno-2', accessibilityNeeds: '', accessibilityConsent: false
  }, null);
  env.resetRateLimits();
  const token = (await env.login('o6x-paralelo@teste.com', 'senha-aluno-2')).body.token;
  const respostas = await Promise.all(Array.from({ length: 10 }, () => env.call('POST', '/api/aluno/treinos', {
    token, body: { tipo: 'Musculação', minutos: 40, exercicios: exercicios(12), finalizarSaida: false }
  })));
  assert.deepEqual(respostas.map((r) => r.status), Array(10).fill(201));
  assert.equal(xpTotal(respostas.map((r) => r.body.treino)), 1500);
  assert.equal(xpTotal(await env.db.getTreinosAluno(aluno2.id, 100)), 1500);
});

test('alunos diferentes em paralelo: cada um recebe o seu proprio teto (a fila e por aluno)', async () => {
  const mk = (n) => env.db.insertMemberWithLogin(cen.acad.id, { name: `Aluno Q${n}`, email: `o6x-q${n}@teste.com`, plan: 'Mensal', status: 'Ativo' }, null);
  const [a, b] = await Promise.all([mk(1), mk(2)]);
  const args = (m) => ({ academyId: cen.acad.id, alunoId: m.id, alunoNome: m.name, tipo: 'Cardio', minutos: 30, exercicios: exercicios(12) });
  const r = await Promise.all([env.db.registrarTreino(args(a)), env.db.registrarTreino(args(b)), env.db.registrarTreino(args(a)), env.db.registrarTreino(args(b))]);
  assert.equal(xpTotal([r[0], r[2]]), 1500);
  assert.equal(xpTotal([r[1], r[3]]), 1500);
});

test('erro: treino invalido no meio da rajada da 400 e nao consome nem trava o XP dos demais', async () => {
  const m = await env.db.insertMemberWithLogin(cen.acad.id, { name: 'Aluno Erro', email: 'o6x-erro@teste.com', plan: 'Mensal', status: 'Ativo' }, null);
  const ok = { academyId: cen.acad.id, alunoId: m.id, alunoNome: m.name, tipo: 'Cardio', minutos: 30, exercicios: exercicios(5) };
  const r = await Promise.allSettled([
    env.db.registrarTreino(ok), env.db.registrarTreino({ ...ok, minutos: 0 }), env.db.registrarTreino({ ...ok, tipo: { x: 1 } }), env.db.registrarTreino(ok)
  ]);
  assert.deepEqual(r.map((x) => x.status), ['fulfilled', 'rejected', 'rejected', 'fulfilled']);
  assert.equal(r[1].reason.validation, true);
  assert.equal(xpTotal([r[0].value, r[3].value]), 1000);
});
