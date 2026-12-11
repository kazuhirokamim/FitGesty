/*
  Onda 5 / item 3: ultimoAcessoDosAtivos usa janela de data (so interessa "acesso nos ultimos 10 dias", a regra do
  churn silencioso) e pede paginas de forma adaptativa (1, 2, 3, 4, 5...), sem disparar 5 paginas em paralelo
  quando a primeira ja resolve. Conta as chamadas para travar a regressao de volume de requisicoes.
*/
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';
delete process.env.FITGESTY_LOCAL_DB;
process.env.APP_TZ = 'America/Sao_Paulo';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { getFinanceiroResumo, ultimoAcessoDosAtivos } = require('../backend/db-financeiro');

const DIA = 86400000;
const dias = (n) => new Date(Date.now() - n * DIA).toISOString();
let tabelas; let chamadas;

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
    if (gte && gte.startsWith('gte.')) rows = rows.filter((r) => r.data_hora >= gte.slice(4));
    const limit = Math.min(Number(p.get('limit') || 1000), 1000);
    const offset = Number(p.get('offset') || 0);
    return { ok: true, status: 200, text: async () => JSON.stringify(rows.slice(offset, offset + limit)) };
  };
});

const membro = (id, criadoHa) => ({ id, academy_id: 'ac', name: id, status: 'ATIVO', plan: 'Mensal', created_at: dias(criadoHa) });

test('feliz: a consulta de acessos leva a janela de data e a regra do churn segue igual', async () => {
  tabelas.members = [membro('recente', 100), membro('sumido', 100), membro('nunca-veio-antigo', 100), membro('nunca-veio-novo', 2)];
  tabelas.acessos = [
    { id: 1, aluno_id: 'recente', tipo: 'ENTRADA', data_hora: dias(3) },
    { id: 2, aluno_id: 'sumido', tipo: 'ENTRADA', data_hora: dias(15) },
    { id: 3, aluno_id: 'recente', tipo: 'ENTRADA', data_hora: dias(40) }
  ];
  const r = await getFinanceiroResumo('ac');
  assert.equal(r.churnSilencioso, 2, 'sumido (15d) e nunca-veio-antigo (cadastro de 100d) sao churn; recente e nunca-veio-novo nao');
  const q = chamadas.filter((c) => c.tabela === 'acessos');
  assert.ok(q.length >= 1);
  for (const c of q) {
    const m = /data_hora=gte\.([^&]+)/.exec(c.query);
    assert.ok(m, 'sem janela de data: ' + c.query);
    const corte = new Date(m[1]).getTime();
    assert.ok(Math.abs((Date.now() - 10 * DIA) - corte) < 60 * 1000, 'janela de 10 dias');
  }
});

test('borda: primeira pagina resolve -> UMA requisicao por lote (nao 5 em paralelo)', async () => {
  const ids = Array.from({ length: 100 }, (_, i) => `a${i}`);
  tabelas.acessos = ids.map((id, i) => ({ id: i + 1, aluno_id: id, tipo: 'ENTRADA', data_hora: dias(1) }));
  const r = await ultimoAcessoDosAtivos('ac', ids);
  assert.equal(r.size, 100);
  assert.equal(chamadas.filter((c) => c.tabela === 'acessos').length, 1);
});

test('borda: paginas adaptativas 1,2,3,4,5 e teto de 50 paginas por lote', async () => {
  const cheio = Array.from({ length: 60000 }, (_, i) => ({ id: 1e6 - i, aluno_id: 'a0', tipo: 'ENTRADA', data_hora: dias(0.0001 * (i + 1)) }));
  tabelas.acessos = cheio;
  const r = await ultimoAcessoDosAtivos('ac', ['a0', 'fantasma']);
  assert.ok(r.has('a0'));
  const q = chamadas.filter((c) => c.tabela === 'acessos');
  assert.ok(q.length <= 50, 'teto de 50 paginas: ' + q.length);
  const offsets = q.map((c) => Number(/offset=(\d+)/.exec(c.query)[1]) / 1000);
  assert.deepEqual(offsets.slice(0, 6), [0, 1, 2, 3, 4, 5]);
});

test('erro/volume: 3000 ativos com acessos diarios -> poucas requisicoes (antes: 450)', async () => {
  const ids = Array.from({ length: 3000 }, (_, i) => `m${i}`);
  tabelas.members = ids.map((id) => membro(id, 200));
  const acessos = [];
  let n = 1;
  for (let d = 0; d < 40; d++) for (const id of ids) acessos.push({ id: n++, aluno_id: id, tipo: 'ENTRADA', data_hora: dias(d + 0.01) });
  tabelas.acessos = acessos.reverse(); // mais recente primeiro
  const r = await getFinanceiroResumo('ac');
  assert.equal(r.churnSilencioso, 0, 'todos vieram hoje');
  const q = chamadas.filter((c) => c.tabela === 'acessos');
  assert.ok(q.length <= 60, 'requisicoes de acesso: ' + q.length);
});

test('erro: falha do banco segue propagando com janela', async () => {
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'banco fora' }) });
  await assert.rejects(() => ultimoAcessoDosAtivos('ac', ['a1']), /banco fora/);
});
