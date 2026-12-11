/*
  Onda 5 / item 15: em producao as respostas JSON saem compactas (sem indentacao); fora dela seguem indentadas
  (legiveis para depuracao). O conteudo e identico.
*/
process.env.JWT_SECRET = 't'.repeat(40);
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { send, STATUS } = require('../backend/http-utils');

const original = process.env.NODE_ENV;
afterEach(() => { process.env.NODE_ENV = original; });

function enviar(payload) {
  let corpo = '';
  const res = { writeHead() {}, end(d) { corpo = d; }, getHeader() {}, setHeader() {} };
  send(res, STATUS.OK, payload, {}, { headers: {}, socket: {} });
  return corpo;
}
const dados = { a: 1, lista: [{ x: 'y' }, { z: [1, 2, 3] }], texto: 'olá\nmundo' };

test('feliz: em producao o JSON e compacto e equivalente', () => {
  process.env.NODE_ENV = 'production';
  const c = enviar(dados);
  assert.equal(c, JSON.stringify(dados));
  assert.ok(!c.includes('\n  '));
  assert.deepEqual(JSON.parse(c), dados);
});

test('borda: fora de producao segue indentado; sem payload devolve corpo vazio', () => {
  process.env.NODE_ENV = 'test';
  assert.equal(enviar(dados), JSON.stringify(dados, null, 2));
  process.env.NODE_ENV = 'production';
  assert.equal(enviar(undefined), '');
});

test('erro: payload numerico/nulo/lista continua serializando em producao', () => {
  process.env.NODE_ENV = 'production';
  assert.equal(enviar(null), 'null');
  assert.equal(enviar([1, 2]), '[1,2]');
  assert.equal(enviar({ ok: true }), '{"ok":true}');
});
