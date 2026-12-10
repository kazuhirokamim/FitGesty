/*
  Onda 1 / item 2: as variaveis SUPER_ADMIN_* sao a fonte da verdade do Login Mestre.
  Senha antiga deixa de valer apos a troca; sem as variaveis o superadmin semeado fica desativado.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'm'.repeat(40);
delete process.env.SUPER_ADMIN_EMAIL;
delete process.env.SUPER_ADMIN_PASSWORD;

const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-sa-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

const db = require('../backend/db');
const { server, resetRateLimits } = require('../backend/server');
const { makeCall } = require('./helpers/call');
const call = makeCall(server);

after(() => { fs.rmSync(tmpDir, { recursive: true, force: true }); });
beforeEach(() => { resetRateLimits(); });

const login = (email, password) => call('POST', '/api/login', { body: { email, password } });
const EMAIL = 'dono-rot@teste.com';
const SENHA_A = 'senha-antiga-12345';
const SENHA_B = 'senha-nova-678901';

test('feliz: com as variaveis definidas o Login Mestre entra', async () => {
  process.env.SUPER_ADMIN_EMAIL = EMAIL;
  process.env.SUPER_ADMIN_PASSWORD = SENHA_A;
  await db.initDb();
  const r = await login(EMAIL, SENHA_A);
  assert.equal(r.status, 200);
  assert.equal(r.body.role, 'superadmin');
});

test('borda: apos trocar SUPER_ADMIN_PASSWORD a senha antiga NAO emite JWT de superadmin', async () => {
  process.env.SUPER_ADMIN_EMAIL = EMAIL;
  process.env.SUPER_ADMIN_PASSWORD = SENHA_B;
  await db.initDb();
  assert.equal((await login(EMAIL, SENHA_A)).status, 401);
  const nova = await login(EMAIL, SENHA_B);
  assert.equal(nova.status, 200);
  assert.equal(nova.body.role, 'superadmin');
});

test('erro: sem as variaveis o superadmin semeado nao loga com nenhuma senha antiga', async () => {
  delete process.env.SUPER_ADMIN_EMAIL;
  delete process.env.SUPER_ADMIN_PASSWORD;
  await db.initDb();
  assert.equal((await login(EMAIL, SENHA_A)).status, 401);
  assert.equal((await login(EMAIL, SENHA_B)).status, 401);
});

test('borda: troca do e-mail desativa o superadmin do e-mail antigo', async () => {
  process.env.SUPER_ADMIN_EMAIL = 'outro-dono@teste.com';
  process.env.SUPER_ADMIN_PASSWORD = SENHA_B;
  await db.initDb();
  assert.equal((await login(EMAIL, SENHA_B)).status, 401);
  assert.equal((await login('outro-dono@teste.com', SENHA_B)).status, 200);
});
