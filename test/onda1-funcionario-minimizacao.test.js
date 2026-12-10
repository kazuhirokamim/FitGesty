/*
  Onda 1 / item 8 (LGPD): GET /api/members para o perfil funcionario devolve so o necessario para operar.
  Campos permitidos ao funcionario: id, name, plan, status, planEndDate (a tela dele usa nome, plano e status;
  o vencimento ajuda a recepcao). E-mail, telefone e necessidades de acessibilidade (dado sensivel) ficam so com o gestor.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call } = ctx;
let c;
const CAMPOS_FUNCIONARIO = ['id', 'name', 'plan', 'planEndDate', 'status'];

before(async () => { c = await ctx.cenario('min'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('feliz: gestor continua vendo o cadastro completo', async () => {
  const r = await call('GET', '/api/members', { token: c.tokenGestor });
  assert.equal(r.status, 200);
  const m = r.body.find(x => x.id === c.aluno.id);
  assert.equal(m.email, c.alunoEmail);
  assert.equal(m.phone, '67999990000');
  assert.equal(m.accessibilityNeeds, 'Cadeirante');
});

test('erro: funcionario NAO recebe e-mail, telefone nem acessibilidade', async () => {
  const r = await call('GET', '/api/members', { token: c.tokenFunc });
  assert.equal(r.status, 200);
  assert.ok(r.body.length >= 1);
  for (const m of r.body) {
    assert.deepEqual(Object.keys(m).sort(), CAMPOS_FUNCIONARIO);
    assert.equal('email' in m, false);
    assert.equal('phone' in m, false);
    assert.equal('accessibilityNeeds' in m, false);
  }
  assert.doesNotMatch(JSON.stringify(r.body), /Cadeirante|67999990000|aluno@teste/);
});

test('borda: funcionario ainda opera: nome, plano, status e vencimento presentes; busca por nome funciona', async () => {
  const r = await call('GET', '/api/members?q=Aluno', { token: c.tokenFunc });
  assert.equal(r.status, 200);
  const m = r.body.find(x => x.id === c.aluno.id);
  assert.equal(m.name, 'Aluno Teste');
  assert.equal(m.plan, 'Mensal');
  assert.equal(m.status, 'Ativo');
  assert.equal(m.planEndDate, '2099-12-31');
});
