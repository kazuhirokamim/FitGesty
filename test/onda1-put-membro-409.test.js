/*
  Onda 1 / item 7: PUT /api/members/:id mapeia a violacao de unicidade (23505) para 409 uniforme, como o POST.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const dbCore = require('../backend/db-core');
const { call, db } = ctx;
let c;

before(async () => { c = await ctx.cenario('p409'); });
after(() => ctx.cleanup());
beforeEach(() => { ctx.resetRateLimits(); require('../backend/routes/crud-routes').resetLimiteTrocaEmail(); });

async function comUpdateFalhando(erro, fn) {
  const orig = db.updateMember;
  db.updateMember = async () => { throw erro; };
  try { return await fn(); } finally { db.updateMember = orig; }
}

test('erro: 23505 no PUT vira 409 com a mensagem uniforme', async () => {
  const r = await comUpdateFalhando(Object.assign(new Error('duplicate key value'), { code: '23505' }),
    () => call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { name: 'Novo Nome' } }));
  assert.equal(r.status, 409);
  assert.equal(r.body.error, dbCore.MSG_EMAIL_INDISPONIVEL);
});

test('borda: mensagem "duplicate" sem codigo tambem vira 409 uniforme', async () => {
  const r = await comUpdateFalhando(new Error('duplicate key value violates unique constraint'),
    () => call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { name: 'Novo Nome' } }));
  assert.equal(r.status, 409);
  assert.equal(r.body.error, dbCore.MSG_EMAIL_INDISPONIVEL);
});

test('feliz: erro generico continua 500 sem vazar detalhe e PUT normal continua 200', async () => {
  const r = await comUpdateFalhando(new Error('falha interna xyz'),
    () => call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { name: 'Novo Nome' } }));
  assert.equal(r.status, 500);
  assert.doesNotMatch(JSON.stringify(r.body), /xyz/);
  const ok = await call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { name: 'Nome Final' } });
  assert.equal(ok.status, 200);
});
