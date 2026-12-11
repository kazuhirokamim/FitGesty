/*
  Onda 5 / item 10: dado de saude (acessibilidade) legado, sem prova de consentimento, NAO e exibido nem usado
  (lista do gestor, portal do aluno, contagem do painel). Com consentimento registrado, segue normal.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/boot');

const ctx = boot();
const { call, db } = ctx;
let c; let legado; let consentido;
before(async () => {
  c = await ctx.cenario('ac5'); // c.aluno: acessibilidade 'Cadeirante' COM consentimento
  consentido = c.aluno;
  legado = await db.insertMemberWithLogin(c.acad.id, { name: 'Aluno Legado', email: 'legado-ac5@teste.com', phone: '67999990009', plan: 'Mensal', status: 'Ativo', password: 'senha-legado-1' }, null);
  await db.sbFetch('members', { method: 'PATCH', query: 'id=eq.' + legado.id, body: { accessibility_needs: 'Autismo (legado)', accessibility_consent_at: null, accessibility_consent_by: null } });
});
after(() => ctx.cleanup());

test('feliz: com consentimento registrado o gestor ve a acessibilidade', async () => {
  const lista = (await call('GET', '/api/members', { token: c.tokenGestor })).body;
  assert.equal(lista.find((m) => m.id === consentido.id).accessibilityNeeds, 'Cadeirante');
});

test('erro: dado legado sem consentimento nao aparece na lista do gestor nem no portal do aluno', async () => {
  const lista = (await call('GET', '/api/members', { token: c.tokenGestor })).body;
  assert.equal(lista.find((m) => m.id === legado.id).accessibilityNeeds, 'Nenhuma informada');
  ctx.resetRateLimits();
  const tk = (await ctx.login('legado-ac5@teste.com', 'senha-legado-1')).body.token;
  const perfil = await call('GET', '/api/aluno/perfil', { token: tk });
  assert.equal(perfil.status, 200);
  assert.equal(perfil.body.accessibilityNeeds, 'Nenhuma informada');
});

test('borda: a contagem do painel ignora o legado sem consentimento (so o consentido conta)', async () => {
  const dash = await db.buildDashboard(c.acad.id);
  assert.equal(dash.accessibilityNotes, 1);
});

test('borda: gestor registra o consentimento e o dado volta a ser usado', async () => {
  const put = await call('PUT', '/api/members/' + legado.id, { token: c.tokenGestor, body: { accessibilityNeeds: 'Autismo', accessibilityConsent: true } });
  assert.equal(put.status, 200);
  const lista = (await call('GET', '/api/members', { token: c.tokenGestor })).body;
  assert.equal(lista.find((m) => m.id === legado.id).accessibilityNeeds, 'Autismo');
});

test('texto: o aviso de privacidade descreve o tratamento do dado anterior ao registro do consentimento', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'privacidade.html'), 'utf8');
  assert.match(html, /cadastrad[ao] antes[^<]*consentimento[^<]*(n[ãa]o (?:[ée] )?(?:exib|usad)|n[ãa]o usamos|n[ãa]o aparece)/i);
});
