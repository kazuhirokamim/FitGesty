// @tear-proof fitgesty-v2-hardening
/*
  Onda 6 / item 2: nada de corte silencioso.
  - getStatusPresenca (painel, a cada 30 s) lia so 1000 linhas: com movimento grande contava entradas/saidas de
    menos e podia perder quem esta presente. Agora le a janela de 36 h paginada e sinaliza truncado.
  - Busca publica de academias Pro: a cidade e filtrada na consulta (antes: 500 academias por nome, filtro em JS).
  Fetch simulado; nada de Supabase real.
*/
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';
delete process.env.FITGESTY_LOCAL_DB;
process.env.APP_TZ = 'America/Sao_Paulo';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { getStatusPresenca, limparCacheStatus } = require('../backend/db-presenca');
const { searchActiveProAcademiesByCity } = require('../backend/db-leads');

const HORA = 60 * 60 * 1000;
const realNow = Date.now;
let tabelas; let chamadas; let agora;

// Imita o PostgREST: eq, ilike (* e _ como curingas), gte, order, limit/offset, tetos de 1000 linhas.
const casa = (padrao, valor) => new RegExp(`^${padrao.replace(/[.+?^${}()|[\]\\%]/g, '\\$&').replace(/\*/g, '.*').replace(/_/g, '.')}$`, 'i').test(String(valor));
beforeEach(() => {
  limparCacheStatus(); // o status tem cache de 15 s por academia: cada teste parte do zero
  agora = realNow();
  Date.now = () => agora;
  tabelas = {};
  chamadas = [];
  global.fetch = async (url) => {
    const u = new URL(url); const p = u.searchParams;
    const tabela = u.pathname.split('/').pop();
    chamadas.push({ tabela, query: decodeURIComponent(u.search.slice(1)), params: p });
    let rows = [...(tabelas[tabela] || [])];
    for (const [k, v] of p.entries()) {
      if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
      if (v.startsWith('eq.')) rows = rows.filter((r) => String(r[k]) === v.slice(3));
      else if (v.startsWith('ilike.')) rows = rows.filter((r) => r[k] != null && casa(v.slice(6), r[k]));
      else if (v.startsWith('gte.')) rows = rows.filter((r) => r[k] >= v.slice(4));
    }
    const ord = p.get('order');
    if (ord) {
      const [col, dir] = ord.split(',')[0].split('.');
      rows.sort((a, b) => (String(a[col]) < String(b[col]) ? -1 : 1) * (dir === 'desc' ? -1 : 1));
    }
    const limit = Math.min(Number(p.get('limit') || 1000), 1000);
    const offset = Number(p.get('offset') || 0);
    return { ok: true, status: 200, text: async () => JSON.stringify(rows.slice(offset, offset + limit)) };
  };
});
afterEach(() => { Date.now = realNow; });

// ── getStatusPresenca ─────────────────────────────────────────────────────
const acesso = (i, tipo, minAtras, alunoId = `al${i}`) => ({
  id: i, academy_id: 'ac', aluno_id: alunoId, aluno_nome: `Aluno ${alunoId}`, tipo, metodo: 'app',
  data_hora: new Date(agora - minAtras * 60000).toISOString()
});
const doAcesso = () => chamadas.filter((c) => c.tabela === 'acessos');

test('status feliz: 2500 entradas no mesmo dia sao todas contadas (antes parava em 1000) e o historico traz as 25 mais recentes', async () => {
  // todas nos ultimos 26 min; o esperado de entradasHoje e calculado pelo dia local de cada linha
  tabelas.acessos = Array.from({ length: 2500 }, (_, i) => acesso(i + 1, 'ENTRADA', 1 + i * 0.01));
  const r = await getStatusPresenca('ac');
  assert.equal(doAcesso().length, 3, '3 paginas de 1000');
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });
  const hoje = fmt.format(new Date());
  assert.equal(r.entradasHoje, tabelas.acessos.filter((a) => fmt.format(new Date(a.data_hora)) === hoje).length);
  assert.ok(r.entradasHoje > 1000, `contou ${r.entradasHoje} (> 1000, o corte antigo)`);
  assert.equal(r.historico.length, 25);
  assert.equal(r.historico[0].id, 1, 'mais recente primeiro');
  assert.equal(r.truncado, false);
  assert.equal(r.totalPresentes, 2500, 'cada aluno com entrada recente esta presente');
});

test('status: pede so a janela de 36 h (data_hora=gte), nao o historico inteiro', async () => {
  tabelas.acessos = [acesso(1, 'ENTRADA', 30), acesso(2, 'ENTRADA', 60 * 40)];
  const r = await getStatusPresenca('ac');
  const m = /data_hora=gte\.([^&]+)/.exec(doAcesso()[0].query);
  assert.ok(m);
  assert.ok(Math.abs((agora - 36 * HORA) - new Date(m[1]).getTime()) < 2000);
  assert.equal(r.totalPresentes, 1);
});

