/*
  Onda 3 — trava a superficie exportada de captacao-validation, db-financeiro e http-utils.
  Codigo morto removido (metadata/cleanMeta/utms em captacao-validation, DEFAULT_PLANOS em
  db-financeiro e escapeHtml em http-utils): a lista de exports fica fixa, para que um export
  novo ou removido sem querer quebre o teste de forma explicita.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');

const exportados = (modulo) => Object.keys(require(`../backend/${modulo}`)).sort();

test('captacao-validation exporta exatamente a superficie esperada', () => {
  assert.deepEqual(exportados('captacao-validation'), [
    'LEAD_STATUSES',
    'LIMITES',
    'MODALIDADES',
    'PERIODOS_CONTATO',
    'UFS_VALIDAS',
    'normalizeOptionalPhone',
    'validateCityState',
    'validateStudentLeadPayload'
  ]);
});

test('db-financeiro exporta exatamente a superficie esperada', () => {
  assert.deepEqual(exportados('db-financeiro'), [
    'calcularVencimentoAluno',
    'excluirDespesa',
    'getFinanceiroResumo',
    'getPerfilAluno',
    'inserirDespesa',
    'listarDespesas',
    'normalizarPlanos',
    'salvarFinanceiroConfig',
    'ultimoAcessoDosAtivos',
    'updatePerfilAluno'
  ]);
});

test('http-utils exporta exatamente a superficie esperada', () => {
  assert.deepEqual(exportados('http-utils'), [
    'HttpError',
    'MSG_OPERACAO_FALHOU',
    'STATUS',
    'checkAcademyActive',
    'clearAcademyStatusCache',
    'getBearerToken',
    'getBrowserSession',
    'getRedirectForRole',
    'getSession',
    'invalidateSessionCache',
    'parseBody',
    'safeEqual',
    'send',
    'sendOperationError'
  ]);
});

test('http-utils nao exporta mais escapeHtml (codigo morto removido)', () => {
  assert.equal(exportados('http-utils').includes('escapeHtml'), false);
});
