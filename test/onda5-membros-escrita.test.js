/*
  Onda 5 / itens 4 e 6: escrita de alunos.
  Item 4: se apagar as passkeys falha DEPOIS de gravar members, a operacao inteira e compensada (members e users
  voltam) e um PUT repetido tambem reconcilia users.email quando ja divergiu de members.
  Item 6: POST de aluno valida o nome como o PUT (texto, 2 a 120 caracteres).
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
const lgpd = require('../backend/db-lgpd');
let c; let seq = 0;
before(async () => { c = await ctx.cenario('mem5'); });
after(() => ctx.cleanup());

const novoAluno = async () => {
  const n = ++seq;
  return db.insertMemberWithLogin(c.acad.id, {
    name: 'Aluno Cinco ' + n, email: `cinco${n}@teste.com`, phone: '67999990000', plan: 'Mensal',
    status: 'Ativo', password: 'senha-antiga-1'
  }, null);
};
const usuario = (id) => db.sbFetch('users', { query: 'member_id=eq.' + id + '&limit=1', single: true });
const membro = (id) => db.sbFetch('members', { query: 'id=eq.' + id + '&limit=1', single: true });

test('feliz: PUT com e-mail e senha novos grava members e users juntos', async () => {
  const m = await novoAluno();
  const r = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { email: `novo${seq}@teste.com`, password: 'senha-nova-1' } });
  assert.equal(r.status, 200);
  assert.equal((await usuario(m.id)).email, `novo${seq}@teste.com`);
  assert.equal((await membro(m.id)).email, `novo${seq}@teste.com`);
});

test('erro: falha ao apagar passkeys apos gravar members desfaz members e users; o PUT repetido conclui', async () => {
  const m = await novoAluno();
  const antigo = m.email; const novo = `trocado${seq}@teste.com`;
  const original = lgpd.apagarBiometriasDosUsuarios;
  lgpd.apagarBiometriasDosUsuarios = async () => { throw new Error('banco fora'); };
  try {
    const r = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { email: novo, password: 'senha-nova-2' } });
    assert.equal(r.status, 500);
  } finally { lgpd.apagarBiometriasDosUsuarios = original; }
  assert.equal((await membro(m.id)).email, antigo, 'members voltou ao e-mail antigo');
  assert.equal((await usuario(m.id)).email, antigo, 'users voltou ao e-mail antigo');
  ctx.resetRateLimits();
  assert.equal((await ctx.login(antigo, 'senha-antiga-1')).status, 200, 'credenciais antigas intactas');
  const r2 = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { email: novo, password: 'senha-nova-2' } });
  assert.equal(r2.status, 200);
  ctx.resetRateLimits();
  assert.equal((await ctx.login(novo, 'senha-nova-2')).status, 200);
});

test('borda: users.email divergente de members (estado deixado por falha antiga) e reconciliado por um PUT com o mesmo e-mail', async () => {
  const m = await novoAluno();
  const novo = `reconc${seq}@teste.com`;
  await db.sbFetch('members', { method: 'PATCH', query: 'id=eq.' + m.id, single: true, body: { email: novo } });
  assert.notEqual((await usuario(m.id)).email, novo);
  const r = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { email: novo } });
  assert.equal(r.status, 200);
  assert.equal((await usuario(m.id)).email, novo);
});

test('borda: reconciliar nao passa por cima de e-mail de OUTRO usuario (409)', async () => {
  const a = await novoAluno(); const b = await novoAluno();
  await db.sbFetch('members', { method: 'PATCH', query: 'id=eq.' + a.id, single: true, body: { email: b.email } });
  const r = await call('PUT', '/api/members/' + a.id, { token: c.tokenGestor, body: { email: b.email } });
  assert.equal(r.status, 409);
});

const corpo = (name) => ({ name, email: `nome${++seq}@teste.com`, phone: '67999990000', plan: 'Mensal', status: 'Ativo' });
test('item6 feliz: POST com nome valido grava o nome aparado', async () => {
  const r = await call('POST', '/api/members', { token: c.tokenGestor, body: corpo('  Maria Silva  ') });
  assert.equal(r.status, 201);
  assert.equal(r.body.name, 'Maria Silva');
});

test('item6 erro: POST com nome de 1 caractere, objeto, numero, ausente ou gigante responde 400', async () => {
  for (const name of ['A', ' ', {}, ['x'], 12345, undefined, 'x'.repeat(121), 'x'.repeat(500000)]) {
    const r = await call('POST', '/api/members', { token: c.tokenGestor, body: corpo(name) });
    assert.equal(r.status, 400, 'nome ' + JSON.stringify(name)?.slice(0, 30));
  }
});

test('item6 borda: 120 caracteres passa; PUT recusa nome nao-texto e acima de 120 com 400', async () => {
  const ok = await call('POST', '/api/members', { token: c.tokenGestor, body: corpo('n'.repeat(120)) });
  assert.equal(ok.status, 201);
  const m = await novoAluno();
  for (const name of [{}, 123, 'x'.repeat(121), 'A']) {
    const r = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { name } });
    assert.equal(r.status, 400);
  }
});
