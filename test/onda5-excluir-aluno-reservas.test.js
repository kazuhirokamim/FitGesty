/*
  Onda 5 / item 9: excluir o aluno (LGPD) apaga tambem as reservas de equipamento em nome dele
  (reservas_equipamentos.solicitante_id / solicitante_nome); reservas de outros alunos ficam.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
let c;
before(async () => { c = await ctx.cenario('rv5'); });
after(() => ctx.cleanup());

const reserva = (id, alunoId, nome) => db.sbFetch('reservas_equipamentos', {
  method: 'POST', single: true,
  body: { id, academy_id: c.acad.id, equipamento_id: 'e1', equipamento_nome: 'Esteira', solicitante_id: alunoId,
    solicitante_nome: nome, quantidade: 1, data_reserva: '2026-11-01', horario: '08:00', status: 'Ativa', created_at: new Date().toISOString() }
});
const todas = () => db.sbFetch('reservas_equipamentos', { query: 'order=id.asc' });

test('feliz: excluir o aluno apaga as reservas dele e preserva as dos outros', async () => {
  const outro = await db.insertMemberWithLogin(c.acad.id, { name: 'Outro Aluno', email: 'outro-rv5@teste.com', phone: '67999990001', plan: 'Mensal', status: 'Ativo' }, null);
  await reserva('r-a1', c.aluno.id, 'Aluno Teste');
  await reserva('r-a2', c.aluno.id, 'Aluno Teste');
  await reserva('r-o1', outro.id, 'Outro Aluno');
  const del = await call('DELETE', '/api/members/' + c.aluno.id, { token: c.tokenGestor });
  assert.equal(del.status, 200);
  assert.deepEqual((await todas()).map((r) => r.id), ['r-o1']);
});

test('borda: aluno sem reservas e excluido sem erro e nao mexe nas demais', async () => {
  const sem = await db.insertMemberWithLogin(c.acad.id, { name: 'Sem Reserva', email: 'sem-rv5@teste.com', phone: '67999990002', plan: 'Mensal', status: 'Ativo' }, null);
  const del = await call('DELETE', '/api/members/' + sem.id, { token: c.tokenGestor });
  assert.equal(del.status, 200);
  assert.deepEqual((await todas()).map((r) => r.id), ['r-o1']);
});

test('erro: homonimo nao perde a reserva (a exclusao casa pelo id do solicitante, nao pelo nome)', async () => {
  const a = await db.insertMemberWithLogin(c.acad.id, { name: 'Maria Souza', email: 'maria1-rv5@teste.com', phone: '67999990004', plan: 'Mensal', status: 'Ativo' }, null);
  const b = await db.insertMemberWithLogin(c.acad.id, { name: 'Maria Souza', email: 'maria2-rv5@teste.com', phone: '67999990005', plan: 'Mensal', status: 'Ativo' }, null);
  await reserva('r-ma', a.id, 'Maria Souza');
  await reserva('r-mb', b.id, 'Maria Souza');
  assert.equal((await call('DELETE', '/api/members/' + a.id, { token: c.tokenGestor })).status, 200);
  assert.deepEqual((await todas()).map((r) => r.id), ['r-mb', 'r-o1']);
});
