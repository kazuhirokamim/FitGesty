/*
  Onda 4 / item 10: sem fallbacks para funcoes de db que nao existem (registrarPassagemCatraca,
  getStatusCatraca). As rotas usam direto as funcoes reais, e o comportamento segue igual.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
let c;
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', 'backend', 'routes', f), 'utf8');

before(async () => { c = await ctx.cenario('fb'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('erro: nenhuma rota referencia funcao inexistente de db (fallback morto)', () => {
  for (const f of ['aluno-routes.js', 'biometric-routes.js', 'gestao-routes.js']) {
    assert.doesNotMatch(ler(f), /registrarPassagemCatraca|getStatusCatraca/, f);
  }
  for (const nome of ['registrarSaidaCatraca', 'registrarPresencaBiometrica', 'getStatusPresenca']) {
    assert.equal(typeof db[nome], 'function', nome + ' existe em db');
  }
  assert.equal(db.registrarPassagemCatraca, undefined);
  assert.equal(db.getStatusCatraca, undefined);
});

test('feliz: entrada e saida pelo app e status da catraca seguem funcionando', async () => {
  const ent = await call('POST', '/api/catraca/passagem', { token: c.tokenAluno, body: { tipo: 'ENTRADA' } });
  assert.equal(ent.status, 200);
  const st = await call('GET', '/api/catraca/status', { token: c.tokenGestor });
  assert.equal(st.status, 200);
  assert.equal(st.body.totalPresentes, 1);
  const sai = await call('POST', '/api/catraca/passagem', { token: c.tokenAluno, body: { tipo: 'SAIDA' } });
  assert.equal(sai.status, 200);
});

test('borda: saida sem entrada aberta responde 409 sem chamar registro', async () => {
  const sai = await call('POST', '/api/catraca/passagem', { token: c.tokenAluno, body: { tipo: 'SAIDA' } });
  assert.equal(sai.status, 409);
});
