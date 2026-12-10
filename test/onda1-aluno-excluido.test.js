/*
  Onda 1 / item 4: aluno excluido perde o acesso na hora (o cache de sessao e invalidado no DELETE).
  O teste NAO limpa o cache manualmente.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call } = ctx;
let c;

before(async () => { c = await ctx.cenario('exc'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('feliz: aluno ativo acessa /api/auth/me e /api/announcements', async () => {
  assert.equal((await call('GET', '/api/auth/me', { token: c.tokenAluno })).status, 200);
  assert.equal((await call('GET', '/api/announcements', { token: c.tokenAluno })).status, 200);
});

test('erro: apos o DELETE, o aluno excluido recebe 401 nas duas rotas, sem limpar cache', async () => {
  assert.equal((await call('GET', '/api/auth/me', { token: c.tokenAluno })).status, 200); // aquece o cache
  const del = await call('DELETE', `/api/members/${c.aluno.id}`, { token: c.tokenGestor });
  assert.equal(del.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: c.tokenAluno })).status, 401);
  assert.equal((await call('GET', '/api/announcements', { token: c.tokenAluno })).status, 401);
});

test('borda: excluir um aluno nao derruba a sessao de outro aluno nem do gestor', async () => {
  const gestorId = (await ctx.db.getUserByEmail(c.adminEmail)).id;
  const outro = await ctx.db.insertMemberWithLogin(c.acad.id, {
    name: 'Outro', email: 'exc-outro@teste.com', plan: 'Mensal', status: 'Ativo', password: 'senha-outro-1'
  }, gestorId);
  const t = (await ctx.login('exc-outro@teste.com', 'senha-outro-1')).body.token;
  assert.equal((await call('GET', '/api/auth/me', { token: t })).status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: c.tokenGestor })).status, 200);
  assert.ok(outro.id);
});
