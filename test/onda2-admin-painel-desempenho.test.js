/*
  Onda 2 / item 14: admin-painel.js
  - renderCatraca nao varre historico/ranking por aluno (O(N^2)): indexa uma vez em Map.
  - carregarTudo coalesce chamadas concorrentes (nao repete as 8 requisicoes a cada chamada).
  Executa o arquivo real num contexto vm com DOM minimo.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'admin-painel.js'), 'utf8');

function montar({ reqAdmin } = {}) {
  const els = { tableCatracaAlunos: { innerHTML: '' }, tableCatracaLogs: { innerHTML: '' } };
  const contagem = { requisicoes: [] };
  const ctx = {
    console,
    document: {
      readyState: 'loading', // nao dispara initAdminPainel
      visibilityState: 'visible',
      addEventListener() {},
      getElementById: (id) => els[id] || null
    },
    window: { addEventListener() {} },
    FG: { session: { get: () => 'Academia Teste' } },
    escapeHtml: (s) => String(s),
    setTxt() {},
    showToast() {},
    renderPlanos() {}, renderTabelaAlunos() {}, renderTabelaVencimentos() {}, renderEquipamentos() {},
    renderFinanceiro() {}, renderTabelaDespesas() {},
    reqAdmin: reqAdmin || (async (url) => { contagem.requisicoes.push(url); return url.includes('catraca/status') ? {} : []; }),
    setInterval, clearInterval
  };
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { ctx, els, contagem };
}

function contador(arr, metodos) {
  const chamadas = {};
  const prox = new Proxy(arr, {
    get(alvo, prop, rec) {
      if (metodos.includes(prop)) chamadas[prop] = (chamadas[prop] || 0) + 1;
      const v = Reflect.get(alvo, prop, rec);
      return typeof v === 'function' ? v.bind(alvo) : v;
    }
  });
  return { prox, chamadas };
}

test('renderCatraca: 2000 alunos usam indice (poucas varreduras) e o resultado por aluno fica correto', () => {
  const { ctx, els } = montar();
  const N = 2000;
  ctx.stateMembers = Array.from({ length: N }, (_, i) => ({ id: `m${i}`, name: `Aluno ${i}`, plan: 'Mensal', status: 'Ativo' }));
  const hist = [];
  for (let i = 0; i < N; i++) hist.push({ aluno_id: `m${i}`, tipo: 'ENTRADA', data_hora: '2026-03-10T15:00:00Z', aluno_nome: `Aluno ${i}` });
  hist.push({ aluno_id: 'm0', tipo: 'SAIDA', data_hora: '2026-03-10T16:00:00Z' });
  hist.push({ aluno_id: 'm0', tipo: 'ENTRADA', data_hora: '2026-03-01T10:00:00Z' }); // mais antiga: nao e o "ultimo"
  const ranking = Array.from({ length: N }, (_, i) => ({ aluno_id: `m${i}`, total: i === 5 ? 77 : 1 }));
  const h = contador(hist, ['filter', 'find']);
  const r = contador(ranking, ['filter', 'find']);
  ctx.renderCatraca({ totalPresentes: 3, historico: h.prox, entradasHoje: 1, saidasHoje: 1 }, { rankingAlunos: r.prox });

  assert.ok((h.chamadas.filter || 0) + (h.chamadas.find || 0) <= 5, `varreduras do historico: ${JSON.stringify(h.chamadas)}`);
  assert.ok((r.chamadas.filter || 0) + (r.chamadas.find || 0) <= 5, `varreduras do ranking: ${JSON.stringify(r.chamadas)}`);

  const linhas = els.tableCatracaAlunos.innerHTML.split('</tr>');
  const linha5 = linhas.find((l) => l.includes('<strong>Aluno 5</strong>'));
  assert.match(linha5, /<td>77<\/td>/, 'total vem do ranking quando existe');
  const linha0 = linhas.find((l) => l.includes('<strong>Aluno 0</strong>'));
  assert.match(linha0, /<td>1<\/td>/, 'ranking presente: total do ranking');
  assert.match(linha0, new RegExp(new Date('2026-03-10T15:00:00Z').toLocaleDateString('pt-BR').replace(/\//g, '\\/')), 'ultimo = primeira ENTRADA do historico (mais recente)');
});

test('renderCatraca: sem ranking conta ENTRADAs do historico; sem registro mostra "Sem registro"; lista vazia avisa', () => {
  const { ctx, els } = montar();
  ctx.stateMembers = [
    { id: 'a', name: 'Com Entradas', plan: 'Mensal', status: 'Ativo' },
    { id: 'b', name: 'Sem Nada', plan: 'Mensal', status: 'Ativo' }
  ];
  const historico = [
    { aluno_id: 'a', tipo: 'ENTRADA', data_hora: '2026-03-10T15:00:00Z' },
    { aluno_id: 'a', tipo: 'SAIDA', data_hora: '2026-03-10T16:00:00Z' },
    { aluno_id: 'a', tipo: 'ENTRADA', data_hora: '2026-03-09T15:00:00Z' }
  ];
  ctx.renderCatraca({ totalPresentes: 0, historico, entradasHoje: 2, saidasHoje: 1 }, {});
  const linhas = els.tableCatracaAlunos.innerHTML.split('</tr>');
  assert.match(linhas.find((l) => l.includes('Com Entradas')), /<td>2<\/td>/);
  assert.match(linhas.find((l) => l.includes('Sem Nada')), /<td>0<\/td>\s*<td>Sem registro<\/td>/);
  ctx.stateMembers = [];
  ctx.renderCatraca({}, {});
  assert.match(els.tableCatracaAlunos.innerHTML, /Nenhum aluno cadastrado/);
});

test('carregarTudo: chamadas concorrentes nao multiplicam as requisicoes (no maximo uma rodada extra)', async () => {
  const { ctx, contagem } = montar();
  await Promise.all([ctx.carregarTudo(), ctx.carregarTudo(), ctx.carregarTudo(), ctx.carregarTudo(), ctx.carregarTudo()]);
  assert.ok(contagem.requisicoes.length >= 7, 'ao menos uma rodada completa');
  assert.ok(contagem.requisicoes.length <= 14, `5 chamadas concorrentes geraram ${contagem.requisicoes.length} requisicoes (esperado <= 2 rodadas de 7)`);
});

test('carregarTudo: chamada depois do fim da anterior busca de novo (dado fresco); erro nao trava as seguintes', async () => {
  let falhar = true;
  const reqs = [];
  const { ctx } = montar({ reqAdmin: async (url) => { reqs.push(url); if (falhar && url === '/api/members') throw new Error('rede'); return url.includes('catraca/status') ? {} : []; } });
  await ctx.carregarTudo();
  const primeira = reqs.length;
  assert.ok(primeira >= 7);
  falhar = false;
  await ctx.carregarTudo();
  assert.ok(reqs.length >= primeira + 7, 'segunda chamada sequencial refaz as requisicoes');
});
