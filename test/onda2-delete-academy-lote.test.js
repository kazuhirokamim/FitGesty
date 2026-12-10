/*
  Onda 2 / item 11: deleteAcademy nao faz um DELETE por usuario (N+1). Em modo Supabase (fetch simulado),
  500 usuarios devem gerar poucas chamadas, com as biometrias apagadas em lotes por user_id=in.(...).
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

delete process.env.FITGESTY_LOCAL_DB;
process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = 'http://supabase.invalido.test';
process.env.SUPABASE_KEY = 'chave-de-teste';

const lgpd = require('../backend/db-lgpd');

const ACADEMIA = '11111111-1111-4111-8111-111111111111';
const calls = [];
let fetchOriginal;

function resposta(body, status = 200) {
  return { ok: status < 400, status, text: async () => JSON.stringify(body) };
}

before(() => {
  fetchOriginal = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const tabela = u.pathname.split('/').pop();
    const method = opts.method || 'GET';
    calls.push({ tabela, method, query: decodeURIComponent(u.search.slice(1)) });
    if (method === 'GET' && tabela === 'users') {
      return resposta(Array.from({ length: 500 }, (_, i) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}` })));
    }
    if (method === 'DELETE' && tabela === 'academies') return resposta([{ id: ACADEMIA }]);
    return resposta([]);
  };
});
after(() => { global.fetch = fetchOriginal; });

test('feliz: 500 usuarios apagam a academia com poucas chamadas e cobrem todas as biometrias', async () => {
  calls.length = 0;
  const r = await lgpd.deleteAcademy(ACADEMIA);
  assert.deepEqual(r, { id: ACADEMIA });
  const deletes = calls.filter((c) => c.method === 'DELETE');
  assert.ok(deletes.length <= 20, `esperado <= 20 DELETEs, vieram ${deletes.length}`);
  const bioPorUsuario = deletes.filter((c) => c.tabela === 'biometrias' && c.query.startsWith('user_id=in.('));
  assert.ok(bioPorUsuario.length >= 1);
  const ids = new Set(bioPorUsuario.flatMap((c) => c.query.slice('user_id=in.('.length, -1).split(',')));
  assert.equal(ids.size, 500, 'todos os 500 usuarios precisam entrar nos lotes de biometria');
  assert.ok(bioPorUsuario.every((c) => c.query.split(',').length <= 100), 'lote acima de 100 ids estoura o tamanho da URL');
});

test('borda: academia sem usuarios nao dispara DELETE de biometria por user_id', async () => {
  calls.length = 0;
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const tabela = u.pathname.split('/').pop();
    const method = opts.method || 'GET';
    calls.push({ tabela, method, query: decodeURIComponent(u.search.slice(1)) });
    if (method === 'DELETE' && tabela === 'academies') return resposta([{ id: ACADEMIA }]);
    return resposta([]);
  };
  try {
    assert.deepEqual(await lgpd.deleteAcademy(ACADEMIA), { id: ACADEMIA });
  } finally { global.fetch = original; }
  assert.equal(calls.filter((c) => c.tabela === 'biometrias' && c.query.startsWith('user_id=')).length, 0);
});

test('erro: falha real do banco em um lote de biometria propaga (nao vira sucesso silencioso)', async () => {
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const tabela = u.pathname.split('/').pop();
    if ((opts.method || 'GET') === 'GET' && tabela === 'users') return resposta([{ id: '00000000-0000-4000-8000-000000000001' }]);
    if (opts.method === 'DELETE' && tabela === 'biometrias' && decodeURIComponent(u.search).includes('user_id=in.(')) {
      return resposta({ message: 'falha de rede simulada', code: 'XX000' }, 500);
    }
    return resposta([]);
  };
  try {
    await assert.rejects(lgpd.deleteAcademy(ACADEMIA), /falha de rede simulada/);
  } finally { global.fetch = original; }
});
