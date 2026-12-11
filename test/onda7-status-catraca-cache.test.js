/*
  Onda 7 / item 3: getStatusPresenca (poll de 30 s do painel) com custo limitado.
  - so as colunas usadas (select=...) na janela de 36 h e na consulta das 25 ultimas;
  - cache curto (15 s, menor que o poll de 30 s) por academia, com coalescencia de chamadas simultaneas
    (N paineis abertos = 1 busca) e limite de academias em memoria;
  - falha nao fica em cache; invalidacao explicita (exclusao) e por escrita de presenca.
  Fetch simulado contando consultas; nada de Supabase real.
*/
process.env.SUPABASE_URL = 'http://supabase.simulado';
process.env.SUPABASE_KEY = 'chave-de-teste';
delete process.env.FITGESTY_LOCAL_DB;
process.env.APP_TZ = 'America/Sao_Paulo';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const presenca = require('../backend/db-presenca');

const { getStatusPresenca } = presenca;
const realNow = Date.now;
let tabelas; let chamadas; let agora; let latencia;

beforeEach(() => {
  presenca.limparCacheStatus();
  agora = realNow();
  latencia = 0;
  Date.now = () => agora;
  tabelas = {};
  chamadas = [];
  global.fetch = async (url) => {
    const u = new URL(url); const p = u.searchParams;
    const tabela = u.pathname.split('/').pop();
    chamadas.push({ tabela, query: decodeURIComponent(u.search.slice(1)), params: p });
    if (latencia) await new Promise((r) => setTimeout(r, latencia));
    let rows = [...(tabelas[tabela] || [])];
    for (const [k, v] of p.entries()) {
      if (['select', 'order', 'limit', 'offset'].includes(k)) continue;
      if (v.startsWith('eq.')) rows = rows.filter((r) => String(r[k]) === v.slice(3));
      else if (v.startsWith('gte.')) rows = rows.filter((r) => r[k] >= v.slice(4));
    }
    rows.sort((a, b) => (a.data_hora < b.data_hora ? 1 : -1));
    const sel = p.get('select');
    const limit = Math.min(Number(p.get('limit') || 1000), 1000);
    const offset = Number(p.get('offset') || 0);
    let out = rows.slice(offset, offset + limit);
    if (sel) out = out.map((r) => Object.fromEntries(sel.split(',').map((c) => [c, r[c]])));
    return { ok: true, status: 200, text: async () => JSON.stringify(out) };
  };
});
afterEach(() => { Date.now = realNow; });

const acesso = (i, tipo, minAtras, academia = 'ac', alunoId = `al${i}`) => ({
  id: i, academy_id: academia, aluno_id: alunoId, aluno_nome: `Aluno ${alunoId}`, tipo, metodo: 'app',
  data_hora: new Date(agora - minAtras * 60000).toISOString()
});
const doAcesso = () => chamadas.filter((c) => c.tabela === 'acessos');

test('feliz: pede so as colunas usadas (select) e o resultado continua com os campos do painel', async () => {
  tabelas.acessos = [acesso(1, 'ENTRADA', 5), acesso(2, 'SAIDA', 10)];
  const r = await getStatusPresenca('ac');
  for (const c of doAcesso()) assert.match(c.query, /select=[a-z_,]+(&|$)/, `sem select: ${c.query}`);
  assert.equal(r.totalPresentes, 1);
  assert.equal(r.presentesAgora[0].aluno_id, 'al1');
  assert.equal(r.historico.length, 2);
  for (const h of r.historico) for (const campo of ['id', 'aluno_id', 'aluno_nome', 'tipo', 'data_hora']) assert.ok(campo in h, campo);
  assert.equal(r.historico[0].academy_id, undefined, 'coluna nao usada nao vem');
});

