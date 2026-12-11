/*
  Onda 5 / item 2: a revogacao de JWT nao pode ter efeito sobre OUTROS usuarios. Um aluno que faz
  login+logout sem parar enche so a cota dele (por sub); sem espaco, descarta-se so o vencido e, no
  limite, a marca d'agua vale apenas para o proprio usuario (nunca global).
*/
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 't'.repeat(40);

const { test } = require('node:test');
const assert = require('node:assert/strict');
const auth = require('../backend/auth');

const tok = (userId, role, segundos) => auth.generateToken({ userId, role }, segundos);

test('feliz: logout revoga o token do proprio usuario e preserva o dos outros', () => {
  const aluno = tok('aluno-feliz', 'aluno');
  const gestor = tok('gestor-feliz', 'admin');
  assert.equal(auth.revokeToken(aluno), true);
  assert.equal(auth.verifyToken(aluno), null);
  assert.ok(auth.verifyToken(gestor));
});

test('erro: 50 mil ciclos de login+logout de um aluno nao derrubam gestor nem superadmin, e o logout segue revogando', () => {
  const gestor = tok('gestor-outra-academia', 'admin');
  const superadmin = tok('superadmin-master', 'superadmin');
  const gestorCurto = tok('gestor-sessao-curta', 'admin', 120);
  let ultimo;
  for (let i = 0; i < 50000; i++) {
    const t = tok('aluno-abusivo', 'aluno');
    auth.revokeToken(t);
    ultimo = t;
    assert.ok(auth.revokedCount() <= auth.MAX_REVOKED);
  }
  assert.equal(auth.verifyToken(ultimo), null, 'o logout do proprio aluno continua revogando');
  assert.ok(auth.verifyToken(gestor), 'gestor de outra academia segue logado');
  assert.ok(auth.verifyToken(superadmin), 'superadmin segue logado');
  assert.ok(auth.verifyToken(gestorCurto), 'sessao curta de outro usuario nao cai por marca d agua');
  assert.ok(auth.revokedCount() <= auth.MAX_REVOKED_POR_USUARIO + 5, 'o aluno ocupa so a cota dele: ' + auth.revokedCount());
  // e o aluno ainda consegue revogar um token novo depois da saturacao
  const novo = tok('aluno-abusivo', 'aluno', 7 * 24 * 3600);
  assert.ok(auth.verifyToken(novo));
  assert.equal(auth.revokeToken(novo), true);
  assert.equal(auth.verifyToken(novo), null);
});

test('borda: sem espaco global, quem revoga so afeta a si mesmo (marca por usuario) e nenhum outro cai', () => {
  const inocente = tok('inocente-global', 'admin');
  // enche o teto global com usuarios distintos (cada um dentro da propria cota)
  const longo = 7 * 24 * 3600;
  // Laco com teto: se a invariante (cada revogacao ocupa 1 vaga da lista) regredir, o teste FALHA em vez de travar o npm test.
  const teto = auth.MAX_REVOKED + 10;
  let iteracoes = 0;
  while (auth.revokedCount() < auth.MAX_REVOKED && iteracoes < teto) {
    auth.revokeToken(tok('u-global-' + iteracoes, 'aluno', longo));
    iteracoes++;
  }
  assert.equal(auth.revokedCount(), auth.MAX_REVOKED,
    `a lista global deveria encher em ate ${auth.MAX_REVOKED} revogacoes (rodou ${iteracoes}; contagem ${auth.revokedCount()})`);
  assert.ok(iteracoes <= auth.MAX_REVOKED, `cada revogacao de usuario distinto ocupa 1 vaga: ${iteracoes} iteracoes`);
  const outro = tok('quase-no-limite', 'aluno', longo);
  assert.equal(auth.revokeToken(outro), true, 'revoga mesmo com a lista global cheia');
  assert.equal(auth.verifyToken(outro), null);
  assert.ok(auth.revokedCount() <= auth.MAX_REVOKED);
  assert.ok(auth.verifyToken(inocente), 'usuario que nao revogou nada nao e afetado');
  assert.ok(auth.verifyToken(tok('u-global-0', 'aluno', 10 * 24 * 3600)), 'nem um usuario cujo token foi revogado antes, se o novo vence depois');
});

test('borda: purga remove so o vencido e a marca de usuario tambem vence', () => {
  const t = tok('efemero-onda5', 'aluno', 60);
  auth.revokeToken(t);
  auth.purgeRevoked(Math.floor(Date.now() / 1000) + 30 * 24 * 3600);
  assert.equal(auth.revokedCount(), 0, 'passados 30 dias nada resta (entradas e marcas venceram)');
});
