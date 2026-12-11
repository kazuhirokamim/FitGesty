/*
  Onda 4 / item 13: denylist de JWT cheia nao pode "desrevogar" token. Ao encher, descarta so o vencido;
  se ainda assim estiver cheia, a entrada mais antiga sai, mas o token dela segue recusado (fail-closed:
  tokens cuja revogacao nao e mais verificavel, com validade ate a da entrada solta, sao recusados).
*/
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 't'.repeat(40);

const { test } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../backend/auth');

const BASE = 3600; // segundos de validade do primeiro token revogado
const tok = (id, segundos) => auth.generateToken({ id }, segundos);

test('feliz: revogar abaixo do limite recusa o token e nao afeta os demais', () => {
  const a = tok('feliz-a', 7200);
  const b = tok('feliz-b', 7200);
  assert.equal(auth.revokeToken(a), true);
  assert.equal(auth.verifyToken(a), null);
  assert.ok(auth.verifyToken(b));
});

test('erro: denylist cheia de entradas validas NAO solta a revogacao mais antiga', () => {
  const revogados = [];
  const jaNaLista = auth.revokedCount(); // o teste anterior ja revogou 1 token
  const faltam = auth.MAX_REVOKED - jaNaLista;
  for (let i = 0; i < faltam; i++) {
    const t = tok('cheio' + i, BASE + i + 10);
    assert.equal(auth.revokeToken(t), true);
    if (i < 3 || i === faltam - 1) revogados.push(t);
  }
  assert.equal(auth.revokedCount(), auth.MAX_REVOKED, 'lista exatamente cheia, nada solto ainda');
  const longo = tok('longo-vivo', 86400); // mais longo que todos: nao e afetado
  const curto = tok('curto-vivo', 60); // vale agora; depois do overflow cai junto da marca (ver teste de borda)
  assert.ok(auth.verifyToken(longo));
  assert.ok(auth.verifyToken(curto));

  // overflow: mais uma revogacao com o mapa cheio de entradas ainda validas
  const novo = tok('overflow', 90000);
  assert.equal(auth.revokeToken(novo), true);
  assert.ok(auth.revokedCount() <= auth.MAX_REVOKED, 'tamanho ' + auth.revokedCount());
  assert.equal(auth.verifyToken(novo), null, 'o novo ficou revogado');
  for (const t of revogados) assert.equal(auth.verifyToken(t), null, 'revogacao anterior segue valendo');
  assert.ok(auth.verifyToken(longo), 'token longo e nao revogado segue valido');
  assert.equal(auth.verifyToken(curto), null, 'vence antes da entrada solta: nao e mais verificavel, fica recusado');
});

test('borda: token nao revogado com validade ate a da entrada solta passa a ser recusado (fail-closed)', () => {
  // A entrada solta tinha validade BASE+10; um token vivo que vence antes ou junto dela nao e mais verificavel.
  const naoVerificavel = tok('antigo-vivo', BASE);
  assert.equal(auth.verifyToken(naoVerificavel), null);
});

test('borda: a marca some sozinha quando vence (token valido depois dela continua passando)', () => {
  const depois = tok('depois-da-marca', 200000);
  assert.ok(auth.verifyToken(depois));
});
