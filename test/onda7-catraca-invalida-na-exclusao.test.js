/*
  Onda 7 / item 2: o cache da catraca (estatisticas 60 s, status 15 s) e limpo quando o titular ou a academia
  sao excluidos (LGPD): nome e acessos de quem foi apagado nao podem seguir no painel ate o TTL vencer.
  Roda pelas rotas reais (DELETE /api/members/:id) e pelo db.deleteAcademy, com cache quente. Banco local.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
const presenca = require('../backend/db-presenca');
after(() => ctx.cleanup());

const entrada = (acad, aluno, nome) => db.sbFetch('acessos', { method: 'POST', single: true, body: {
  id: crypto.randomUUID(), academy_id: acad.id, aluno_id: aluno.id, aluno_nome: nome, metodo: 'catraca',
  tipo: 'ENTRADA', data_hora: new Date().toISOString() } });
const painel = async (token) => {
  const est = await call('GET', '/api/catraca/estatisticas', { token });
  const st = await call('GET', '/api/catraca/status', { token });
  return { est, st, texto: JSON.stringify([est.body, st.body]) };
};

let A; let B;
before(async () => {
  A = await ctx.cenario('ia'); B = await ctx.cenario('ib');
  await db.sbFetch('members', { method: 'PATCH', query: `id=eq.${A.aluno.id}`, body: { name: 'Fulana Sigilosa Alfa' } });
  await db.sbFetch('members', { method: 'PATCH', query: `id=eq.${B.aluno.id}`, body: { name: 'Beltrano Reservado Beta' } });
  await entrada(A.acad, A.aluno, 'Fulana Sigilosa Alfa');
  await entrada(B.acad, B.aluno, 'Beltrano Reservado Beta');
});

test('feliz (controle): com cache quente o gestor ve o proprio aluno; o cache existe de fato', async () => {
  presenca.limparCacheEstatisticas();
  const a = await painel(A.tokenGestor);
  assert.ok(a.texto.includes('Fulana Sigilosa Alfa'));
  assert.ok(a.texto.includes(A.aluno.id));
  const b = await painel(B.tokenGestor);
  assert.ok(b.texto.includes('Beltrano Reservado Beta'));
  assert.ok(!b.texto.includes('Fulana'), 'isolamento por academia com cache quente');
  assert.equal(presenca.tamanhoCacheEstatisticas(), 2);
});

test('erro/LGPD: excluir o titular com cache quente remove nome e id das estatisticas e do status na hora; a outra academia segue em cache', async () => {
  await painel(A.tokenGestor); // esquenta de novo
  const del = await call('DELETE', `/api/members/${A.aluno.id}`, { token: A.tokenGestor });
  assert.equal(del.status, 200);
  assert.equal((await db.sbFetch('members', { query: `id=eq.${A.aluno.id}` })).length, 0, 'membro apagado no banco');
  assert.equal((await db.sbFetch('acessos', { query: `aluno_id=eq.${A.aluno.id}` })).length, 0, 'acessos apagados no banco');

  const depois = await painel(A.tokenGestor);
  assert.ok(!depois.texto.includes('Fulana Sigilosa Alfa'), 'nome nao aparece mais');
  assert.ok(!depois.texto.includes(A.aluno.id), 'id nao aparece mais');
  assert.equal(depois.est.body.totalAlunos, 0);
  assert.equal(depois.est.body.totalAcessos, 0);
  assert.equal(presenca.tamanhoCacheEstatisticas(), 2, 'A refeita; B continua (nao foi limpa a toa)');
});

test('borda: excluir aluno inexistente/de outra academia nao quebra e nao limpa o cache de terceiros', async () => {
  await painel(B.tokenGestor);
  const antes = presenca.tamanhoCacheEstatisticas();
  const r = await call('DELETE', `/api/members/${crypto.randomUUID()}`, { token: A.tokenGestor });
  assert.equal(r.status, 403);
  assert.equal(presenca.tamanhoCacheEstatisticas(), antes);
});

test('erro/LGPD: excluir a academia com cache quente limpa as duas entradas dela e preserva a de outra academia', async () => {
  await painel(A.tokenGestor); await painel(B.tokenGestor);
  const tamanho = presenca.tamanhoCacheEstatisticas();
  const tamanhoStatus = presenca.tamanhoCacheStatus();
  assert.ok(tamanho >= 2 && tamanhoStatus >= 2);
  const removida = await db.deleteAcademy(A.acad.id);
  assert.deepEqual(removida, { id: A.acad.id });
  assert.equal(presenca.tamanhoCacheEstatisticas(), tamanho - 1, 'so a entrada da academia excluida saiu (estatisticas)');
  assert.equal(presenca.tamanhoCacheStatus(), tamanhoStatus - 1, 'so a entrada da academia excluida saiu (status)');
  const est = await db.getEstatisticasCatraca(A.acad.id);
  assert.equal(est.totalAlunos, 0);
  assert.equal(est.totalAcessos, 0);
  const b = await painel(B.tokenGestor);
  assert.ok(b.texto.includes('Beltrano Reservado Beta'), 'outra academia intacta');
});

test('borda: excluir academia com id invalido devolve null e nao mexe no cache das demais', async () => {
  const C = await ctx.cenario('ic');
  await db.getEstatisticasCatraca(C.acad.id);
  await db.getStatusPresenca(C.acad.id);
  const antes = presenca.tamanhoCacheEstatisticas();
  assert.equal(await db.deleteAcademy('nao-e-uuid'), null);
  assert.equal(presenca.tamanhoCacheEstatisticas(), antes);
  assert.equal(presenca.tamanhoCacheStatus() >= 1, true);
});