test('cache: 10 chamadas dentro de 15 s fazem 1 consulta (so a do primeiro); depois do TTL refaz', async () => {
  tabelas.acessos = [acesso(1, 'ENTRADA', 5)];
  for (let i = 0; i < 10; i++) await getStatusPresenca('ac');
  const apos = doAcesso().length;
  assert.equal(apos, 2, 'janela + 25 ultimas (dia quieto), uma unica vez');
  agora += 14 * 1000;
  await getStatusPresenca('ac');
  assert.equal(doAcesso().length, apos, 'ainda dentro do TTL (14 s < 15 s, menor que o poll de 30 s)');
  agora += 2 * 1000;
  await getStatusPresenca('ac');
  assert.equal(doAcesso().length, apos * 2, 'passou o TTL: busca de novo');
});

test('coalescencia: 10 paineis simultaneos na mesma academia compartilham UMA busca; academias diferentes nao se misturam', async () => {
  latencia = 15;
  tabelas.acessos = [acesso(1, 'ENTRADA', 5, 'ac', 'x'), acesso(2, 'ENTRADA', 5, 'outra', 'y')];
  const rs = await Promise.all([
    ...Array.from({ length: 10 }, () => getStatusPresenca('ac')),
    getStatusPresenca('outra')
  ]);
  assert.equal(doAcesso().filter((c) => c.params.get('academy_id') === 'eq.ac').length, 2, 'janela + 25 ultimas, uma vez so');
  assert.ok(rs.slice(0, 10).every((r) => r === rs[0]));
  assert.deepEqual(rs[0].presentesAgora.map((p) => p.aluno_id), ['x']);
  assert.deepEqual(rs[10].presentesAgora.map((p) => p.aluno_id), ['y'], 'isolamento por academia');
});

test('limite: 500 academias distintas nao passam de 200 entradas em memoria', async () => {
  for (let i = 0; i < 500; i++) await getStatusPresenca(`academia-${i}`);
  assert.ok(presenca.tamanhoCacheStatus() <= 200, `tamanho ${presenca.tamanhoCacheStatus()}`);
  assert.ok(presenca.tamanhoCacheStatus() > 0);
});

test('erro: falha do banco nao fica em cache (a chamada seguinte tenta de novo) e sem academia nao consulta nem cacheia', async () => {
  tabelas.acessos = [acesso(1, 'ENTRADA', 5)];
  const ok = global.fetch;
  global.fetch = async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'banco fora' }) });
  await assert.rejects(() => getStatusPresenca('ac'), /banco fora/);
  assert.equal(presenca.tamanhoCacheStatus(), 0);
  global.fetch = ok;
  const r = await getStatusPresenca('ac');
  assert.equal(r.totalPresentes, 1);

  chamadas = [];
  const vazio = await getStatusPresenca('  ');
  assert.equal(vazio.totalPresentes, 0);
  assert.equal(chamadas.length, 0);
});

test('invalidacao: invalidarCachesPresenca(academia) forca nova busca so daquela academia', async () => {
  tabelas.acessos = [acesso(1, 'ENTRADA', 5, 'ac', 'a'), acesso(2, 'ENTRADA', 5, 'b', 'b')];
  await getStatusPresenca('ac'); await getStatusPresenca('b');
  const antes = doAcesso().length;
  presenca.invalidarCachesPresenca('ac');
  await getStatusPresenca('b');
  assert.equal(doAcesso().length, antes, 'b segue em cache');
  tabelas.acessos = [];
  const r = await getStatusPresenca('ac');
  assert.equal(r.totalPresentes, 0, 'ac refeita sem o dado antigo');
  assert.ok(doAcesso().length > antes);
});

test('efeito: registrar entrada/saida invalida o status daquela academia (o painel nao fica 15 s sem ver o check-in)', async () => {
  tabelas.acessos = [];
  assert.equal((await getStatusPresenca('ac')).totalPresentes, 0);
  const antes = chamadas.length;
  await presenca.registrarSaidaCatraca({ academyId: 'ac', alunoId: 'z', alunoNome: 'Z' }).catch(() => {});
  assert.ok(chamadas.length > antes, 'a escrita foi feita');
  chamadas = [];
  await getStatusPresenca('ac');
  assert.ok(doAcesso().length >= 1, 'status refeito apos a escrita de presenca');
});
