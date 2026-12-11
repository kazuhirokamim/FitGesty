/*
  Onda 2 / item 12: ultimoAcessoDosAtivos busca so as colunas necessarias, so dos alunos ativos
  (aluno_id=in.(...) em lotes) e por isso nao tem mais o ponto cego de quem tem o ultimo acesso
  alem das 50.000 linhas mais recentes da academia inteira. Fetch simulado que respeita os filtros.
*/
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';
delete process.env.FITGESTY_LOCAL_DB;
process.env.APP_TZ = 'America/Sao_Paulo';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { getFinanceiroResumo, ultimoAcessoDosAtivos } = require('../backend/db-financeiro');

let tabelas;
let chamadas;
const dias = (n) => new Date(Date.now() - n * 86400000).toISOString();

beforeEach(() => {
  tabelas = {};
  chamadas = [];
  global.fetch = async (url) => {
    const u = new URL(url);
    const tabela = u.pathname.split('/').pop();
    const p = u.searchParams;
    chamadas.push({ tabela, query: decodeURIComponent(u.search.slice(1)) });
    let rows = tabelas[tabela] || [];
    const emLista = p.get('aluno_id');
    if (tabela === 'acessos' && emLista && emLista.startsWith('in.(')) {
      const set = new Set(emLista.slice(4, -1).split(','));
      rows = rows.filter((r) => set.has(r.aluno_id));
    }
    const gte = p.get('data_hora');
    if (gte && gte.startsWith('gte.')) rows = rows.filter((r) => r.data_hora >= gte.slice(4)); // janela de data (Onda 5)
    const limit = Math.min(Number(p.get('limit') || 1000), 1000);
    const offset = Number(p.get('offset') || 0);
    return { ok: true, status: 200, text: async () => JSON.stringify(rows.slice(offset, offset + limit)) };
  };
});

test('feliz: consulta de acessos pede so aluno_id e data_hora e filtra pelos ativos', async () => {
  tabelas.members = [{ id: 'a1', academy_id: 'ac', name: 'A', status: 'ATIVO', plan: 'Mensal', created_at: dias(300) }];
  tabelas.acessos = [{ id: 1, aluno_id: 'a1', aluno_nome: 'A', tipo: 'ENTRADA', data_hora: dias(1) }];
  await getFinanceiroResumo('ac');
  const q = chamadas.filter((c) => c.tabela === 'acessos');
  assert.ok(q.length >= 1);
  for (const c of q) {
    assert.match(c.query, /select=aluno_id,data_hora(&|$)/);
    assert.match(c.query, /aluno_id=in\.\(a1\)/);
  }
});

test('ponto cego: ultimo acesso alem das 50.000 linhas da academia e achado porque so ativos entram na busca', async () => {
  tabelas.members = [
    { id: 'raro', academy_id: 'ac', name: 'R', status: 'ATIVO', plan: 'Mensal', created_at: dias(100) }
  ];
  // 60.000 acessos de um inativo, todos MAIS RECENTES que o do aluno ativo (que veio ha 8 dias, dentro da janela de 10).
  const ruido = Array.from({ length: 60000 }, (_, i) => ({ id: 99999 - i, aluno_id: 'inativo-x', tipo: 'ENTRADA', data_hora: dias(0.0001 * (i + 1)) }));
  tabelas.acessos = [...ruido, { id: 1, aluno_id: 'raro', tipo: 'ENTRADA', data_hora: dias(8) }];
  const r = await getFinanceiroResumo('ac');
  assert.equal(r.churnSilencioso, 0, 'o acesso de 8 dias atras precisa ser visto (senao cairia no fallback do cadastro de 100 dias e viraria churn)');
});

test('borda: mais de 100 ativos sao buscados em lotes de ate 100 ids e todos recebem o ultimo acesso', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => `al${i}`);
  tabelas.acessos = ids.map((id, i) => ({ id: i + 1, aluno_id: id, tipo: 'ENTRADA', data_hora: dias(i % 7) }));
  const r = await ultimoAcessoDosAtivos('ac', ids);
  assert.equal(r.size, 250);
  const q = chamadas.filter((c) => c.tabela === 'acessos');
  const cobertos = new Set(q.flatMap((c) => /aluno_id=in\.\(([^)]*)\)/.exec(c.query)[1].split(',')));
  assert.equal(cobertos.size, 250);
  assert.ok(q.every((c) => /aluno_id=in\.\(([^)]*)\)/.exec(c.query)[1].split(',').length <= 100));
});

test('erro: falha do banco ao buscar acessos propaga', async () => {
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'banco fora' }) });
  await assert.rejects(() => ultimoAcessoDosAtivos('ac', ['a1']), /banco fora/);
});
