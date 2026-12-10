/*
  Onda 1 / item 5: a biometria nao pode driblar plano vencido (mesma regra do app: db.isPlanoVencido).
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');
const { criarFluxo } = require('./helpers/webauthn');

const ctx = boot();
const SENHA = 'senha-aluno-1';
const { call, db } = ctx;
const { criarAutenticador, cadastrarDispositivo, loginComDispositivo } = criarFluxo(call, SENHA);
let c;
let ec;

before(async () => {
  c = await ctx.cenario('bio');
  ec = criarAutenticador(-7);
  const reg = await cadastrarDispositivo(c.tokenAluno, ec);
  assert.equal(reg.verRes.status, 200);
});
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

const setVencimento = (data) => db.sbFetch('members', { method: 'PATCH', query: `id=eq.${c.aluno.id}`, body: { plan_end_date: data } });

test('feliz: plano em dia registra a presenca biometrica', async () => {
  const { verRes } = await loginComDispositivo(c.alunoEmail, ec, { signCount: 1 });
  assert.equal(verRes.status, 200);
  assert.equal(verRes.body.presenca.registrada, true);
});

test('erro: plano vencido NAO registra presenca pela biometria (login segue valido)', async () => {
  await setVencimento('2020-01-01');
  const { verRes } = await loginComDispositivo(c.alunoEmail, ec, { signCount: 2 });
  assert.equal(verRes.status, 200);
  assert.equal(verRes.body.presenca.registrada, false);
  assert.match(verRes.body.presenca.mensagem, /vencid/i);
});

test('borda: vencimento no dia de hoje ainda vale e sem data de vencimento tambem', async () => {
  await setVencimento(null);
  const { verRes } = await loginComDispositivo(c.alunoEmail, ec, { signCount: 3 });
  assert.equal(verRes.status, 200);
  assert.doesNotMatch(verRes.body.presenca.mensagem || '', /vencid/i);
  await setVencimento(new Date().toISOString().slice(0, 10));
  const hoje = await loginComDispositivo(c.alunoEmail, ec, { signCount: 4 });
  assert.doesNotMatch(hoje.verRes.body.presenca.mensagem || '', /vencid/i);
});
