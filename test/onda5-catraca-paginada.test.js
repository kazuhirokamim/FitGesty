/*
  Onda 5 / item 13: getEstatisticasCatraca nao trunca mais em 1500 linhas: pagina (so ENTRADAs, 1 requisicao por
  1000 linhas) com teto de paginas para nao virar varredura sem fim. Fetch simulado; nada de Supabase real.
*/
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';
delete process.env.FITGESTY_LOCAL_DB;
process.env.APP_TZ = 'America/Sao_Paulo';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { getEstatisticasCatraca, limparCacheEstatisticas } = require('../backend/db-presenca');

let tabelas; let chamadas;
beforeEach(() => {
  limparCacheEstatisticas(); // cada teste parte de cache vazio (o resultado agora fica 60 s em memoria)
  tabelas = { members: [{ id: 'a1', academy_id: 'ac', name: 'Ana', status: 'ATIVO' }] };
  chamadas = [];
  global.fetch = async (url) => {
    const u = new URL(url); const p = u.searchParams;
    const tabela = u.pathname.split('/').pop();
    chamadas.push({ tabela, query: decodeURIComponent(u.search.slice(1)) });
    let rows = tabelas[tabela] || [];
    const tipo = p.get('tipo');
    if (tipo && tipo.startsWith('eq.')) rows = rows.filter((r) => r.tipo === tipo.slice(3));
    const limit = Math.min(Number(p.get('limit') || 1000), 1000);
    const offset = Number(p.get('offset') || 0);
    return { ok: true, status: 200, text: async () => JSON.stringify(rows.slice(offset, offset + limit)) };
  };
});

const acessos = (n, tipo = 'ENTRADA') => Array.from({ length: n }, (_, i) => ({ id: i + 1, aluno_id: 'a1', aluno_nome: 'Ana', tipo, data_hora: new Date(Date.UTC(2026, 2, 9, 12) - i * 60000).toISOString() }));
const doAcesso = () => chamadas.filter((c) => c.tabela === 'acessos');

test('feliz: 3200 entradas sao todas contadas (antes truncava em 1500) em 4 requisicoes', async () => {
  tabelas.acessos = acessos(3200);
  const r = await getEstatisticasCatraca('ac');
  assert.equal(r.totalAcessos, 3200);
  assert.equal(r.rankingAlunos[0].totalAcessos, 3200);
  assert.equal(doAcesso().length, 4);
  assert.ok(doAcesso().every((c) => /tipo=eq\.ENTRADA/.test(c.query) && /limit=1000/.test(c.query)));
});

test('borda: poucas entradas = 1 requisicao; SAIDA nao entra na conta nem na paginacao', async () => {
  tabelas.acessos = [...acessos(10), ...acessos(5000, 'SAIDA').map((a, i) => ({ ...a, id: 9000 + i }))];
  const r = await getEstatisticasCatraca('ac');
  assert.equal(r.totalAcessos, 10);
  assert.equal(doAcesso().length, 1);
});

test('erro/volume: historico gigante respeita o teto de paginas (20) e nao varre tudo', async () => {
  tabelas.acessos = acessos(30000);
  const r = await getEstatisticasCatraca('ac');
  assert.equal(doAcesso().length, 20);
  assert.equal(r.totalAcessos, 20000);
});

test('erro: falha do banco ao paginar propaga', async () => {
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'banco fora' }) });
  await assert.rejects(() => getEstatisticasCatraca('ac'), /banco fora/);
});
