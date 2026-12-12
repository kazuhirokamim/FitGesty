/* FitGesty — admin-painel.js (Leads, heatmap de movimento, catraca, avisos e carregamento inicial).
   Faz parte do painel admin: carregar depois de admin-core.js (escopo global compartilhado). */

// ── 5. LEADS, MOVIMENTO DA SEMANA (HEATMAP), CATRACA E AVISOS ───────────────
function renderTabelaLeads() {
  if (window.FGAdminCaptacao && typeof window.FGAdminCaptacao.render === 'function') {
    window.FGAdminCaptacao.render();
  }
}

function renderHeatmapMovimento(stats = {}, historico = []) {
  const container = document.getElementById('heatmapGridContainer');
  if (!container) return;

  const dias = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const faixas = ['06h', '08h', '10h', '12h', '14h', '16h', '18h', '20h', '22h'];
  const grid = stats.grid && Object.keys(stats.grid).length ? { ...stats.grid } : {};

  if (!Object.keys(grid).length && Array.isArray(historico)) {
    historico.forEach(h => {
      if (h.tipo && h.tipo !== 'ENTRADA') return;
      const dt = h.data_hora ? new Date(h.data_hora) : null;
      if (!dt || Number.isNaN(dt.getTime())) return;
      const diaIdx = (dt.getDay() + 6) % 7;
      const hora = dt.getHours();
      const faixaIdx = Math.min(8, Math.max(0, Math.floor((hora - 6) / 2)));
      const key = `${diaIdx}-${faixaIdx}`;
      grid[key] = (grid[key] || 0) + 1;
    });
  }

  const maxCel = Math.max(1, Number(stats.maxCelula || 0), ...Object.values(grid).map(Number));

  let html = `<div class="fg-u-12">`;
  html += `<div></div>` + faixas.map(f => `<div class="fg-u-13">${f}</div>`).join('');

  dias.forEach((dia, dIdx) => {
    html += `<div class="fg-u-03">${dia}</div>`;
    faixas.forEach((faixa, fIdx) => {
      const val = Number(grid[`${dIdx}-${fIdx}`] ?? grid[`${dia}-${faixa}`] ?? 0);
      let nivel = 0;
      if (val > 0) {
        const ratio = val / maxCel;
        nivel = ratio >= 0.75 ? 3 : ratio >= 0.4 ? 2 : 1;
      }
      html += `<div title="${dia} às ${faixa}: ${val} acesso(s)" class="fg-heat-celula fg-heat-${nivel}"></div>`;
    });
  });

  html += `</div>`;
  container.innerHTML = html;
}

