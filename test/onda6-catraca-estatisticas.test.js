/*
  Onda 6 / item 1: estatisticas da catraca com custo limitado.
  - so as colunas usadas (select=aluno_id,aluno_nome,data_hora) e so a janela exibida (30 dias);
  - cache em memoria por academia (TTL 60 s) com coalescencia de chamadas simultaneas;
  - teto de paginas sinalizado com truncado: true (nada de corte silencioso);
  - memoria do cache limitada. Fetch simulado; nada de Supabase real.
*/
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';
delete process.env.FITGESTY_LOCAL_DB;
process.env.APP_TZ = 'America/Sao_Paulo';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const presenca = require('../backend/db-presenca');

const { getEstatisticasCatraca } = presenca;
const DIA = 24 * 60 * 60 * 1000;
const realNow = Date.now;
let tabelas; let chamadas; let agora;

beforeEach(() => {
  presenca.limparCacheEstatisticas();
  agora = realNow();
  Date.now = () => agora;
  tabelas = { members: [{ id: 'a1', academy_id: 'ac', name: 'Ana', status: 'ATIVO' }] };
  chamadas = [];
  global.fetch = async (url) => {
    const u = new URL(url); const p = u.searchParams;
    const tabela = u.pathname.split('/').pop();
    chamadas.push({ tabela, query: decodeURIComponent(u.search.slice(1)) });
    let rows = tabelas[tabela] || [];
    const academia = p.get('academy_id');
    if (academia && academia.startsWith('eq.')) rows = rows.filter((r) => !r.academy_id || r.academy_id === academia.slice(3));
    const tipo = p.get('tipo');
    if (tipo && tipo.startsWith('eq.')) rows = rows.filter((r) => r.tipo === tipo.slice(3));
    const desde = p.get('data_hora');
    if (desde && desde.startsWith('gte.')) rows = rows.filter((r) => r.data_hora >= desde.slice(4));
    const limit = Math.min(Number(p.get('limit') || 1000), 1000);
    const offset = Number(p.get('offset') || 0);
    return { ok: true, status: 200, text: async () => JSON.stringify(rows.slice(offset, offset + limit)) };
  };
});
afterEach(() => { Date.now = realNow; });

const acessos = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({
  id: i + 1, aluno_id: 'a1', aluno_nome: 'Ana', tipo: 'ENTRADA',
  data_hora: new Date(agora - (i + 1) * 60000).toISOString(), ...extra
}));
const doAcesso = () => chamadas.filter((c) => c.tabela === 'acessos');

test('feliz: pede so as 3 colunas usadas e so a janela de 30 dias', async () => {
  tabelas.acessos = [...acessos(5), { id: 99, aluno_id: 'a1', aluno_nome: 'Ana', tipo: 'ENTRADA', data_hora: new Date(agora - 40 * DIA).toISOString() }];
  const r = await getEstatisticasCatraca('ac');
  assert.equal(doAcesso().length, 1);
  const q = doAcesso()[0].query;
  assert.match(q, /select=aluno_id,aluno_nome,data_hora(&|$)/);
  const m = /data_hora=gte\.([^&]+)/.exec(q);
  assert.ok(m, 'filtra por data');
  const corte = new Date(m[1]).getTime();
  assert.ok(Math.abs((agora - 30 * DIA) - corte) < 2000, 'janela de 30 dias');
  assert.equal(r.totalAcessos, 5, 'entrada de 40 dias atras fica fora');
  assert.equal(r.truncado, false);
  assert.equal(r.janelaDias, 30);
});

test('cache: 10 chamadas dentro do TTL fazem 1 consulta de acessos e 1 de membros; depois do TTL, refaz', async () => {
  tabelas.acessos = acessos(3);
  for (let i = 0; i < 10; i++) await getEstatisticasCatraca('ac');
  assert.equal(doAcesso().length, 1);
  assert.equal(chamadas.filter((c) => c.tabela === 'members').length, 1);
  agora += 59_000;
  await getEstatisticasCatraca('ac');
  assert.equal(doAcesso().length, 1, 'ainda dentro do TTL (59 s)');
  agora += 2_000;
  await getEstatisticasCatraca('ac');
  assert.equal(doAcesso().length, 2, 'passou de 60 s: nova consulta');
});

test('concorrencia: 15 chamadas simultaneas compartilham UMA busca (sem tempestade de consultas)', async () => {
  tabelas.acessos = acessos(2500); // 3 paginas
  const rs = await Promise.all(Array.from({ length: 15 }, () => getEstatisticasCatraca('ac')));
  assert.equal(doAcesso().length, 3);
  assert.ok(rs.every((r) => r.totalAcessos === 2500));
});

test('isolamento: cache e por academia (outra academia nao recebe o resultado da primeira)', async () => {
  tabelas.members = [{ id: 'a1', academy_id: 'ac', name: 'Ana' }, { id: 'b1', academy_id: 'outra', name: 'Bia' }];
  tabelas.acessos = [{ ...acessos(1)[0], academy_id: 'ac' }, { ...acessos(1)[0], id: 2, aluno_id: 'b1', aluno_nome: 'Bia', academy_id: 'outra' }, { ...acessos(1)[0], id: 3, aluno_id: 'b1', aluno_nome: 'Bia', academy_id: 'outra' }];
  const a = await getEstatisticasCatraca('ac');
  const b = await getEstatisticasCatraca('outra');
  assert.equal(a.totalAcessos, 1);
  assert.equal(b.totalAcessos, 2);
});

test('erro: falha do banco nao fica em cache (a proxima chamada tenta de novo) e propaga a todos', async () => {
  const ok = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'banco fora' }) });
  await assert.rejects(() => getEstatisticasCatraca('ac'), /banco fora/);
  global.fetch = ok;
  tabelas.acessos = acessos(2);
  const r = await getEstatisticasCatraca('ac');
  assert.equal(r.totalAcessos, 2);
});

test('memoria: o cache tem tamanho maximo (nao cresce com o numero de academias)', async () => {
  tabelas.acessos = [];
  for (let i = 0; i < 350; i++) await getEstatisticasCatraca(`academia-${i}`);
  assert.ok(presenca.tamanhoCacheEstatisticas() <= 200, `entradas no cache: ${presenca.tamanhoCacheEstatisticas()}`);
  // a mais recente continua em cache
  const antes = chamadas.length;
  await getEstatisticasCatraca('academia-349');
  assert.equal(chamadas.length, antes);
});

test('teto de paginas: historico enorme volta com truncado: true; abaixo do teto, false', async () => {
  tabelas.acessos = acessos(21000);
  const r = await getEstatisticasCatraca('ac');
  assert.equal(doAcesso().length, 20);
  assert.equal(r.totalAcessos, 20000);
  assert.equal(r.truncado, true);
  presenca.limparCacheEstatisticas();
  tabelas.acessos = acessos(20000); // exatamente o teto: ultima pagina cheia = pode haver mais
  assert.equal((await getEstatisticasCatraca('ac')).truncado, true);
  presenca.limparCacheEstatisticas();
  tabelas.acessos = acessos(1999);
  assert.equal((await getEstatisticasCatraca('ac')).truncado, false);
});
