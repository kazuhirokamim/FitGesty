/*
  Onda 5 / item 1: e-mail sem limite de tamanho virava chave de rate limit e desafio WebAuthn (OOM com
  poucos IPs). Agora: e-mail > 254 caracteres e recusado com 400 ANTES de qualquer mapa, e as chaves de
  TODOS os limitadores sao normalizadas (chave longa vira hash de tamanho fixo).
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');
const { createRateLimiter } = require('../backend/security');

let ctx; let limits;
before(() => { ctx = boot(); limits = require('../backend/rate-limits'); });
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

const gigante = (n = 1_000_000) => 'a'.repeat(n) + '@x.com';
const tamanhos = () => [
  limits.loginLimiter, limits.loginIpLimiter, limits.loginAccountLimiter,
  limits.webauthnLoginLimiter, limits.webauthnLoginIpLimiter, limits.webauthnOptionsIpLimiter
].map(l => l.size());

test('limitador: chave gigante e normalizada (tamanho fixo), chaves distintas seguem distintas', () => {
  const l = createRateLimiter({ max: 2, windowMs: 60000 });
  const k1 = 'k'.repeat(1_000_000) + '1';
  const k2 = 'k'.repeat(1_000_000) + '2';
  l.record(k1); l.record(k1);
  assert.equal(l.peek(k1).blocked, true, 'contagem por chave preservada');
  assert.equal(l.peek(k2).blocked, false, 'chaves que so diferem no fim nao colidem');
  for (const k of l.keys()) assert.ok(k.length <= 128, 'chave retida com ' + k.length);
  l.release(k1); l.release(k1);
  assert.equal(l.size(), 0);
  l.record('curta'); assert.deepEqual([...l.keys()], ['curta'], 'chaves normais ficam como estao');
});

test('feliz: e-mail de ate 254 caracteres segue o fluxo normal (401 no login, 200 nas opcoes)', async () => {
  const email = 'a'.repeat(242) + '@teste.com'; // 252
  const r = await ctx.call('POST', '/api/login', { body: { email, password: 'qualquer-12' } });
  assert.equal(r.status, 401);
  const o = await ctx.call('POST', '/api/webauthn/login-options', { body: { email } });
  assert.equal(o.status, 200);
});

test('borda: exatamente 255 caracteres e recusado com 400 em login, opcoes e verificacao, sem tocar nos mapas', async () => {
  const email = 'a'.repeat(245) + '@teste.com'; // 255
  assert.equal(email.length, 255);
  const antes = tamanhos();
  const l = await ctx.call('POST', '/api/login', { body: { email, password: 'qualquer-12' } });
  const o = await ctx.call('POST', '/api/webauthn/login-options', { body: { email } });
  const v = await ctx.call('POST', '/api/webauthn/login-verify', { body: { email, challengeId: 'x', id: 'x', rawId: 'x', clientDataJSON: 'x', authenticatorData: 'x', signature: 'x' } });
  assert.deepEqual([l.status, o.status, v.status], [400, 400, 400]);
  assert.deepEqual(tamanhos(), antes);
});

test('erro: 200 requisicoes com e-mail de 1 MB (varios IPs) nao deixam nada retido nos limitadores', async () => {
  const antes = tamanhos();
  const email = gigante(900_000);
  for (let i = 0; i < 200; i++) {
    const ip = `10.55.${i % 250}.${(i % 200) + 1}`;
    const rota = ['/api/login', '/api/webauthn/login-options', '/api/webauthn/login-verify'][i % 3];
    const body = rota === '/api/login' ? { email, password: 'x' } : { email, challengeId: 'c', id: 'i', rawId: 'i', clientDataJSON: 'c', authenticatorData: 'a', signature: 's' };
    const r = await ctx.call('POST', rota, { body, ip });
    assert.equal(r.status, 400);
  }
  assert.deepEqual(tamanhos(), antes);
  for (const l of [limits.loginLimiter, limits.webauthnLoginLimiter, limits.loginAccountLimiter]) {
    for (const k of l.keys()) assert.ok(k.length <= 300, 'chave retida com ' + k.length);
  }
});
