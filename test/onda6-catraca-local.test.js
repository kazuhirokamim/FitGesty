/*
  Onda 6 / item 1 (ponta a ponta no banco local): a rota /api/catraca/estatisticas respeita a janela de 30 dias
  (gte no banco local), devolve truncado/janelaDias e entrega do cache na segunda chamada.
  Tambem cobre os operadores gte/gt/lte/lt do banco local.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

let env; let cen;
before(async () => {
  env = boot();
  cen = await env.cenario('o6c');
});
after(() => env.cleanup());

const DIA = 24 * 60 * 60 * 1000;
const entrada = (diasAtras, id) => ({
  academy_id: cen.acad.id, aluno_id: cen.aluno.id, aluno_nome: 'Aluno Teste', tipo: 'ENTRADA', metodo: 'app',
  data_hora: new Date(Date.now() - diasAtras * DIA).toISOString(), ...(id ? { id } : {})
});

test('local-db: gte/gt/lte/lt comparam instantes ISO e numeros; operador invalido segue falhando', async () => {
  const { localFetch } = require('../backend/local-db');
  await localFetch('pontos', { method: 'POST', body: [{ id: 'p1', n: 1, t: '2026-01-01T00:00:00.000Z' }, { id: 'p2', n: 5, t: '2026-06-01T00:00:00.000Z' }] });
  const ids = async (q) => (await localFetch('pontos', { query: `${q}&order=id.asc` })).map((r) => r.id);
  assert.deepEqual(await ids(`t=gte.${encodeURIComponent('2026-06-01T00:00:00.000Z')}`), ['p2']);
  assert.deepEqual(await ids(`t=gt.${encodeURIComponent('2026-01-01T00:00:00.000Z')}`), ['p2']);
  assert.deepEqual(await ids(`t=lt.${encodeURIComponent('2026-06-01T00:00:00.000Z')}`), ['p1']);
  assert.deepEqual(await ids('n=lte.5'), ['p1', 'p2']);
  assert.deepEqual(await ids('n=gte.2'), ['p2']);
  await assert.rejects(() => localFetch('pontos', { query: 'n=foo.5' }), /não suportado/);
});

test('rota: so entradas dos ultimos 30 dias entram; resposta traz truncado e janelaDias', async () => {
  const dbPres = require('../backend/db-presenca');
  dbPres.limparCacheEstatisticas();
  await env.db.sbFetch('acessos', { method: 'POST', body: [entrada(1), entrada(10), entrada(29), entrada(35), entrada(90)] });
  const r = await env.call('GET', '/api/catraca/estatisticas', { token: cen.tokenGestor });
  assert.equal(r.status, 200);
  assert.equal(r.body.totalAcessos, 3);
  assert.equal(r.body.truncado, false);
  assert.equal(r.body.janelaDias, 30);
  assert.equal(r.body.rankingAlunos.find((m) => m.id === cen.aluno.id).totalAcessos, 3);
});

test('rota: segunda chamada dentro do TTL vem do cache (nao enxerga a entrada nova), e o cache respeita a academia', async () => {
  await env.db.sbFetch('acessos', { method: 'POST', body: [entrada(0)] });
  const r = await env.call('GET', '/api/catraca/estatisticas', { token: cen.tokenGestor });
  assert.equal(r.body.totalAcessos, 3, 'ainda o resultado em cache');
  require('../backend/db-presenca').limparCacheEstatisticas();
  const r2 = await env.call('GET', '/api/catraca/estatisticas', { token: cen.tokenGestor });
  assert.equal(r2.body.totalAcessos, 4);
  const semPermissao = await env.call('GET', '/api/catraca/estatisticas', { token: cen.tokenAluno });
  assert.equal(semPermissao.status, 403);
});
