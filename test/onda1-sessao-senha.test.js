/*
  Onda 1 / item 3: troca ou reset de senha revoga os JWTs ja emitidos (sem mudar o banco).
  Sem limpar cache manualmente: o proprio fluxo da API precisa invalidar.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, login, resetRateLimits } = ctx;
let c;
const SENHA_ALUNO_NOVA = 'senha-aluno-NOVA';
const SENHA_GESTOR_NOVA = 'senha-gestor-NOVA';

before(async () => { c = await ctx.cenario('sess'); });
after(() => ctx.cleanup());
beforeEach(() => resetRateLimits());

test('feliz: token do aluno vale ate a senha mudar', async () => {
  const r = await call('GET', '/api/auth/me', { token: c.tokenAluno });
  assert.equal(r.status, 200);
});

test('erro: gestor redefine a senha do aluno e o token antigo do aluno passa a dar 401', async () => {
  const antes = await call('GET', '/api/auth/me', { token: c.tokenAluno });
  assert.equal(antes.status, 200); // popula o cache de sessao
  const put = await call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { password: SENHA_ALUNO_NOVA } });
  assert.equal(put.status, 200);
  const depois = await call('GET', '/api/auth/me', { token: c.tokenAluno });
  assert.equal(depois.status, 401);
});

test('borda: login com a senha nova emite token que funciona', async () => {
  const r = await login(c.alunoEmail, SENHA_ALUNO_NOVA);
  assert.equal(r.status, 200);
  const me = await call('GET', '/api/auth/me', { token: r.body.token });
  assert.equal(me.status, 200);
});

test('erro: superadmin troca a senha do gestor e o token antigo do gestor passa a dar 401', async () => {
  const saEmail = 'super-sess@teste.com';
  const saSenha = 'super-sess-12345';
  process.env.SUPER_ADMIN_EMAIL = saEmail;
  process.env.SUPER_ADMIN_PASSWORD = saSenha;
  const sa = (await login(saEmail, saSenha)).body.token;
  const antes = await call('GET', '/api/auth/me', { token: c.tokenGestor });
  assert.equal(antes.status, 200);
  const r = await call('POST', '/api/superadmin/admins', {
    token: sa, body: { academyId: c.acad.id, email: c.adminEmail, name: 'Gestor', password: SENHA_GESTOR_NOVA }
  });
  assert.equal(r.status, 200);
  const depois = await call('GET', '/api/auth/me', { token: c.tokenGestor });
  assert.equal(depois.status, 401);
  assert.equal((await login(c.adminEmail, SENHA_GESTOR_NOVA)).status, 200);
});

test('borda: trocar so o nome do aluno NAO derruba o token', async () => {
  const novo = (await login(c.alunoEmail, SENHA_ALUNO_NOVA)).body.token;
  const gestor = (await login(c.adminEmail, SENHA_GESTOR_NOVA)).body.token;
  const put = await call('PUT', `/api/members/${c.aluno.id}`, { token: gestor, body: { name: 'Aluno Renomeado' } });
  assert.equal(put.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: novo })).status, 200);
});

test('borda: login com hash legado (migrado no ato) emite token que continua valido', async () => {
  const email = 'sess-legado@teste.com';
  const gestorId = (await ctx.db.getUserByEmail(c.adminEmail)).id;
  await ctx.db.insertMemberWithLogin(c.acad.id, {
    name: 'Legado', email, plan: 'Mensal', status: 'Ativo', password: 'senha-legado-1'
  }, gestorId);
  const u = await ctx.db.getUserByEmail(email);
  await ctx.db.sbFetch('users', { method: 'PATCH', query: `id=eq.${u.id}`, body: { password_hash: 'senha-legado-1' } });
  const r = await login(email, 'senha-legado-1');
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: r.body.token })).status, 200);
});
