/*
  Onda 4: escrita de alunos (db-membros-escrita.js) e as correcoes de cadastro/edicao de alunos.
  Item 0: a extracao de db.js nao muda a superficie publica (db reexporta as mesmas funcoes).
*/
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

const ctx = boot();
after(() => ctx.cleanup());

test('feliz: db reexporta exatamente as funcoes do modulo de escrita de alunos', () => {
  const escrita = require('../backend/db-membros-escrita');
  assert.equal(ctx.db.insertMemberWithLogin, escrita.insertMemberWithLogin);
  assert.equal(ctx.db.updateMember, escrita.updateMember);
});

test('borda: o modulo de escrita exporta so as duas funcoes publicas', () => {
  const escrita = require('../backend/db-membros-escrita');
  assert.deepEqual(Object.keys(escrita).sort(), ['insertMemberWithLogin', 'updateMember']);
});

test('erro: db.js respeita o teto de 700 linhas por arquivo', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const f of ['db.js', 'db-membros-escrita.js']) {
    const linhas = fs.readFileSync(path.join(__dirname, '..', 'backend', f), 'utf8').split('\n').length;
    assert.ok(linhas <= 700, `${f} tem ${linhas} linhas`);
  }
});
