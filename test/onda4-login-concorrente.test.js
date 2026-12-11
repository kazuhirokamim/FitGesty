/*
  Onda 4 / item 1: o limitador de login reserva a tentativa ANTES de verificar a senha.
  Requisicoes paralelas com senha errada nao podem contornar o limite (gestor e superadmin).
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');
const limits = require('../backend/rate-limits');
const { createRateLimiter } = require('../backend/security');

const ctx = boot();
const { call, resetRateLimits } = ctx;
let c;

before(async () => { c = await ctx.cenario('conc'); });
after(() => ctx.cleanup());
beforeEach(() => { resetRateLimits(); delete process.env.SUPER_ADMIN_EMAIL; delete process.env.SUPER_ADMIN_PASSWORD; });

const tentar = (email, password, ip) => call('POST', '/api/login', { body: { email, password }, ip });
const contar = (rs) => rs.reduce((a, r) => { a[r.status] = (a[r.status] || 0) + 1; return a; }, {});

test('limiter.reserve: conta atomicamente e bloqueia sem passar do teto; release devolve o orcamento', () => {
  const l = createRateLimiter({ max: 3, windowMs: 60000 });
  assert.equal(l.reserve('k').blocked, false);
  assert.equal(l.reserve('k').blocked, false);
  assert.equal(l.reserve('k').blocked, false);
  const b = l.reserve('k');
  assert.equal(b.blocked, true);
  assert.ok(b.retryAfterSec >= 1);
  l.release('k');
  assert.equal(l.reserve('k').blocked, false, 'release devolveu uma vaga');
  assert.equal(l.reserve('k').blocked, true);
  l.release('inexistente'); // borda: nao quebra
});

test('feliz: acerto isolado continua 200 e nao gasta orcamento (30 logins corretos seguidos)', async () => {
  for (let i = 0; i < 30; i++) {
    const r = await tentar(c.adminEmail, 'senha-gestor-1', '10.50.0.1');
    assert.equal(r.status, 200, `login ${i}`);
  }
});

test('erro: 60 requisicoes simultaneas com senha errada -> so o limite recebe 401, o resto 429', async () => {
  const rs = await Promise.all(Array.from({ length: 60 }, () => tentar(c.adminEmail, 'errada-123', '10.50.0.2')));
  const n = contar(rs);
  assert.equal(n[401], limits.LOGIN_MAX_FAILS);
  assert.equal(n[429], 60 - limits.LOGIN_MAX_FAILS);
  assert.equal(n[200], undefined);
});

test('erro: a senha CERTA no meio de uma rajada paralela nao fura o bloqueio', async () => {
  const lote = Array.from({ length: 40 }, () => tentar(c.adminEmail, 'errada-123', '10.50.0.3'));
  lote.splice(20, 0, tentar(c.adminEmail, 'senha-gestor-1', '10.50.0.3'));
  const n = contar(await Promise.all(lote));
  assert.ok((n[200] || 0) <= 1);
  assert.ok((n[401] || 0) + (n[200] || 0) <= limits.LOGIN_MAX_FAILS + 1);
  assert.ok(n[429] >= 41 - limits.LOGIN_MAX_FAILS - 1);
});

test('erro: superadmin tambem respeita o limite em paralelo', async () => {
  process.env.SUPER_ADMIN_EMAIL = 'mestre-conc@teste.com';
  process.env.SUPER_ADMIN_PASSWORD = 'mestre-c-1234';
  const rs = await Promise.all(Array.from({ length: 60 }, () => tentar('mestre-conc@teste.com', 'errada-123', '10.50.0.4')));
  const n = contar(rs);
  assert.equal(n[401], limits.LOGIN_MAX_FAILS);
  assert.equal(n[429], 60 - limits.LOGIN_MAX_FAILS);
  // bloqueado: ate a senha certa leva 429 durante a janela
  assert.equal((await tentar('mestre-conc@teste.com', 'mestre-c-1234', '10.50.0.4')).status, 429);
});

test('borda: conta distribuida (muitos IPs, rajada paralela) limita a 20 por conta', async () => {
  const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => tentar(c.alunoEmail, 'errada-123', `10.51.0.${i + 1}`)));
  const n = contar(rs);
  assert.equal(n[401], limits.LOGIN_ACCOUNT_MAX_FAILS);
  assert.equal(n[429], 60 - limits.LOGIN_ACCOUNT_MAX_FAILS);
});

test('borda: bloqueio por IP nao deixa reserva vazada nos outros contadores', async () => {
  // 30 e-mails distintos no mesmo IP esgotam o teto por IP; o 31o e bloqueado sem consumir a conta.
  for (let i = 0; i < 30; i++) await tentar(`x${i}@teste.com`, 'errada-123', '10.50.0.5');
  const b = await tentar(c.alunoEmail, 'errada-123', '10.50.0.5');
  assert.equal(b.status, 429);
  assert.equal(limits.loginAccountLimiter.peek(c.alunoEmail).blocked, false);
  assert.equal((await tentar(c.alunoEmail, 'senha-aluno-1', '10.50.0.6')).status, 200);
});
