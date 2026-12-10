/*
  Onda 1 / item 9a: nao ha JWT_SECRET padrao nem credencial fixa no backend. Producao sem JWT_SECRET
  recusa subir; credenciais de exemplo existem so no modo local (scripts/seed-local.js, package.json).
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const RAIZ = path.join(__dirname, '..');
const carregarAuth = (env) => spawnSync(process.execPath, ['-e', "require('./backend/auth')"], {
  cwd: RAIZ, encoding: 'utf8', env: { PATH: process.env.PATH, ...env }
});

function arquivosJs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return arquivosJs(p);
    return e.name.endsWith('.js') ? [p] : [];
  });
}

test('erro: producao sem JWT_SECRET recusa subir (nenhum segredo padrao)', () => {
  const r = carregarAuth({ NODE_ENV: 'production' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /JWT_SECRET/);
});

test('feliz: producao com JWT_SECRET forte sobe; desenvolvimento gera segredo aleatorio por processo', () => {
  assert.equal(carregarAuth({ NODE_ENV: 'production', JWT_SECRET: 'p'.repeat(40) }).status, 0);
  assert.equal(carregarAuth({ NODE_ENV: 'development' }).status, 0);
});

test('borda: nenhum arquivo do backend carrega credencial fixa (login/senha literais)', () => {
  const ofensas = [];
  for (const f of arquivosJs(path.join(RAIZ, 'backend'))) {
    const src = fs.readFileSync(f, 'utf8');
    if (/mestre123|admin123|password\s*[:=]\s*['"]admin['"]|senha\s*[:=]\s*['"]admin['"]/i.test(src)) ofensas.push(path.relative(RAIZ, f));
    if (/JWT_SECRET\s*(\|\||\?\?)\s*['"`]/.test(src)) ofensas.push(`${path.relative(RAIZ, f)} (JWT_SECRET com valor padrao)`);
  }
  assert.deepEqual(ofensas, []);
});
