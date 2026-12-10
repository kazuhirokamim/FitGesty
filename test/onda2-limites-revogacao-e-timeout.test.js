/*
  Onda 2 / item 15:
  - denylist de JWT revogados (revokedJti) tem limite de tamanho e expira entradas vencidas;
  - sbFetch (modo Supabase) tem timeout via AbortController e nao pendura a requisicao.
*/
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 't'.repeat(40);
delete process.env.FITGESTY_LOCAL_DB;
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../backend/auth');
const core = require('../backend/db-core');

const fetchOriginal = global.fetch;
afterEach(() => { global.fetch = fetchOriginal; delete process.env.SB_FETCH_TIMEOUT_MS; });

// ── revokedJti ──
test('revogacao feliz: token revogado deixa de valer e conta na denylist', () => {
  const antes = auth.revokedCount();
  const t = auth.generateToken({ id: 'u1' });
  assert.ok(auth.verifyToken(t));
  assert.equal(auth.revokeToken(t), true);
  assert.equal(auth.verifyToken(t), null);
  assert.equal(auth.revokedCount(), antes + 1);
});

test('revogacao borda: a denylist nunca passa do limite e os tokens mais recentes continuam revogados', () => {
  const tokens = [];
  const total = auth.MAX_REVOKED + 25;
  for (let i = 0; i < total; i++) {
    const t = auth.generateToken({ id: `u${i}` });
    auth.revokeToken(t);
    if (i >= total - 5) tokens.push(t);
  }
  assert.ok(auth.revokedCount() <= auth.MAX_REVOKED, `tamanho ${auth.revokedCount()} acima do limite ${auth.MAX_REVOKED}`);
  for (const t of tokens) assert.equal(auth.verifyToken(t), null, 'token recem-revogado precisa seguir revogado');
});

test('revogacao borda: entradas vencidas saem na purga (expiracao)', () => {
  const t = auth.generateToken({ id: 'efemero' }, 60);
  auth.revokeToken(t);
  assert.equal(auth.verifyToken(t), null);
  assert.ok(auth.revokedCount() >= 1);
  auth.purgeRevoked(Math.floor(Date.now() / 1000) + 25 * 3600);
  assert.equal(auth.revokedCount(), 0, 'passadas 25h todas as entradas venceram (token dura 24h)');
});

test('revogacao erro: token invalido ou ja revogado nao entra na denylist', () => {
  const antes = auth.revokedCount();
  assert.equal(auth.revokeToken('lixo'), false);
  assert.equal(auth.revokeToken(null), false);
  assert.equal(auth.revokedCount(), antes);
});

// ── sbFetch timeout ──
test('sbFetch feliz: envia um AbortSignal e devolve os dados', async () => {
  let sinal;
  global.fetch = async (_u, opts) => { sinal = opts.signal; return { ok: true, status: 200, text: async () => '[{"id":1}]' }; };
  const r = await core.sbFetch('members', {});
  assert.deepEqual(r, [{ id: 1 }]);
  assert.ok(sinal && typeof sinal.aborted === 'boolean', 'sem AbortSignal na chamada');
  assert.equal(sinal.aborted, false);
});

test('sbFetch erro: requisicao que nunca responde aborta no tempo limite com erro claro (504)', async () => {
  process.env.SB_FETCH_TIMEOUT_MS = '50';
  global.fetch = (_u, opts) => new Promise((_res, rej) => {
    opts.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; rej(e); });
  });
  const t0 = Date.now();
  await assert.rejects(core.sbFetch('members', {}), (e) => e.status === 504 && /tempo/i.test(e.message));
  assert.ok(Date.now() - t0 < 2000);
});

test('sbFetch borda: erro de rede comum continua propagando como estava', async () => {
  global.fetch = async () => { throw new Error('ECONNRESET'); };
  await assert.rejects(core.sbFetch('members', {}), /ECONNRESET/);
});
