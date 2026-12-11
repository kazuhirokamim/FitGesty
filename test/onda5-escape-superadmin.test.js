/*
  Onda 5 / item 8: o fallback de escapeHtml de superadmin-empresas.js (usado quando o contexto nao fornece o
  escape) agora escapa de verdade. Carrega o arquivo num vm com document falso e renderiza nome malicioso.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fonte = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'superadmin-empresas.js'), 'utf8');

function carregar() {
  const tb = { innerHTML: '' };
  const els = { tableSaAcademies: tb };
  const document = { getElementById: (id) => els[id] || null };
  const window = {};
  vm.runInNewContext(fonte, { window, document, console });
  return { api: window.FGSuperAdminEmpresas, tb };
}
const MAL = `"><img src=x onerror=alert(1)>'&`;
const academia = (extra = {}) => ({ id: 'a1', name: MAL, plan: 'Pro', status: 'Ativa', cidade: MAL, ownerEmail: 'x@y.com', ...extra });

test('erro: sem escapeHtml no contexto, nome e cidade maliciosos saem escapados', () => {
  const { api, tb } = carregar();
  api.render([academia()], {});
  assert.ok(!tb.innerHTML.includes('<img'), 'tag injetada passou');
  assert.ok(!/onerror=alert\(1\)>/.test(tb.innerHTML.replace(/&quot;/g, '')) || !tb.innerHTML.includes('"><img'));
  assert.ok(tb.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(tb.innerHTML.includes('&quot;') && tb.innerHTML.includes('&#39;') && tb.innerHTML.includes('&amp;'));
});

test('feliz: com escapeHtml do contexto continua usando o do contexto', () => {
  const { api, tb } = carregar();
  api.render([academia({ name: 'Academia Central' })], { escapeHtml: (v) => `[[${v}]]` });
  assert.ok(tb.innerHTML.includes('[[Academia Central]]'));
});

test('borda: valores nulos/zero viram texto vazio ou "0" sem quebrar', () => {
  const { api, tb } = carregar();
  api.render([academia({ name: null, cidade: undefined, id: 0 })], {});
  assert.ok(tb.innerHTML.includes('data-dados-id="0"'));
});
