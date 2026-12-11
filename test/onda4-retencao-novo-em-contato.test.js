/*
  Onda 4 / item 4 (LGPD, decisao do maestro): a purga de 12 meses inclui leads parados em "novo" e
  "em_contato" (a LP, a pagina de privacidade e os dois chats prometem exclusao em 12 meses).
  "matriculado" (virou cliente) continua retido. Sem a coluna de atualizacao, "parado" = criado ha mais de 12 meses.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const lgpd = require('../backend/db-lgpd');

const AGORA = new Date('2026-12-10T00:00:00.000Z');
const VELHO = '2024-01-01T00:00:00Z';
const RECENTE = '2026-09-01T00:00:00Z';

test('feliz: leads novo, em_contato, aguardando_retorno e descartado com mais de 12 meses expiram (donos e alunos)', () => {
  const regs = ['novo', 'em_contato', 'aguardando_retorno', 'descartado'].map((s) => ({ id: s, status: s, criado_em: VELHO }));
  for (const tabela of ['leads_demonstracao', 'leads_alunos']) {
    const exp = lgpd.selecionarExpirados(regs, AGORA, 12, lgpd.STATUS_RETENCAO[tabela]).map((r) => r.id).sort();
    assert.deepEqual(exp, ['aguardando_retorno', 'descartado', 'em_contato', 'novo'], tabela);
  }
});

test('borda: matriculado nunca expira; novo/em_contato recentes e exatamente 12 meses ficam', () => {
  const regs = [
    { id: 'matr', status: 'matriculado', criado_em: VELHO },
    { id: 'novo-recente', status: 'novo', criado_em: RECENTE },
    { id: 'contato-recente', status: 'em_contato', criado_em: RECENTE },
    { id: 'novo-exato', status: 'novo', criado_em: '2025-12-10T00:00:00.000Z' }
  ];
  assert.deepEqual(lgpd.selecionarExpirados(regs, AGORA, 12, lgpd.STATUS_RETENCAO.leads_alunos), []);
  assert.equal(lgpd.STATUS_RETENCAO.leads_alunos.includes('matriculado'), false);
});

test('erro: pedidos de privacidade seguem so por concluido e status desconhecido/data invalida nao expira', () => {
  const regs = [
    { id: 'aberto', status: 'aberto', criado_em: VELHO },
    { id: 'estranho', status: 'qualquer', criado_em: VELHO },
    { id: 'sem-data', status: 'novo' },
    { id: 'data-ruim', status: 'novo', criado_em: 'lixo' }
  ];
  assert.deepEqual(lgpd.selecionarExpirados(regs, AGORA, 12, lgpd.STATUS_RETENCAO.leads_demonstracao), []);
  assert.deepEqual(lgpd.STATUS_RETENCAO.pedidos_privacidade, ['concluido']);
});

test('feliz: ADR-014 registra a revisao datada e o comentario do codigo reflete a regra nova', () => {
  const adr = fs.readFileSync(path.join(__dirname, '..', 'docs', 'adr', 'ADR-014-contato-e-retencao-lgpd.md'), 'utf8');
  assert.match(adr, /10\/12\/2026/);
  assert.match(adr, /em_contato/);
  const src = fs.readFileSync(path.join(__dirname, '..', 'backend', 'db-lgpd.js'), 'utf8');
  assert.doesNotMatch(src, /novo, em_contato\s+e matriculado ficam/);
});