function renderCatraca(status = {}, stats = {}) {
  const presentes = Number(status.totalPresentes || 0);
  const historico = Array.isArray(status.historico) ? status.historico : [];
  const entradas = status.entradasHoje != null
    ? Number(status.entradasHoje)
    : historico.filter(h => h.tipo === 'ENTRADA').length;
  const saidas = status.saidasHoje != null
    ? Number(status.saidasHoje)
    : historico.filter(h => h.tipo === 'SAIDA').length;
  const totalAcessos = Number(stats.totalAcessos || entradas);
  // Contagem que bateu no teto de páginas do servidor (stats.truncado): mostra "N+" em vez de um número que parece exato.
  const totalAcessosTxt = stats.truncado ? `${totalAcessos}+` : totalAcessos;

  setTxt('navBadgePresentes', presentes);
  setTxt('metric-recursos', presentes);
  setTxt('kpiPresentesSub', presentes > 0 ? `${presentes} aluno(s) treinando agora` : 'Treinando agora');
  setTxt('kpiCatracaPresentes', presentes);
  setTxt('kpiCatracaPresentesSub', presentes > 0 ? `${presentes} aluno(s) treinando agora` : 'Treinando agora');
  // status.truncado: o servidor bateu no teto de linhas do dia; o número é um mínimo, então vai com "+".
  setTxt('kpiCatracaEntradas', status.truncado ? `${entradas}+` : entradas);
  setTxt('kpiCatracaSaidas', status.truncado ? `${saidas}+` : saidas);
  setTxt('kpiAcessosMes', totalAcessosTxt);
  setTxt('heatmap-status-badge', `${totalAcessosTxt} acessos`);
  setTxt('heatmapTotalFoot', `${totalAcessosTxt} acessos registrados`);

  renderHeatmapMovimento(stats, historico);

  const tbLogs = document.getElementById('tableCatracaLogs');
  if (tbLogs) {
    tbLogs.innerHTML = historico.length === 0
      ? '<tr><td colspan="4" class="fg-u-07">Nenhuma movimentação ainda. Os check-ins biométricos da entrada aparecem aqui.</td></tr>'
      : historico.slice(0, 20).map(h => {
          const hora = h.data_hora ? new Date(h.data_hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '—';
          const isEntrada = h.tipo === 'ENTRADA';
          return `<tr>
            <td>${hora}</td>
            <td><strong>${escapeHtml(h.aluno_nome || 'Aluno')}</strong></td>
            <td><span class="fg-badge ${isEntrada ? 'green' : 'yellow'}">${escapeHtml(h.tipo || 'ENTRADA')}</span></td>
            <td>${isEntrada ? 'Na academia' : 'Treino finalizado'}</td>
          </tr>`;
        }).join('');
  }

  const tbAlunosCatraca = document.getElementById('tableCatracaAlunos');
  if (tbAlunosCatraca) {
    const ranking = Array.isArray(stats.rankingAlunos) ? stats.rankingAlunos : [];
    // Índices construídos uma vez (O(N)): antes cada aluno varria ranking e histórico inteiros (O(N²)).
    // No ranking vale a primeira ocorrência do aluno; no histórico, a ordem original (mais recente primeiro).
    const rankingPorAluno = new Map();
    for (const r of ranking) {
      const chave = String(r.aluno_id || r.id);
      if (!rankingPorAluno.has(chave)) rankingPorAluno.set(chave, r);
    }
    const entradasPorAluno = new Map();
    for (const h of historico) {
      if (h.tipo !== 'ENTRADA') continue;
      const chave = String(h.aluno_id);
      const e = entradasPorAluno.get(chave);
      if (e) e.total += 1;
      else entradasPorAluno.set(chave, { total: 1, ultimo: h.data_hora });
    }
    tbAlunosCatraca.innerHTML = stateMembers.length === 0
      ? '<tr><td colspan="5" class="fg-u-07">Nenhum aluno cadastrado ainda. Use “Novo aluno” para matricular o primeiro.</td></tr>'
      : stateMembers.map(m => {
          const rk = rankingPorAluno.get(String(m.id));
          const entradasAluno = entradasPorAluno.get(String(m.id));
          const totalEntradas = rk ? Number(rk.total || rk.acessos || 0) : (entradasAluno ? entradasAluno.total : 0);
          const ultimo = entradasAluno && entradasAluno.ultimo
            ? new Date(entradasAluno.ultimo).toLocaleDateString('pt-BR')
            : 'Sem registro';
          return `<tr>
            <td><strong>${escapeHtml(m.name)}</strong></td>
            <td>${escapeHtml(m.plan || 'Mensal')}</td>
            <td><span class="fg-badge ${m.status === 'Ativo' ? 'green' : 'yellow'}">${escapeHtml(m.status || 'Ativo')}</span></td>
            <td>${totalEntradas}</td>
            <td>${ultimo}</td>
          </tr>`;
        }).join('');
  }
}

function renderAvisos(lista = []) {
  const tb = document.getElementById('tableAnnouncements');
  if (!tb) return;

  tb.innerHTML = lista.length === 0
    ? '<tr><td colspan="4" class="fg-u-07">Nenhum comunicado publicado. Crie um aviso para os alunos verem no portal.</td></tr>'
    : lista.map(a => `<tr>
        <td><strong>${escapeHtml(a.title)}</strong></td>
        <td><span class="fg-badge blue">${escapeHtml(a.audience || 'Todos')}</span></td>
        <td>${escapeHtml(a.message)}</td>
        <td><button type="button" class="fg-btn fg-btn-danger" data-acao="excluirAviso" data-arg="${escapeHtml(a.id)}">Excluir</button></td>
      </tr>`).join('');
}

document.getElementById('formAnn')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await reqAdmin('/api/announcements', 'POST', {
      title: document.getElementById('annTitle').value.trim(),
      audience: document.getElementById('annAudience').value,
      message: document.getElementById('annMsg').value.trim()
    });
    e.target.reset();
    showToast('Comunicado publicado!');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
});

