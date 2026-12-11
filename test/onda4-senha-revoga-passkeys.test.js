/*
  Onda 4 / item 3: reset ou troca de senha revoga as passkeys WebAuthn do usuario
  (apaga as linhas de "biometrias"; sem mudar o schema). Depois do reset, login-verify falha.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');
const { criarFluxo } = require('./helpers/webauthn');

const ctx = boot();
const SENHA = 'senha-aluno-1';
const { call, db } = ctx;
const { criarAutenticador, cadastrarDispositivo, loginComDispositivo } = criarFluxo(call, SENHA);
const biometriaStore = require('../backend/biometria-store');
let c;

before(async () => { c = await ctx.cenario('pk'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

const idUsuarioAluno = async () => (await db.getUserByEmail(c.alunoEmail)).id;

test('feliz: PUT que NAO troca a senha mantem a passkey funcionando', async () => {
  const ec = criarAutenticador(-7);
  assert.equal((await cadastrarDispositivo(c.tokenAluno, ec)).verRes.status, 200);
  const put = await call('PUT', '/api/members/' + c.aluno.id, { token: c.tokenGestor, body: { name: 'Aluno Passkey' } });
  assert.equal(put.status, 200);
  assert.equal((await loginComDispositivo(c.alunoEmail, ec, { signCount: 1 })).verRes.status, 200);
  assert.equal((await biometriaStore.listarAtivasPorUsuario(await idUsuarioAluno())).length, 1);
});

test('erro: gestor reseta a senha do aluno -> login-verify com a passkey antiga falha e a credencial some', async () => {
  const ec = criarAutenticador(-7);
  // a passkey do teste anterior tambem existe: o reset apaga TODAS as do usuario
  assert.equal((await cadastrarDispositivo(c.tokenAluno, ec)).verRes.status, 200);
  const antes = await loginComDispositivo(c.alunoEmail, ec, { signCount: 5 });
  assert.equal(antes.verRes.status, 200);
  const novoToken = antes.verRes.body.token;
  assert.ok(novoToken);
  const put = await call('PUT', '/api/members/' + c.aluno.id, { token: c.tokenGestor, body: { password: 'aluno-nova-99' } });
  assert.equal(put.status, 200);
  const depois = await loginComDispositivo(c.alunoEmail, ec, { signCount: 6 });
  assert.notEqual(depois.verRes.status, 200);
  assert.ok(depois.verRes.status >= 400 && depois.verRes.status < 500);
  assert.deepEqual(await biometriaStore.listarPorUsuario(await idUsuarioAluno()), []);
});

test('borda: depois do reset o aluno entra com a senha nova e pode cadastrar passkey nova', async () => {
  const lg = await ctx.login(c.alunoEmail, 'aluno-nova-99');
  assert.equal(lg.status, 200);
  const { criarAutenticador: novo, cadastrarDispositivo: cad, loginComDispositivo: log } = criarFluxo(call, 'aluno-nova-99');
  const ec2 = novo(-7);
  assert.equal((await cad(lg.body.token, ec2)).verRes.status, 200);
  assert.equal((await log(c.alunoEmail, ec2, { signCount: 1 })).verRes.status, 200);
});

test('erro: superadmin redefine a senha do gestor (upsertAcademyAdmin) e as credenciais do gestor sao apagadas', async () => {
  const gestor = await db.getUserByEmail(c.adminEmail);
  await biometriaStore.registrarCredencial({
    credentialId: 'cred-gestor-pk-1', userId: gestor.id, academyId: c.acad.id, label: 'Gestor',
    publicKey: 'chave', alg: -7, signCount: 0
  });
  assert.equal((await biometriaStore.listarAtivasPorUsuario(gestor.id)).length, 1);
  await db.upsertAcademyAdmin({ academyId: c.acad.id, name: 'Gestor', email: c.adminEmail, password: 'gestor-nova-99' });
  assert.deepEqual(await biometriaStore.listarPorUsuario(gestor.id), []);
});
