/*
  Onda 4 / item 11 (LGPD): a busca ?q= do funcionario casa so por NOME. Nao pode ser usada como oraculo
  para reconstruir o e-mail (ou telefone) do aluno, dados que a lista dele nao mostra.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
let c;
const buscar = (token, q) => call('GET', '/api/members?q=' + encodeURIComponent(q), { token });

before(async () => { c = await ctx.cenario('bf'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('feliz: gestor continua buscando por nome e por e-mail', async () => {
  assert.ok((await buscar(c.tokenGestor, 'Aluno Teste')).body.some((m) => m.id === c.aluno.id));
  assert.ok((await buscar(c.tokenGestor, 'bf-aluno@')).body.some((m) => m.id === c.aluno.id));
});

test('feliz: funcionario busca por nome', async () => {
  const r = await buscar(c.tokenFunc, 'aluno tes');
  assert.equal(r.status, 200);
  assert.ok(r.body.some((m) => m.id === c.aluno.id));
});

test('erro: funcionario nao acha aluno por trecho de e-mail nem por telefone', async () => {
  for (const q of ['bf-aluno@teste.com', 'bf-aluno', '@teste.com', '67999990000', '9999']) {
    const r = await buscar(c.tokenFunc, q);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, [], 'q=' + q);
  }
});

test('borda: db.getMembers com somenteNome ignora e-mail; sem a opcao mantem o comportamento', async () => {
  assert.equal((await db.getMembers(c.acad.id, 'bf-aluno', { somenteNome: true })).length, 0);
  assert.equal((await db.getMembers(c.acad.id, 'bf-aluno')).length, 1);
  assert.equal((await db.getMembers(c.acad.id, 'Aluno Teste', { somenteNome: true })).length, 1);
});
