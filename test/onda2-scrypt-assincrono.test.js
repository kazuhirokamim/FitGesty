/*
  Onda 2 / item 10: caminhos de requisicao do db.js usam scrypt assincrono (nao bloqueiam o event loop).
  Prova: com crypto.scryptSync trocado por uma funcao que lanca, cada operacao ainda funciona e o hash
  gravado permite login normal.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { db, call, login, resetRateLimits } = ctx;
let c;

before(async () => { c = await ctx.cenario('sc'); });
after(() => ctx.cleanup());
beforeEach(() => resetRateLimits());

async function semScryptSync(fn) {
  const original = crypto.scryptSync;
  crypto.scryptSync = () => { throw new Error('scryptSync bloquearia o event loop'); };
  try { return await fn(); } finally { crypto.scryptSync = original; }
}

test('feliz: createAcademyWithAdmin e insertMemberWithLogin nao usam scryptSync e o login funciona', async () => {
  const acad = await semScryptSync(() => db.createAcademyWithAdmin({
    academyName: 'Academia Async', ownerName: 'Gestor Async', ownerEmail: 'async-gestor@teste.com',
    password: 'senha-async-1', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  }));
  assert.ok(acad.id);
  const gestorId = (await db.getUserByEmail('async-gestor@teste.com')).id;
  await semScryptSync(() => db.insertMemberWithLogin(acad.id, {
    name: 'Aluno Async', email: 'async-aluno@teste.com', phone: '67999990001', plan: 'Mensal',
    planEndDate: '2099-12-31', status: 'Ativo', password: 'aluno-async-1'
  }, gestorId));
  assert.equal((await login('async-gestor@teste.com', 'senha-async-1')).status, 200);
  assert.equal((await login('async-aluno@teste.com', 'aluno-async-1')).status, 200);
});

test('feliz: upsertAcademyAdmin (criar e atualizar) e updateMember com senha nao usam scryptSync', async () => {
  await semScryptSync(() => db.upsertAcademyAdmin({
    academyId: c.acad.id, name: 'Novo Gestor', email: 'upsert-novo@teste.com', password: 'senha-upsert-1'
  }));
  await semScryptSync(() => db.upsertAcademyAdmin({
    academyId: c.acad.id, name: 'Novo Gestor', email: 'upsert-novo@teste.com', password: 'senha-upsert-2'
  }));
  assert.equal((await login('upsert-novo@teste.com', 'senha-upsert-2')).status, 200);
  assert.equal((await login('upsert-novo@teste.com', 'senha-upsert-1')).status, 401);

  const gestorId = (await db.getUserByEmail(c.adminEmail)).id;
  await semScryptSync(() => db.updateMember(c.aluno.id, { password: 'aluno-troca-1' }, gestorId));
  assert.equal((await login(c.alunoEmail, 'aluno-troca-1')).status, 200);
});

test('feliz: PUT /api/members/:id com senha pela API nao usa scryptSync', async () => {
  const r = await semScryptSync(() => call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { password: 'aluno-api-2' } }));
  assert.equal(r.status, 200);
});

test('erro: senha curta continua dando erro de validacao (400) sem gastar scrypt', async () => {
  const r = await semScryptSync(() => call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { password: 'curta' } }));
  assert.equal(r.status, 400);
});

test('borda: o hash gravado mantem o formato salt:hash e e compativel com verifyPassword sincrono', async () => {
  const u = await db.getUserByEmail('upsert-novo@teste.com');
  assert.match(u.passwordHash || u.password_hash, /^[0-9a-f]{32}:[0-9a-f]{128}$/);
  assert.equal(db.verifyPassword('senha-upsert-2', u.passwordHash || u.password_hash), true);
});
