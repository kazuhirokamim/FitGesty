// @tear-proof fitgesty-v2-hardening
/*
  Logout fail-closed: se a revogacao nao couber (lista global cheia e mapa de marcas cheio de marcas vivas),
  o servidor NAO pode responder 200 {ok:true} com o token seguindo valido. Responde 503 com mensagem clara,
  registra log sem dado pessoal e NAO limpa o cookie (o cliente precisa poder tentar de novo).
  Logout idempotente continua 200: token ja revogado/invalido/expirado nao e falha.
*/
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const { call, cleanup } = boot();
const auth = require('../backend/auth');
const security = require('../backend/security');

after(() => cleanup());

const tok = (userId, segundos = 86400) => auth.generateToken({ userId, role: 'aluno', academyId: 'a1' }, segundos);
const cookieDe = (token) => `${security.SESSION_COOKIE}=${encodeURIComponent(token)}`;

// Enche a lista global (50000 revogacoes vivas, 100 por usuario) e o mapa de marcas (10000 marcas vivas).
function saturar() {
  const usuarios = Math.ceil(auth.MAX_REVOKED / auth.MAX_REVOKED_POR_USUARIO);
  for (let u = 0; u < usuarios; u++) {
    for (let j = 0; j < auth.MAX_REVOKED_POR_USUARIO; j++) auth.revokeToken(tok(`enc-${u}`));
  }
  assert.equal(auth.revokedCount(), auth.MAX_REVOKED, 'lista global cheia');
  for (let u = 0; u < 10000; u++) auth.revokeToken(tok(`marca-${u}`));
}

test('feliz: logout normal responde 200, revoga o token e limpa o cookie', async () => {
  const t = tok('feliz');
  const r = await call('POST', '/api/logout', { token: t });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(auth.verifyToken(t), null);
  assert.match(String(r.headers['set-cookie']), /Max-Age=0|Expires=/i);
});

test('borda: logout idempotente (sem token, token invalido, ja revogado) segue 200', async () => {
  assert.equal((await call('POST', '/api/logout')).status, 200);
  assert.equal((await call('POST', '/api/logout', { token: 'nao.e.jwt' })).status, 200);
  const t = tok('idem');
  assert.equal((await call('POST', '/api/logout', { token: t })).status, 200);
  assert.equal((await call('POST', '/api/logout', { token: t })).status, 200, 'segunda vez: ja revogado');
});

test('erro: revogacao que nao cabe responde 503 (nao 200), token segue sem fingir sucesso, log sem dado pessoal, cookie preservado', async () => {
  saturar();
  const email = 'vitima.sigilosa@academia.test';
  const t = auth.generateToken({ userId: 'vitima-real', email, role: 'aluno', academyId: 'a1' }, 86400);
  const erros = [];
  const origErr = console.error; const origWarn = console.warn;
  console.error = (...a) => erros.push(a.map(String).join(' '));
  console.warn = (...a) => erros.push(a.map(String).join(' '));
  let r; let rCookie;
  try {
    r = await call('POST', '/api/logout', { token: t });
    rCookie = await call('POST', '/api/logout', { headers: { cookie: cookieDe(t) } });
  } finally { console.error = origErr; console.warn = origWarn; }

  assert.equal(auth.verifyToken(t) !== null, true, 'premissa: a revogacao realmente nao coube');
  assert.equal(r.status, 503, 'falha fechada: nao diz que saiu');
  assert.match(r.body.error, /sess[aã]o|sair|encerrar/i, 'mensagem clara');
  assert.notEqual(r.body.ok, true);
  assert.equal(r.headers['set-cookie'], undefined, 'nao limpa o cookie: o cliente pode tentar de novo');
  assert.equal(rCookie.status, 503, 'o caminho do cookie tambem falha fechado');
  assert.ok(erros.length >= 1, 'registrou log');
  const bag = erros.join('\n');
  for (const s of [email, 'vitima-real', t, 'a1']) assert.ok(!bag.includes(s), `log sem "${s.slice(0, 12)}"`);
});

test('borda: quem ja tem marca d\'agua vigente sempre cabe (atualiza a propria): 200 e token recusado, mesmo saturado', async () => {
  const comMarca = tok('marca-0');
  const r = await call('POST', '/api/logout', { token: comMarca });
  assert.equal(r.status, 200);
  assert.equal(auth.verifyToken(comMarca), null);
});

test('efeito: quando o espaco volta (entradas vencem), o mesmo logout passa a funcionar e o token cai', async () => {
  const ant = Date.now;
  const t0 = ant();
  Date.now = () => t0 + 86400 * 1000 + 5000; // tudo o que enchia a lista venceu
  try {
    const novo = tok('depois-do-vencimento', 600);
    const r = await call('POST', '/api/logout', { token: novo });
    assert.equal(r.status, 200);
    assert.equal(auth.verifyToken(novo), null);
  } finally { Date.now = ant; }
});
