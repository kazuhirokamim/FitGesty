/*
  Onda 4 / item 5: o minimo de senha do front acompanha o do servidor (SENHA_MIN = 8) em admin.html,
  superadmin.html e admin-aluno-editar.js. Nenhum campo de senha anuncia 4 ou 6.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { SENHA_MIN } = require('../backend/db-core');

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', f), 'utf8');
const campo = (html, id) => html.match(new RegExp('<input[^>]*id="' + id + '"[^>]*>'))[0];

test('feliz: o servidor exige 8 e os campos de cadastro (aluno e dono) pedem 8', () => {
  assert.equal(SENHA_MIN, 8);
  const aluno = campo(ler('admin.html'), 'memPassword');
  assert.match(aluno, new RegExp('minlength="' + SENHA_MIN + '"'));
  assert.match(aluno, new RegExp('Mín\\. ' + SENHA_MIN + ' caracteres'));
  const dono = campo(ler('superadmin.html'), 'ownerPassword');
  assert.match(dono, new RegExp('minlength="' + SENHA_MIN + '"'));
  assert.match(dono, new RegExp('Mínimo ' + SENHA_MIN + ' caracteres'));
});

test('erro: a edicao de aluno valida e anuncia 8 caracteres (nao 6)', () => {
  const src = ler('admin-aluno-editar.js');
  assert.match(src, new RegExp('password\\.length < ' + SENHA_MIN));
  assert.match(src, new RegExp('no mínimo ' + SENHA_MIN + ' caracteres'));
  assert.match(src, new RegExp('Mínimo de ' + SENHA_MIN + ' caracteres'));
  assert.doesNotMatch(src, /password\.length < 6|mínimo 6 caracteres|Mínimo de 6/);
});

test('borda: nenhum campo de senha do painel anuncia minimo menor que o do servidor', () => {
  for (const f of ['admin.html', 'superadmin.html']) {
    const html = ler(f);
    for (const id of ['memPassword', 'ownerPassword']) {
      if (!html.includes('id="' + id + '"')) continue;
      const m = campo(html, id).match(/minlength="(\d+)"/);
      assert.ok(m && Number(m[1]) >= SENHA_MIN, f + ' ' + id);
    }
  }
});