async function excluirAviso(id) {
  if (!(await FGAcoes.confirmar('Excluir este comunicado? Esta ação não pode ser desfeita.'))) return;
  try {
    await reqAdmin(`/api/announcements/${encodeURIComponent(id)}`, 'DELETE');
    showToast('Aviso removido.');
    await carregarTudo();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ── CARREGAMENTO INICIAL COMPLETO ───────────────────────────────────────────
// Chamadas concorrentes não disparam uma rodada de requisições cada: quem chega com uma rodada em
// andamento compartilha UMA rodada seguinte (os dados podem ter mudado depois que a atual começou).
let carregarTudoEmCurso = null;
let carregarTudoSeguinte = null;

function iniciarRodadaCarregarTudo() {
  const rodada = carregarTudoUmaVez().finally(() => {
    if (carregarTudoEmCurso === rodada) carregarTudoEmCurso = null;
  });
  carregarTudoEmCurso = rodada;
  return rodada;
}

function carregarTudo() {
  if (!carregarTudoEmCurso) return iniciarRodadaCarregarTudo();
  if (!carregarTudoSeguinte) {
    carregarTudoSeguinte = carregarTudoEmCurso.then(() => {
      carregarTudoSeguinte = null;
      return iniciarRodadaCarregarTudo();
    });
  }
  return carregarTudoSeguinte;
}

async function carregarTudoUmaVez() {
  const academyName = FG.session.get('fit_academy_name') || 'Minha academia';
  setTxt('sidebarAcademyName', academyName);

  try {
    // Estatísticas da catraca em paralelo, mas fora do Promise.all: uma busca lenta não segura o resto do painel.
    const buscaEstatisticas = estatisticasCatraca(0);
    const [members, equipamentos, financeiro, despesas, catracaStatus, avisos] = await Promise.all([
      reqAdmin('/api/members').catch(() => []),
      reqAdmin('/api/equipamentos').catch(() => []),
      reqAdmin('/api/financeiro').catch(() => ({})),
      reqAdmin('/api/despesas').catch(() => []),
      reqAdmin('/api/catraca/status').catch(() => ({})),
      reqAdmin('/api/announcements').catch(() => [])
    ]);

    stateMembers = Array.isArray(members) ? members : [];
    stateEquipamentos = Array.isArray(equipamentos) ? equipamentos : [];
    stateDespesas = Array.isArray(despesas) ? despesas : [];
    if (financeiro && Array.isArray(financeiro.planos) && financeiro.planos.length) {
      statePlanos = financeiro.planos.map(p => ({ ...p, dias: Math.max(1, Math.round(Number(p.dias) || 30)) }));
    }
    if (typeof migrarDadosLocaisDoDono === 'function') await migrarDadosLocaisDoDono(stateMembers);

    renderPlanos();
    renderTabelaAlunos();
    renderTabelaVencimentos();
    renderEquipamentos();
    renderFinanceiro(financeiro);
    renderTabelaDespesas();
    ultimoStatusCatraca = catracaStatus;
    const estatisticasUsadas = estatCatraca.dados;
    renderCatraca(catracaStatus, estatisticasUsadas || {});
    const estatisticasRedesenhadas = redesenharQuandoChegarem(buscaEstatisticas, estatisticasUsadas);
    renderAvisos(Array.isArray(avisos) ? avisos : []);
    if (window.FGAdminCaptacao && typeof window.FGAdminCaptacao.load === 'function') {
      const cap = await window.FGAdminCaptacao.load(true);
      const planEl = document.getElementById('sidebarAcademyPlan');
      const planoCap = (cap && cap.plano) || (cap && cap.disponivel ? 'Pro' : '');
      if (planEl && planoCap) {
        planEl.textContent = `Plano ${planoCap}`;
        planEl.hidden = false;
      }
    } else {
      renderTabelaLeads();
    }
    if (typeof window.renderInicioDono === 'function') window.renderInicioDono();
    await estatisticasRedesenhadas;
  } catch (err) {
    console.error('Erro ao carregar painel do gestor:', err);
  }
}

let __fgAdminPainelIniciado = false;
function initAdminPainel() {
  if (__fgAdminPainelIniciado) return;
  __fgAdminPainelIniciado = true;

  const hoje = new Date();
  const mesAtual = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;
  const despMesInput = document.getElementById('despMes');
  if (despMesInput && !despMesInput.value) despMesInput.value = mesAtual;

  setTxt('footerDataAtual', hoje.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' }));

  const searchInput = document.getElementById('globalSearchInput');
  if (searchInput) {
    searchInput.addEventListener('focus', () => {
      if (searchInput.value.trim()) handleGlobalSearch(searchInput.value);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const primeiro = document.querySelector('#globalSearchDropdown .fg-search-item');
        if (primeiro) selecionarRecursoBusca(primeiro.getAttribute('data-view'));
      } else if (e.key === 'Escape') {
        document.getElementById('globalSearchDropdown')?.classList.remove('open');
      }
    });
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.fg-search-bar')) {
      document.getElementById('globalSearchDropdown')?.classList.remove('open');
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      searchInput?.focus();
    }
  });

  carregarTudo();
  document.addEventListener('visibilitychange', () => syncCatracaAutoRefresh());
  window.addEventListener('beforeunload', () => syncCatracaAutoRefresh(''));
}

