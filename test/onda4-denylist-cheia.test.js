// @tear-proof fitgesty-v2-hardening
/*
  Onda 4 / item 13 (contrato revisado na Onda 5 / item 2): denylist de JWT cheia nao pode "desrevogar" token.
  A cota e POR USUARIO: ao encher a dele, descarta-se so o vencido; se ainda cheia, a entrada mais antiga sai
  mas o token dela segue recusado (marca d'agua DAQUELE usuario, fail-closed). Nenhum outro usuario e afetado.
*/
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 't'.repeat(40);

const { test } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../backend/auth');

const BASE = 3600; // segundos de validade do primeiro token revogado
const tok = (userId, segundos) => auth.generateToken({ userId }, segundos);

test('feliz: revogar abaixo do limite recusa o token e nao afeta os demais', () => {
  const a = tok('feliz-a', 7200);
  const b = tok('feliz-b', 7200);
  assert.equal(auth.revokeToken(a), true);
  assert.equal(auth.verifyToken(a), null);
  assert.ok(auth.verifyToken(b));
});

test('erro: cota do usuario cheia de entradas validas NAO solta a revogacao mais antiga', () => {
  const revogados = [];
  for (let i = 0; i < auth.MAX_REVOKED_POR_USUARIO; i++) {
    const t = tok('cheio', BASE + i + 10);
    assert.equal(auth.revokeToken(t), true);
    if (i < 3) revogados.push(t);
  }
  const longo = tok('cheio', 86400); // mais longo que todos: nao e afetado
  const curto = tok('cheio', 60); // vence antes da entrada solta: nao e mais verificavel
  const deOutro = tok('outro-usuario', 60);
  assert.ok(auth.verifyToken(longo));
  assert.ok(auth.verifyToken(curto));

  const novo = tok('cheio', 90000); // overflow da cota
  assert.equal(auth.revokeToken(novo), true);
  assert.equal(auth.verifyToken(novo), null, 'o novo ficou revogado');
  for (const t of revogados) assert.equal(auth.verifyToken(t), null, 'revogacao anterior segue valendo');
  assert.ok(auth.verifyToken(longo), 'token longo e nao revogado segue valido');
  assert.equal(auth.verifyToken(curto), null, 'fail-closed so para o proprio usuario');
  assert.ok(auth.verifyToken(deOutro), 'outro usuario nao e afetado pela cota cheia');
});

test('borda: a marca e do usuario: token dele com validade ate a da entrada solta e recusado, o de outro passa', () => {
  assert.equal(auth.verifyToken(tok('cheio', BASE)), null);
  assert.ok(auth.verifyToken(tok('outro-usuario', BASE)));
});

test('borda: a marca some sozinha quando vence (token valido depois dela continua passando)', () => {
  assert.ok(auth.verifyToken(tok('cheio', 200000)));
});
