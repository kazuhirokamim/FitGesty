// @tear-proof fitgesty-v2-hardening
/*
  Onda 8 / item 1 (LGPD): o claim `pv` do JWT nao pode ser um oraculo offline da senha.
  Antes: pv = sha256('pv1:' + hash)[0:16], sem segredo. Com hash LEGADO (texto puro / SHA-256 sem sal) quem so
  tinha o JWT testava senhas offline. Agora: HMAC-SHA256 com JWT_SECRET (como o Login Mestre).
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { db, call, login, resetRateLimits } = ctx;
const auth = require('../backend/auth');
let c;

before(async () => { c = await ctx.cenario('pvh'); });
after(() => ctx.cleanup());
beforeEach(() => resetRateLimits());

const decodePayload = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
const sha16 = (txt) => crypto.createHash('sha256').update(`pv1:${txt}`).digest('hex').slice(0, 16);
// Atacante: tem so o JWT (log de proxy/HAR). Nao tem JWT_SECRET nem o banco.
const SENHA = 'Legado#2020';
const SENHA_NOVA = 'outra-senha-NOVA-9';
const dicionario = ['123456', 'senha123', 'Legado#2019', SENHA, 'qwerty', crypto.createHash('sha256').update(SENHA).digest('hex')];
const atacar = (pv) => dicionario.find((g) => sha16(g) === pv) || null;

async function gravarHash(userId, hash) {
  await db.sbFetch('users', { method: 'PATCH', query: `id=eq.${encodeURIComponent(userId)}`, body: { password_hash: hash } });
}

test('feliz: pv e HMAC com o segredo do servidor (nao e o sha256 puro do hash)', () => {
  const pv = auth.passwordFingerprint('scrypt$salt:hash');
  assert.match(pv, /^[0-9a-f]{16}$/);
  assert.notEqual(pv, sha16('scrypt$salt:hash'));
  const esperado = crypto.createHmac('sha256', process.env.JWT_SECRET).update('pv2:scrypt$salt:hash').digest('hex').slice(0, 16);
  assert.equal(pv, esperado);
  assert.equal(auth.passwordFingerprint(''), undefined);
  assert.equal(auth.passwordFingerprint(undefined), undefined);
});

test('borda: o pv muda com o segredo (sem JWT_SECRET nao ha como testar senhas offline)', () => {
  const rodar = (secret) => execFileSync(process.execPath, ['-e',
    `process.stdout.write(require(${JSON.stringify(path.resolve(__dirname, '../backend/auth'))}).passwordFingerprint('mesmo-hash'))`
  ], { env: { ...process.env, NODE_ENV: 'test', JWT_SECRET: secret }, encoding: 'utf8' });
  const a = rodar('a'.repeat(40));
  const b = rodar('b'.repeat(40));
  assert.notEqual(a, b);
  assert.equal(a, rodar('a'.repeat(40)));
});

test('erro (PoC LGPD): regravacao em scrypt falha e o token do login NAO entrega a senha legada', async () => {
  const user = await db.getUserByEmail(c.alunoEmail);
  await gravarHash(user.id, SENHA); // hash legado = texto puro
  const orig = db.upgradeLegacyPassword;
  db.upgradeLegacyPassword = async () => { throw new Error('banco indisponivel (simulado)'); };
  const silencio = test.mock.method(console, 'error', () => {});
  try {
    const r = await login(c.alunoEmail, SENHA);
    assert.equal(r.status, 200);
    const pv = decodePayload(r.body.token).pv;
    assert.match(pv, /^[0-9a-f]{16}$/);
    assert.equal(atacar(pv), null, 'pv nao pode permitir recuperar a senha por dicionario offline');
    // O token do hash legado segue valido enquanto a senha nao muda.
    assert.equal((await call('GET', '/api/auth/me', { token: r.body.token })).status, 200);
  } finally {
    db.upgradeLegacyPassword = orig;
    silencio.mock.restore();
  }
});

test('erro: a falha da regravacao e registrada, sem dado pessoal (e-mail, senha, hash)', async () => {
  const user = await db.getUserByEmail(c.alunoEmail);
  await gravarHash(user.id, SENHA);
  const orig = db.upgradeLegacyPassword;
  db.upgradeLegacyPassword = async () => {
    const e = new Error(`falha ao gravar ${c.alunoEmail} senha=${SENHA}`);
    e.code = 'PGRST000';
    throw e;
  };
  const log = test.mock.method(console, 'error', () => {});
  try {
    const r = await login(c.alunoEmail, SENHA);
    assert.equal(r.status, 200);
    assert.ok(log.mock.callCount() >= 1, 'a falha precisa ser registrada');
    const texto = log.mock.calls.map((x) => x.arguments.map(String).join(' ')).join('\n');
    assert.match(texto, /PGRST000/);
    assert.ok(!texto.includes(c.alunoEmail), 'log nao pode conter e-mail');
    assert.ok(!texto.includes(SENHA), 'log nao pode conter senha');
  } finally {
    db.upgradeLegacyPassword = orig;
    log.mock.restore();
  }
});

test('borda: regravacao ok (controle) emite pv sem oraculo e o token vale', async () => {
  const user = await db.getUserByEmail(c.alunoEmail);
  await gravarHash(user.id, SENHA);
  const r = await login(c.alunoEmail, SENHA);
  assert.equal(r.status, 200);
  assert.equal(atacar(decodePayload(r.body.token).pv), null);
  assert.ok((await db.getUserByEmail(c.alunoEmail)).passwordHash.includes(':'), 'hash regravado em scrypt');
  assert.equal((await call('GET', '/api/auth/me', { token: r.body.token })).status, 200);
});

test('erro: trocar a senha continua derrubando o token antigo (pv HMAC muda com o hash)', async () => {
  const antes = (await login(c.alunoEmail, SENHA)).body.token;
  assert.equal((await call('GET', '/api/auth/me', { token: antes })).status, 200);
  const put = await call('PUT', `/api/members/${c.aluno.id}`, { token: c.tokenGestor, body: { password: SENHA_NOVA } });
  assert.equal(put.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: antes })).status, 401);
  const novo = await login(c.alunoEmail, SENHA_NOVA);
  assert.equal(novo.status, 200);
  assert.equal((await call('GET', '/api/auth/me', { token: novo.body.token })).status, 200);
});

test('borda: token emitido com o pv antigo (sha256 sem segredo) deixa de valer', async () => {
  const user = await db.getUserByEmail(c.alunoEmail);
  const tokenAntigo = auth.generateToken({
    userId: user.id, academyId: user.academyId, memberId: user.memberId, name: user.name,
    academyName: 'x', role: user.role, amr: 'pwd', pv: sha16(user.passwordHash), isDemo: false
  });
  assert.equal((await call('GET', '/api/auth/me', { token: tokenAntigo })).status, 401);
});