// Estatísticas da catraca (heatmap, ranking, total de acessos) custam várias consultas no servidor e mudam
// devagar: busca no carregamento (carregarTudo, que só roda no boot e depois de ações do usuário), ao abrir uma
// view que as mostra (se os dados têm mais de 1 min) e, com a view da catraca aberta, a cada ~5 min. O status (presentes agora) segue a cada 30 s. Falha mantém os últimos dados
// e só tenta de novo no próximo intervalo (sem martelar o servidor).
const ESTATISTICAS_CATRACA_TTL_MS = 5 * 60 * 1000;
const ESTATISTICAS_CATRACA_ABERTURA_MS = 60 * 1000;
const VIEWS_ESTATISTICAS_CATRACA = ['view-catraca', 'view-resultados'];
const estatCatraca = { dados: null, tentativaEm: 0, emCurso: null };
let ultimoStatusCatraca = null;

// Limite da busca compartilhada: sem ele, um fetch que nunca termina (rede caiu sem RST) prenderia `emCurso` para
// sempre e, com ele, o status da catraca e o carregarTudo. Estourou: aborta o fetch e solta a promessa.
const ESTATISTICAS_CATRACA_TIMEOUT_MS = 20000;
// Quanto o carregarTudo e o poll de status esperam as estatísticas ANTES de seguir: o status já foi renderizado,
// as estatísticas só redesenham os totais quando chegam (dentro ou depois dessa folga).
const ESTATISTICAS_CATRACA_ESPERA_MS = 3000;

