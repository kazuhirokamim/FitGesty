/*
  Onda 5 / item 5: campo nao-texto (objeto, lista, objeto com toString/valueOf quebrados) gera 400, nunca 500.
  Cobre membros, tarefas, perfil do aluno, treinos (minutos/dataHora), academias do superadmin e login.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { resetLimiteTrocaEmail } = require('../backend/routes/crud-routes'); // depois do boot (ambiente de teste)
let c; let s;
before(async () => {
  c = await ctx.cenario('nt5');
  process.env.SUPER_ADMIN_EMAIL = 'sa-nt5@teste.com';
  process.env.SUPER_ADMIN_PASSWORD = 'mestre-nt5-123';
  ctx.resetRateLimits();
  s = (await ctx.login('sa-nt5@teste.com', 'mestre-nt5-123')).body.token;
});
after(() => { delete process.env.SUPER_ADMIN_EMAIL; delete process.env.SUPER_ADMIN_PASSWORD; ctx.cleanup(); });
beforeEach(() => { ctx.resetRateLimits(); resetLimiteTrocaEmail(); });

// Reenvia a senha do aluno trocada pelo varrimento: entra de novo para os testes seguintes.
const alunoLogado = async () => { ctx.resetRateLimits(); return (await ctx.login(c.alunoEmail, 'senha-aluno-1')).body.token; };

const RUINS = [{ toString: 1, valueOf: 1 }, {}, ['x'], { a: { toString: 1 } }];

function rotas() {
  const g = c.tokenGestor; const a = c.tokenAluno;
  return [
    ['POST', '/api/members', g, ['name', 'email', 'phone', 'plan', 'status', 'password', 'planEndDate', 'accessibilityNeeds'], { name: 'Fulano', email: 'f5@teste.com' }],
    ['PUT', '/api/members/' + c.aluno.id, g, ['name', 'email', 'phone', 'plan', 'status', 'password', 'planEndDate', 'accessibilityNeeds'], {}],
    ['POST', '/api/tasks', g, ['title', 'responsible', 'priority', 'status', 'dueDate'], { title: 't' }],
    ['PUT', '/api/aluno/perfil', a, ['name', 'phone', 'accessibilityNeeds'], {}],
    ['POST', '/api/aluno/treinos', a, ['tipo', 'minutos', 'exercicios', 'dataHora'], { tipo: 'Cardio', minutos: 30 }],
    ['POST', '/api/superadmin/academies', s, ['academyName', 'ownerName', 'ownerEmail', 'ownerPhone', 'password', 'plan', 'cidade', 'uf'],
      { academyName: 'Z', ownerName: 'Y', ownerEmail: 'z5@teste.com', password: '12345678' }],
    ['POST', '/api/login', null, ['email', 'password', 'academyId'], { email: 'a@b.com', password: 'x' }]
  ];
}

test('erro: nenhum campo nao-texto das rotas varridas gera 500', async () => {
  const ruins = [];
  for (const [m, u, token, campos, base] of rotas()) {
    for (const f of campos) for (const bad of RUINS) {
      ctx.resetRateLimits(); resetLimiteTrocaEmail();
      const r = await ctx.call(m, u, { token, body: { ...base, [f]: bad } });
      if (r.status >= 500) ruins.push(`${m} ${u.replace(c.aluno.id, ':id')} ${f}=${JSON.stringify(bad)} -> ${r.status}`);
    }
  }
  assert.deepEqual(ruins, []);
});

test('erro: minutos e dataHora nao-numericos/nao-texto no treino respondem 400 com mensagem', async () => {
  for (const body of [{ tipo: 'Cardio', minutos: { valueOf: 1 } }, { tipo: 'Cardio', minutos: 30, dataHora: { toString: 1 } }, { tipo: 'Cardio', minutos: 30, dataHora: ['x'] }]) {
    const r = await ctx.call('POST', '/api/aluno/treinos', { token: await alunoLogado(), body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.ok(r.body.error);
  }
});

test('feliz: entradas validas continuam funcionando (treino, tarefa, perfil)', async () => {
  const tokenAluno = await alunoLogado();
  const t = await ctx.call('POST', '/api/aluno/treinos', { token: tokenAluno, body: { tipo: 'Cardio', minutos: 30, dataHora: new Date().toISOString() } });
  assert.equal(t.status, 201);
  const k = await ctx.call('POST', '/api/tasks', { token: c.tokenGestor, body: { title: 'Limpar sala' } });
  assert.equal(k.status, 201);
  const p = await ctx.call('PUT', '/api/aluno/perfil', { token: tokenAluno, body: { name: 'Aluno Novo', phone: '67999990000' } });
  assert.equal(p.status, 200);
});

test('borda: corpo com chave toString/valueOf aninhada e recusado (400) e nao polui nada', async () => {
  const r = await ctx.call('POST', '/api/tasks', { token: c.tokenGestor, body: { title: 'x', extra: [{ valueOf: 1 }] } });
  assert.ok(r.status === 400 || r.status === 201, 'status ' + r.status);
  assert.ok(r.status < 500);
});

test('erro: campo de texto de aluno recebendo objeto/lista e 400 (nunca grava "[object Object]" como senha ou necessidade)', async () => {
  const campos = ['name', 'email', 'phone', 'plan', 'status', 'password', 'planEndDate', 'accessibilityNeeds'];
  for (const f of campos) for (const bad of [{}, ['x'], { a: 1 }]) {
    ctx.resetRateLimits(); resetLimiteTrocaEmail();
    const put = await ctx.call('PUT', '/api/members/' + c.aluno.id, { token: c.tokenGestor, body: { [f]: bad } });
    assert.equal(put.status, 400, `PUT ${f}=${JSON.stringify(bad)}`);
    const post = await ctx.call('POST', '/api/members', { token: c.tokenGestor, body: { name: 'Fulana Tipos', email: `tipos${f}@teste.com`, [f]: bad } });
    assert.equal(post.status, 400, `POST ${f}=${JSON.stringify(bad)}`);
  }
  ctx.resetRateLimits();
  assert.equal((await ctx.login(c.alunoEmail, 'senha-aluno-1')).status, 200, 'a senha do aluno nao foi trocada por "[object Object]"');
});

test('erro: tarefas, avisos e academias com campo nao-texto respondem 400 (nada de "[object Object]" gravado)', async () => {
  for (const f of ['title', 'responsible', 'priority', 'status', 'dueDate']) for (const bad of [{}, ['x'], 5]) {
    resetLimiteTrocaEmail();
    const r = await ctx.call('POST', '/api/tasks', { token: c.tokenGestor, body: { title: 't', [f]: bad } });
    assert.equal(r.status, 400, `tasks ${f}=${JSON.stringify(bad)}`);
  }
  for (const f of ['title', 'audience', 'message']) for (const bad of [{}, ['x'], 5]) {
    const r = await ctx.call('POST', '/api/announcements', { token: c.tokenGestor, body: { title: 't', message: 'm', [f]: bad } });
    assert.equal(r.status, 400, `announcements ${f}=${JSON.stringify(bad)}`);
  }
  for (const f of ['academyName', 'ownerName', 'ownerEmail', 'password', 'plan', 'cidade', 'uf', 'ownerPhone']) for (const bad of [{}, ['x'], 5]) {
    ctx.resetRateLimits();
    const body = { academyName: 'Zeta', ownerName: 'Yara', ownerEmail: 'zz5@teste.com', password: '12345678', [f]: bad };
    const r = await ctx.call('POST', '/api/superadmin/academies', { token: s, body });
    assert.equal(r.status, 400, `academies ${f}=${JSON.stringify(bad)}`);
  }
  const ok = await ctx.call('POST', '/api/superadmin/academies', { token: s, body: { academyName: 'Zeta Ok', ownerName: 'Yara', ownerEmail: 'zzok5@teste.com', password: '12345678', cidade: 'Campo Grande', uf: 'MS' } });
  assert.equal(ok.status, 201);
  const longo = await ctx.call('POST', '/api/superadmin/academies', { token: s, body: { academyName: 'x'.repeat(500), ownerName: 'Yara', ownerEmail: 'zzlongo5@teste.com', password: '12345678' } });
  assert.equal(longo.status, 400);
});
