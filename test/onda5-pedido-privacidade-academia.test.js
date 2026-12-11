/*
  Onda 5 / item 12: o pedido de privacidade do aluno identifica a academia (campo opcional "academia", gravado no
  texto do pedido, sem mudar o schema) e a pagina explica o canal correto: a academia e a controladora.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/boot');
const { validatePedidoPrivacidade } = require('../backend/privacidade-validation');

const ctx = boot({ env: { SUPER_ADMIN_EMAIL: 'mestre-pa5@teste.com', SUPER_ADMIN_PASSWORD: 'mestre-pa5-1' } });
const { call, db } = ctx;
const PUB = path.join(__dirname, '..', 'frontend', 'public');
let sa;
before(async () => { ctx.resetRateLimits(); sa = (await ctx.login('mestre-pa5@teste.com', 'mestre-pa5-1')).body.token; });
after(() => { delete process.env.SUPER_ADMIN_EMAIL; delete process.env.SUPER_ADMIN_PASSWORD; ctx.cleanup(); });
beforeEach(() => ctx.resetRateLimits());

const base = { nome: 'Aluna Teste', contato: 'aluna@teste.com', tipo: 'exclusao' };

test('feliz: pedido com academia grava a academia junto da observacao', async () => {
  const r = await call('POST', '/api/privacidade/pedidos', { body: { ...base, academia: 'Academia Central', observacao: 'Quero sair' } });
  assert.equal(r.status, 201);
  const lista = (await call('GET', '/api/superadmin/privacidade/pedidos', { token: sa })).body;
  const ped = lista.find((p) => p.contato === 'aluna@teste.com');
  assert.match(ped.observacao, /^Academia: Academia Central/);
  assert.match(ped.observacao, /Quero sair/);
});

test('feliz: sem academia o pedido segue valido e a observacao fica como antes', () => {
  const { value, error } = validatePedidoPrivacidade({ ...base, observacao: 'oi' });
  assert.equal(error, undefined);
  assert.equal(value.observacao, 'oi');
  assert.equal(validatePedidoPrivacidade(base).value.observacao, null);
});

test('borda: so a academia (sem observacao) vira "Academia: X"; limite de 500 caracteres vale para o texto gravado', () => {
  assert.equal(validatePedidoPrivacidade({ ...base, academia: ' Academia Central ' }).value.observacao, 'Academia: Academia Central');
  const longa = validatePedidoPrivacidade({ ...base, academia: 'A'.repeat(80), observacao: 'o'.repeat(500) });
  assert.ok(longa.error, 'texto gravado passaria de 500');
  const cabe = validatePedidoPrivacidade({ ...base, academia: 'A'.repeat(80), observacao: 'o'.repeat(400) });
  assert.ok(cabe.value && cabe.value.observacao.length <= 500);
});

test('erro: academia nao-texto, gigante ou com quebra de linha e recusada (400)', async () => {
  for (const academia of [{}, ['x'], 5, 'A'.repeat(81)]) {
    const r = await call('POST', '/api/privacidade/pedidos', { body: { ...base, academia } });
    assert.equal(r.status, 400, JSON.stringify(academia).slice(0, 20));
  }
  const nl = validatePedidoPrivacidade({ ...base, academia: 'Central\nAcademia: Falsa' });
  assert.ok(nl.error || !/\n/.test(nl.value.observacao), 'quebra de linha nao pode forjar outro rotulo');
});

test('texto: a pagina traz o campo da academia e explica que a academia e a controladora e como o pedido chega a ela', () => {
  const html = fs.readFileSync(path.join(PUB, 'privacidade.html'), 'utf8');
  assert.match(html, /name="academia"/);
  assert.match(html, /<label[^>]*for="privAcademia"/);
  assert.match(html, /academia[^<]*controladora[^<]*FitGesty[^<]*(repassa|encaminha)/i);
  assert.match(fs.readFileSync(path.join(PUB, 'privacidade.js'), 'utf8'), /academia: dados\.get\('academia'\)/);
});

void db;
