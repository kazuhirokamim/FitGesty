/*
  Onda 2 / item 13: setBounded/purgeExpired dos desafios de biometria nao varrem o mapa inteiro a cada
  insercao (O(N^2)). Mede os passos de iteracao com um Map instrumentado e confere a semantica.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 't'.repeat(40);

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bio = require('../backend/routes/biometric-routes');

class MapContado extends Map {
  constructor() { super(); this.passos = 0; }
  *[Symbol.iterator]() { for (const e of super[Symbol.iterator]()) { this.passos++; yield e; } }
  *entries() { for (const e of super.entries()) { this.passos++; yield e; } }
  *keys() { for (const e of super.keys()) { this.passos++; yield e; } }
  *values() { for (const e of super.values()) { this.passos++; yield e; } }
}

let agora;
beforeEach(() => { agora = 1_000_000; bio.setClock(() => agora); });

test('feliz: 5000 insercoes sem expirados fazem trabalho linear (nao quadratico)', () => {
  const m = new MapContado();
  for (let i = 0; i < 5000; i++) bio.setBounded(m, `k${i}`, { exp: agora + 300000 });
  assert.equal(m.size, 5000);
  assert.ok(m.passos <= 5000 * 3, `passos de iteracao: ${m.passos} (quadratico seria ~12,5 milhoes)`);
});

test('feliz: entradas expiradas saem e as vigentes ficam', () => {
  const m = new Map();
  bio.setBounded(m, 'velho1', { exp: agora + 10 });
  bio.setBounded(m, 'velho2', { exp: agora + 20 });
  agora += 1000;
  bio.setBounded(m, 'novo', { exp: agora + 300000 });
  assert.deepEqual([...m.keys()], ['novo']);
});

test('borda: no limite de 10000 a entrada mais antiga e despejada; regravar a mesma chave nao despeja', () => {
  const m = new Map();
  for (let i = 0; i < 10000; i++) bio.setBounded(m, `k${i}`, { exp: agora + 300000 });
  bio.setBounded(m, 'k5', { exp: agora + 300000 });
  assert.equal(m.size, 10000);
  assert.ok(m.has('k0'));
  bio.setBounded(m, 'extra', { exp: agora + 300000 });
  assert.equal(m.size, 10000);
  assert.equal(m.has('k0'), false);
  assert.ok(m.has('extra'));
});

test('borda: chave regravada com prazo novo nao e purgada junto com as expiradas na frente dela', () => {
  const m = new Map();
  bio.setBounded(m, 'a', { exp: agora + 10 });
  bio.setBounded(m, 'b', { exp: agora + 20 });
  bio.setBounded(m, 'a', { exp: agora + 300000 }); // 'a' renovada
  agora += 1000; // 'b' expirou, 'a' nao
  bio.setBounded(m, 'c', { exp: agora + 300000 });
  assert.deepEqual([...m.keys()].sort(), ['a', 'c']);
});

test('erro: purgeExpired em mapa vazio nao lanca e entrada exatamente no prazo expira', () => {
  const m = new Map();
  assert.doesNotThrow(() => bio.purgeExpired(m, agora));
  m.set('x', { exp: agora });
  bio.purgeExpired(m, agora);
  assert.equal(m.size, 0);
});