test('status borda: dia quieto (menos de 25 linhas na janela) completa o historico com a consulta das 25 ultimas', async () => {
  tabelas.acessos = [acesso(1, 'ENTRADA', 10), ...Array.from({ length: 30 }, (_, i) => acesso(100 + i, 'ENTRADA', 60 * 60 + i))]; // 30 de ~2,5 dias atras
  const r = await getStatusPresenca('ac');
  assert.equal(r.historico.length, 25);
  assert.equal(r.historico[0].id, 1);
  assert.equal(doAcesso().length, 2);
  assert.ok(/limit=25/.test(doAcesso()[1].query));
});

test('status: presente com entrada depois de 1000 linhas mais novas continua sendo contado', async () => {
  const ruido = Array.from({ length: 1200 }, (_, i) => acesso(10 + i, 'SAIDA', 1 + i * 0.05, `x${i}`));
  tabelas.acessos = [...ruido, acesso(5000, 'ENTRADA', 100, 'procurado')];
  const r = await getStatusPresenca('ac');
  assert.ok(r.presentesAgora.some((p) => p.aluno_id === 'procurado'));
});

test('status erro/teto: historico gigante volta com truncado: true; falha do banco propaga; sem academia nao consulta', async () => {
  tabelas.acessos = Array.from({ length: 10500 }, (_, i) => acesso(i + 1, 'ENTRADA', 1 + i * 0.001, 'u'));
  const r = await getStatusPresenca('ac');
  assert.equal(doAcesso().length, 10);
  assert.equal(r.truncado, true);

  limparCacheStatus(); // a 1a chamada ficou em cache: a falha so aparece numa busca nova
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'banco fora' }) });
  await assert.rejects(() => getStatusPresenca('ac'), /banco fora/);

  chamadas = [];
  const vazio = await getStatusPresenca('  ');
  assert.equal(vazio.totalPresentes, 0);
  assert.equal(vazio.truncado, false);
  assert.equal(chamadas.length, 0);
});

// ── busca publica de academias por cidade ─────────────────────────────────
const academia = (i, cidade, extra = {}) => ({ id: `id${i}`, name: `Academia ${String(i).padStart(4, '0')}`, cidade, uf: 'MS', plan: 'Pro', status: 'Ativa', ...extra });

test('busca cidade feliz: filtra na consulta (ilike) e acha a academia mesmo com 800 outras antes dela', async () => {
  tabelas.academies = [
    ...Array.from({ length: 800 }, (_, i) => academia(i, 'Dourados')),
    academia(900, 'Campo Grande'), academia(901, 'Free', { plan: 'Starter' }), academia(902, 'Campo Grande', { status: 'Suspensa' })
  ];
  const r = await searchActiveProAcademiesByCity('Campo Grande');
  assert.deepEqual(r.map((a) => a.id), ['id900']);
  const q = chamadas[0].params;
  assert.ok(q.get('cidade') && q.get('cidade').startsWith('ilike.'), 'cidade vai na consulta');
  assert.equal(q.get('plan'), 'eq.Pro');
  assert.equal(q.get('status'), 'eq.Ativa');
  assert.equal(chamadas.length, 1);
});

test('busca cidade borda: sem acento casa com acento e vice-versa; caixa nao importa; limite de 20 resultados', async () => {
  tabelas.academies = [academia(1, 'São Paulo'), academia(2, 'SAO PAULO'), academia(3, 'Santo André'), academia(4, 'Maceió'), academia(5, null)];
  assert.deepEqual((await searchActiveProAcademiesByCity('sao paulo')).map((a) => a.id).sort(), ['id1', 'id2']);
  assert.deepEqual((await searchActiveProAcademiasPorCidadeAcento()).map((a) => a.id), ['id3']);
  assert.deepEqual((await searchActiveProAcademiesByCity('MACEIO')).map((a) => a.id), ['id4']);
  tabelas.academies = Array.from({ length: 50 }, (_, i) => academia(i, 'Campinas'));
  assert.equal((await searchActiveProAcademiesByCity('campin')).length, 20);
  assert.deepEqual(await searchActiveProAcademiesByCity('a'), [], 'menos de 2 letras nao consulta');
});
async function searchActiveProAcademiasPorCidadeAcento() { return searchActiveProAcademiesByCity('André'); }

test('busca cidade erro: curingas e separadores digitados nao viram filtro nem injetam parametros', async () => {
  tabelas.academies = [academia(1, 'Campo Grande'), academia(2, 'Dourados')];
  for (const entrada of ['%%', '__', 'x&plan=eq.Starter', 'a,b)(', 'Campo*']) {
    chamadas = [];
    await searchActiveProAcademiesByCity(entrada);
    const p = chamadas[0].params;
    assert.equal(p.get('plan'), 'eq.Pro', `plan intacto para ${JSON.stringify(entrada)}`);
    assert.equal(p.getAll('cidade').length, 1);
    assert.ok(!/[%,()&]/.test(p.get('cidade').slice(6)), `padrao sem caracteres de controle: ${p.get('cidade')}`);
  }
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'banco fora' }) });
  await assert.rejects(() => searchActiveProAcademiesByCity('Campo Grande'), /banco fora/);
});
