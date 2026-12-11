/*
  Onda 4 / item 12: o JWT do Login Mestre carrega uma impressao digital da credencial atual
  (HMAC com o segredo do servidor). Rotacionar SUPER_ADMIN_PASSWORD (ou o e-mail) derruba os tokens antigos.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, login } = ctx;
const EMAIL = 'mestre-rot4@teste.com';
const SENHA_A = 'mestre-a-1234';
const SENHA_B = 'mestre-b-5678';
const auth = require('../backend/auth');

before(() => { process.env.SUPER_ADMIN_EMAIL = EMAIL; process.env.SUPER_ADMIN_PASSWORD = SENHA_A; });
after(() => { delete process.env.SUPER_ADMIN_EMAIL; delete process.env.SUPER_ADMIN_PASSWORD; ctx.cleanup(); });
beforeEach(() => ctx.resetRateLimits());

const listar = (token) => call('GET', '/api/superadmin/academies', { token });

test('feliz: token do mestre funciona enquanto a credencial nao muda e carrega so uma impressao digital', async () => {
  const r = await login(EMAIL, SENHA_A);
  assert.equal(r.status, 200);
  assert.equal((await listar(r.body.token)).status, 200);
  const payload = auth.verifyToken(r.body.token);
  assert.match(payload.pv, /^[0-9a-f]{16}$/);
  assert.doesNotMatch(JSON.stringify(payload), new RegExp(SENHA_A));
});

test('erro: rotacionar a senha do mestre derruba o token antigo (401) e o novo login funciona', async () => {
  const antigo = (await login(EMAIL, SENHA_A)).body.token;
  assert.equal((await listar(antigo)).status, 200);
  process.env.SUPER_ADMIN_PASSWORD = SENHA_B;
  assert.equal((await listar(antigo)).status, 401);
  const novo = await login(EMAIL, SENHA_B);
  assert.equal(novo.status, 200);
  assert.equal((await listar(novo.body.token)).status, 200);
});

test('erro: trocar o e-mail do mestre ou remover as variaveis tambem derruba o token', async () => {
  const tok = (await login(EMAIL, SENHA_B)).body.token;
  assert.equal((await listar(tok)).status, 200);
  process.env.SUPER_ADMIN_EMAIL = 'outro-mestre@teste.com';
  assert.equal((await listar(tok)).status, 401);
  process.env.SUPER_ADMIN_EMAIL = EMAIL;
  assert.equal((await listar(tok)).status, 200, 'voltando a mesma credencial o token volta a valer');
  delete process.env.SUPER_ADMIN_PASSWORD;
  assert.equal((await listar(tok)).status, 401);
  process.env.SUPER_ADMIN_PASSWORD = SENHA_B;
});

test('borda: token de mestre sem impressao digital (emitido antes desta versao) e recusado', async () => {
  const legado = auth.generateToken({ userId: 'superadmin-master', role: 'superadmin', academyId: null, amr: 'pwd' });
  assert.equal((await listar(legado)).status, 401);
});

test('borda: token de gestor e de aluno nao sao afetados pela rotacao do mestre', async () => {
  const c = await ctx.cenario('rot4');
  assert.equal((await call('GET', '/api/auth/me', { token: c.tokenGestor })).status, 200);
});
