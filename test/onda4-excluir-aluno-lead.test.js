/*
  Onda 4 / item 14 (LGPD): excluir o aluno tambem apaga o lead dele em leads_alunos (mesma academia, casado por
  e-mail ou WhatsApp). Leads de outras pessoas e de outras academias ficam.
*/
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
let c;
let outra;

const novoLead = (academyId, extra) => db.insertStudentLead({
  academy_id: academyId, nome: 'Lead', whatsapp: '11911112222', email: null,
  cidade_informada: 'Campo Grande', modalidades: ['musculacao'], periodo_contato: 'manha', consentimento_lgpd: true,
  ...extra
});
const idsLeads = async () => ((await db.sbFetch('leads_alunos', { query: 'order=id.asc' })) || []).map((l) => l.nome).sort();

before(async () => {
  c = await ctx.cenario('ld');
  outra = await db.createAcademyWithAdmin({
    academyName: 'Outra Academia', ownerName: 'Outro', ownerEmail: 'ld-outra@teste.com',
    password: 'senha-outra-1', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
});
after(() => ctx.cleanup());
beforeEach(() => ctx.resetRateLimits());

test('feliz: excluir o aluno apaga o lead dele casado por e-mail e por WhatsApp', async () => {
  await novoLead(c.acad.id, { nome: 'Lead por email', email: c.alunoEmail, whatsapp: '11900000001' });
  await novoLead(c.acad.id, { nome: 'Lead por zap', whatsapp: '67999990000' });
  await novoLead(c.acad.id, { nome: 'Lead de terceiro', email: 'terceiro@teste.com', whatsapp: '11900000003' });
  await novoLead(outra.id, { nome: 'Lead outra academia', email: c.alunoEmail, whatsapp: '67999990000' });
  const del = await call('DELETE', '/api/members/' + c.aluno.id, { token: c.tokenGestor });
  assert.equal(del.status, 200);
  assert.deepEqual(await idsLeads(), ['Lead de terceiro', 'Lead outra academia']);
});

test('borda: telefone legado do aluno com mascara casa o WhatsApp so em digitos; aluno sem lead nao apaga nada', async () => {
  const m = await db.insertMemberWithLogin(c.acad.id, {
    name: 'Aluno Dois', email: 'ld-dois@teste.com', phone: '', plan: 'Mensal', status: 'Ativo'
  }, null);
  // cadastro antigo guardava o telefone como veio do formulario
  await db.sbFetch('members', { method: 'PATCH', query: 'id=eq.' + m.id, body: { phone: '(67) 98888-7777' } });
  await novoLead(c.acad.id, { nome: 'Lead mascara', whatsapp: '67988887777' });
  const antes = await idsLeads();
  await db.deleteMember(m.id);
  assert.deepEqual(await idsLeads(), antes.filter((n) => n !== 'Lead mascara'));
  const solto = await db.insertMemberWithLogin(c.acad.id, {
    name: 'Aluno Tres', email: 'ld-tres@teste.com', phone: '', plan: 'Mensal', status: 'Ativo'
  }, null);
  const antes2 = await idsLeads();
  await db.deleteMember(solto.id);
  assert.deepEqual(await idsLeads(), antes2);
});

test('erro: aluno inexistente nao apaga lead nenhum e nao quebra', async () => {
  const antes = await idsLeads();
  const r = await db.deleteMember('00000000-0000-4000-8000-000000000000');
  assert.deepEqual(r, { id: '00000000-0000-4000-8000-000000000000' });
  assert.deepEqual(await idsLeads(), antes);
});
