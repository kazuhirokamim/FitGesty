/*
  Onda 4: escrita de alunos (db-membros-escrita.js) e as correcoes de cadastro/edicao de alunos.
  Item 0: a extracao de db.js nao muda a superficie publica (db reexporta as mesmas funcoes).
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
let c;
before(async () => { c = await ctx.cenario('mem4'); });
after(() => ctx.cleanup());

let seq = 0;
// Aluno cadastrado SEM senha (sem usuario de login), como o gestor pode fazer no POST.
async function alunoSemLogin(extra = {}) {
  const n = ++seq;
  return db.insertMemberWithLogin(c.acad.id, {
    name: 'Aluno Sem Login ' + n, email: 'semlogin' + n + '@teste.com', phone: '67999990000',
    plan: 'Mensal', status: 'Ativo', ...extra
  }, null);
}
const usuarioDoAluno = (id) => db.sbFetch('users', { query: 'member_id=eq.' + id + '&limit=1', single: true });

test('feliz: db reexporta exatamente as funcoes do modulo de escrita de alunos', () => {
  const escrita = require('../backend/db-membros-escrita');
  assert.equal(db.insertMemberWithLogin, escrita.insertMemberWithLogin);
  assert.equal(db.updateMember, escrita.updateMember);
});

test('borda: o modulo de escrita exporta so as duas funcoes publicas', () => {
  const escrita = require('../backend/db-membros-escrita');
  assert.deepEqual(Object.keys(escrita).sort(), ['insertMemberWithLogin', 'updateMember']);
});

test('erro: db.js respeita o teto de 700 linhas por arquivo', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const f of ['db.js', 'db-membros-escrita.js']) {
    const linhas = fs.readFileSync(path.join(__dirname, '..', 'backend', f), 'utf8').split('\n').length;
    assert.ok(linhas <= 700, f + ' tem ' + linhas + ' linhas');
  }
});

// ── Item 2 ───────────────────────────────────────────────────────────────────
// Decisao: coerente com o POST (que cria o usuario quando ha senha), o PUT com password para um aluno
// SEM usuario CRIA o usuario de login (nao responde 200 descartando a senha em silencio).
test('item2 feliz: PUT com senha em aluno sem usuario cria o login e o aluno entra com ela', async () => {
  const m = await alunoSemLogin();
  assert.equal(await usuarioDoAluno(m.id), null);
  const put = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { password: 'senha-nova-9' } });
  assert.equal(put.status, 200);
  const u = await usuarioDoAluno(m.id);
  assert.equal(u.role, 'aluno');
  assert.equal(u.academy_id, c.acad.id);
  ctx.resetRateLimits();
  const lg = await ctx.login(m.email, 'senha-nova-9');
  assert.equal(lg.status, 200);
  assert.equal(lg.body.role, 'aluno');
});

test('item2 borda: PUT sem senha em aluno sem usuario NAO cria usuario', async () => {
  const m = await alunoSemLogin();
  const put = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { name: 'Renomeado Sem Login' } });
  assert.equal(put.status, 200);
  assert.equal(await usuarioDoAluno(m.id), null);
});

test('item2 erro: senha curta devolve 400 e nao cria usuario; e-mail ja usado por outro login devolve 409', async () => {
  const m = await alunoSemLogin();
  const curta = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { password: '1234567' } });
  assert.equal(curta.status, 400);
  assert.equal(await usuarioDoAluno(m.id), null);
  await db.sbFetch('users', {
    method: 'POST', single: true,
    body: { id: crypto.randomUUID(), name: 'Outro', email: m.email, password_hash: db.hashPassword('senha-outro-1'), role: 'admin', created_at: new Date().toISOString() }
  });
  const dup = await call('PUT', '/api/members/' + m.id, { token: c.tokenGestor, body: { password: 'senha-nova-9' } });
  assert.equal(dup.status, 409);
  assert.equal(await usuarioDoAluno(m.id), null);
});

// ── Item 6 ───────────────────────────────────────────────────────────────────
// POST de aluno usa a MESMA validacao do PUT: e-mail, status, telefone e plano.
const postAluno = (body) => call('POST', '/api/members', { token: c.tokenGestor, body });
const contarAlunos = async () => (await db.getMembers(c.acad.id)).length;
const base = (n) => ({ name: 'Aluno Valida ' + n, email: 'valida' + n + '@teste.com' });

test('item6 feliz: cadastro minimo e completo continuam 201 (telefone normalizado para digitos)', async () => {
  const minimo = await postAluno(base(1));
  assert.equal(minimo.status, 201);
  assert.equal(minimo.body.status, 'Ativo');
  assert.equal(minimo.body.plan, 'Mensal');
  const completo = await postAluno({ ...base(2), phone: '(67) 99999-0000', plan: 'Estudante', status: 'Pendente' });
  assert.equal(completo.status, 201);
  assert.equal(completo.body.phone, '67999990000');
  assert.equal(completo.body.plan, 'Estudante');
  assert.equal(completo.body.status, 'Pendente');
});

test('item6 erro: e-mail, status, telefone e plano invalidos devolvem 400 e nao gravam aluno', async () => {
  const antes = await contarAlunos();
  const casos = [
    { ...base(3), email: 'nao-e-email' },
    { ...base(4), status: 'Banido' },
    { ...base(5), phone: '123' },
    { ...base(6), phone: 'abc<script>' },
    { ...base(7), plan: 'Plano Fantasma' },
    { ...base(8), status: { toString: 1 } }
  ];
  for (const caso of casos) {
    const r = await postAluno(caso);
    assert.equal(r.status, 400, JSON.stringify(caso) + ' -> ' + r.status);
  }
  assert.equal(await contarAlunos(), antes);
});

test('item6 borda: telefone vazio e status/plano ausentes ou vazios usam os padroes', async () => {
  const r = await postAluno({ ...base(9), phone: '', status: '', plan: '' });
  assert.equal(r.status, 201);
  assert.equal(r.body.phone, '');
  assert.equal(r.body.status, 'Ativo');
  assert.equal(r.body.plan, 'Mensal');
});

// ── Item 7 ───────────────────────────────────────────────────────────────────
// Se a criacao do usuario falha depois do membro, o membro e desfeito (compensacao).
test('item7 erro: falha ao criar o login desfaz o aluno e a repeticao do cadastro funciona', async () => {
  const gestor = await db.getUserByEmail(c.adminEmail);
  const original = crypto.randomUUID;
  let chamadas = 0;
  // 1a chamada = id do membro; 2a = id do usuario: colide com um usuario existente (23505 no banco).
  crypto.randomUUID = () => (++chamadas === 2 ? gestor.id : original.call(crypto));
  let r;
  try {
    r = await postAluno({ ...base(10), password: 'senha-aluno-77' });
  } finally {
    crypto.randomUUID = original;
  }
  assert.ok(r.status >= 400, 'status ' + r.status);
  const orfaos = (await db.getMembers(c.acad.id)).filter((m) => m.email === 'valida10@teste.com');
  assert.deepEqual(orfaos, []);
  const de_novo = await postAluno({ ...base(10), password: 'senha-aluno-77' });
  assert.equal(de_novo.status, 201);
});

test('item7 feliz: cadastro com senha continua criando membro e login', async () => {
  const r = await postAluno({ ...base(11), password: 'senha-aluno-77' });
  assert.equal(r.status, 201);
  assert.equal((await usuarioDoAluno(r.body.id)).role, 'aluno');
});

test('item7 borda: cadastro sem senha cria so o membro (sem login) e nao tenta compensar nada', async () => {
  const r = await postAluno(base(12));
  assert.equal(r.status, 201);
  assert.equal(await usuarioDoAluno(r.body.id), null);
});
