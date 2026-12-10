/*
  Onda 1 / item 9: flags de desenvolvimento falham fechado em producao.
  FITGESTY_LOCAL_DB=1 em NODE_ENV=production recusa subir; ALLOW_DEMO_LOGIN=1 em producao exige
  o opt-in explicito ALLOW_DEMO_LOGIN_IN_PRODUCTION=1.
*/
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { boot } = require('./helpers/boot');

const ctx = boot();
after(() => ctx.cleanup());
const dbCore = require('../backend/db-core');
const { demoLoginEnabled } = require('../backend/routes/public-routes');

const RAIZ = path.join(__dirname, '..');
function carregar(codigo, env) {
  return spawnSync(process.execPath, ['-e', codigo], {
    cwd: RAIZ, encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env }
  });
}

test('feliz: banco local segue valendo em desenvolvimento e teste', () => {
  assert.equal(dbCore.resolveLocalDb({ FITGESTY_LOCAL_DB: '1' }), true);
  assert.equal(dbCore.resolveLocalDb({ FITGESTY_LOCAL_DB: '1', NODE_ENV: 'development' }), true);
  assert.equal(dbCore.resolveLocalDb({ FITGESTY_LOCAL_DB: '1', NODE_ENV: 'test' }), true);
  assert.equal(dbCore.resolveLocalDb({ NODE_ENV: 'production' }), false);
});

test('erro: FITGESTY_LOCAL_DB=1 em producao lanca erro (processo recusa subir)', () => {
  assert.throws(() => dbCore.resolveLocalDb({ FITGESTY_LOCAL_DB: '1', NODE_ENV: 'production' }), /FITGESTY_LOCAL_DB/);
  const r = carregar("require('./backend/db-core')", { FITGESTY_LOCAL_DB: '1', NODE_ENV: 'production' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /FITGESTY_LOCAL_DB/);
  const ok = carregar("require('./backend/db-core')", { NODE_ENV: 'production' });
  assert.equal(ok.status, 0, ok.stderr);
});

test('demo: fora de producao basta ALLOW_DEMO_LOGIN=1; em producao exige o opt-in explicito', () => {
  assert.equal(demoLoginEnabled({}), false);
  assert.equal(demoLoginEnabled({ ALLOW_DEMO_LOGIN: '1' }), true);
  assert.equal(demoLoginEnabled({ ALLOW_DEMO_LOGIN: '1', NODE_ENV: 'development' }), true);
  assert.equal(demoLoginEnabled({ ALLOW_DEMO_LOGIN: '1', NODE_ENV: 'production' }), false);
  assert.equal(demoLoginEnabled({ ALLOW_DEMO_LOGIN: '1', NODE_ENV: 'production', ALLOW_DEMO_LOGIN_IN_PRODUCTION: '0' }), false);
  assert.equal(demoLoginEnabled({ ALLOW_DEMO_LOGIN: '1', NODE_ENV: 'production', ALLOW_DEMO_LOGIN_IN_PRODUCTION: '1' }), true);
  assert.equal(demoLoginEnabled({ NODE_ENV: 'production', ALLOW_DEMO_LOGIN_IN_PRODUCTION: '1' }), false);
});