function buscarEstatisticasComLimite() {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const pedido = Promise.resolve(reqAdmin('/api/catraca/estatisticas', 'GET', null, ctrl ? { signal: ctrl.signal } : undefined));
  if (typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') return pedido;
  let timer;
  const limite = new Promise((_, rejeitar) => {
    timer = setTimeout(() => {
      if (ctrl) ctrl.abort();
      rejeitar(new Error('Tempo esgotado ao buscar as estatísticas da catraca.'));
    }, ESTATISTICAS_CATRACA_TIMEOUT_MS);
  });
  return Promise.race([pedido, limite]).finally(() => clearTimeout(timer));
}

function estatisticasCatraca(maxIdadeMs = ESTATISTICAS_CATRACA_TTL_MS) {
  if (estatCatraca.emCurso) return estatCatraca.emCurso;
  if (estatCatraca.tentativaEm && Date.now() - estatCatraca.tentativaEm < maxIdadeMs) {
    return Promise.resolve(estatCatraca.dados || {});
  }
  const busca = (async () => {
    try {
      const dados = await buscarEstatisticasComLimite();
      if (dados && typeof dados === 'object') estatCatraca.dados = dados;
    } catch (_) {
      // Falha ou limite estourado: mantém os últimos dados e só tenta de novo no próximo intervalo.
    } finally {
      estatCatraca.tentativaEm = Date.now();
      estatCatraca.emCurso = null;
    }
    return estatCatraca.dados || {};
  })();
  estatCatraca.emCurso = busca;
  return busca;
}

// Redesenha a catraca com as estatísticas quando chegarem (se mudaram desde `usadas`). Devolve uma promessa que
// resolve quando isso acontece OU depois da folga curta: o chamador nunca fica preso à busca.
function redesenharQuandoChegarem(busca, usadas) {
  const redesenho = busca.then((stats) => {
    if (estatCatraca.dados !== usadas && ultimoStatusCatraca) renderCatraca(ultimoStatusCatraca, stats);
  }).catch(() => {});
  if (typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') return redesenho;
  let timer;
  const folga = new Promise((resolver) => { timer = setTimeout(resolver, ESTATISTICAS_CATRACA_ESPERA_MS); });
  return Promise.race([redesenho, folga]).finally(() => clearTimeout(timer));
}

async function atualizarEstatisticasAoAbrir(viewId) {
  if (!VIEWS_ESTATISTICAS_CATRACA.includes(viewId) || document.visibilityState !== 'visible') return;
  const antes = estatCatraca.dados;
  const stats = await estatisticasCatraca(ESTATISTICAS_CATRACA_ABERTURA_MS);
  if (estatCatraca.dados !== antes && ultimoStatusCatraca) renderCatraca(ultimoStatusCatraca, stats);
}

let catracaRefreshTimerId = null;
async function atualizarCatracaAgora() {
  if (document.visibilityState !== 'visible') return;
  const sec = document.getElementById('view-catraca');
  if (!sec || !sec.classList.contains('active')) return;
  try {
    const status = reqAdmin('/api/catraca/status').catch(() => null);
    const busca = estatisticasCatraca();
    const catracaStatus = await status; // o status renderiza sem esperar as estatísticas
    const usadas = estatCatraca.dados;
    if (catracaStatus) {
      ultimoStatusCatraca = catracaStatus;
      renderCatraca(catracaStatus, usadas || {});
    }
    await redesenharQuandoChegarem(busca, usadas);
  } catch (_) {}
}

function syncCatracaAutoRefresh(viewId) {
  if (viewId) atualizarEstatisticasAoAbrir(viewId).catch(() => {});
  if (catracaRefreshTimerId) {
    clearInterval(catracaRefreshTimerId);
    catracaRefreshTimerId = null;
  }
  const sec = document.getElementById('view-catraca');
  const ativa = viewId !== undefined ? viewId === 'view-catraca' : Boolean(sec && sec.classList.contains('active'));
  if (ativa && document.visibilityState === 'visible') {
    catracaRefreshTimerId = setInterval(atualizarCatracaAgora, 30000);
  }
}

if (document.readyState === 'loading') {
  window.addEventListener('DOMContentLoaded', initAdminPainel);
} else {
  initAdminPainel();
}

// Ações da interface: delegação FGAcoes (sem handlers inline).
(typeof FGAcoes !== 'undefined') && FGAcoes.registrar({ excluirAviso: (el) => excluirAviso(el.dataset.arg) });
