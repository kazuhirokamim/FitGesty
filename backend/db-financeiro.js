/*
  Financeiro da academia (despesas, planos, DRE, vencimento) e perfil do aluno.
*/

const { sbFetch, LOCAL_DB, orFallback, erroValidacao, diaLocal } = require('./db-core');
const { getMembers, getMemberById } = require('./db-membros');
const { montarCamposConsentimento } = require('./db-lgpd');
const { PRECO_PLANO_MAX, DESPESA_MENSAL_MAX, limitarValor } = require('./limites-valores');

// ── DESPESAS INDIVIDUAIS POR MÊS & DRE 6 MESES REAIS ──────────────────────
function getUltimos6MesesKeys() {
  const nomes = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const agora = new Date();
  const lista = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(agora.getFullYear(), agora.getMonth() - i, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    lista.push({
      key: `${yyyy}-${mm}`,
      label: `${nomes[d.getMonth()]}/${String(yyyy).slice(2)}`,
      mesCurto: nomes[d.getMonth()]
    });
  }
  return lista;
}

async function listarDespesas(academyId, mesReferencia = '') {
  let query = `academy_id=eq.${encodeURIComponent(academyId)}&order=mes_referencia.desc,created_at.desc&limit=500`;
  if (mesReferencia) {
    query += `&mes_referencia=eq.${encodeURIComponent(mesReferencia)}`;
  }
  return (await orFallback(sbFetch('despesas', { query }), [])) || [];
}

async function inserirDespesa(academyId, { mesReferencia, categoria, descricao, valor, dataVencimento, pago = true }) {
  const mes = String(mesReferencia || '').trim() || new Date().toISOString().slice(0, 7);
  const desc = String(descricao || '').trim();
  const val = Number(valor);

  if (!desc) throw erroValidacao('Informe a descrição da despesa (ex: Conta de Luz).');
  if (!Number.isFinite(val) || val <= 0) throw erroValidacao('Informe um valor maior que zero.');
  if (val > DESPESA_MENSAL_MAX) throw erroValidacao('Valor da despesa acima do limite permitido.');

  return sbFetch('despesas', {
    method: 'POST',
    single: true,
    body: {
      academy_id: academyId,
      mes_referencia: mes,
      categoria: String(categoria || 'Operacional').trim(),
      descricao: desc,
      valor: val,
      data_vencimento: dataVencimento || null,
      pago: pago !== false
    }
  });
}

async function excluirDespesa(academyId, id) {
  await sbFetch('despesas', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`
  });
  return { ok: true };
}

function normalizarPlanos(lista, cfgLegacy = {}) {
  if (Array.isArray(lista) && lista.length > 0) {
    return lista
      .map((p, idx) => ({
        id: String(p.id || `plano_${idx}_${Date.now()}`),
        nome: String(p.nome || '').trim(),
        preco: limitarValor(p.preco, PRECO_PLANO_MAX),
        dias: Math.min(3650, Math.max(1, Math.round(Number(p.dias) || 30)))
      }))
      .filter(p => p.nome.length > 0);
  }
  return [
    { id: 'mensal', nome: 'Mensal', preco: Number(cfgLegacy.precoMensal ?? 120), dias: 30 },
    { id: 'estudante', nome: 'Estudante', preco: Number(cfgLegacy.precoEstudante ?? 90), dias: 30 },
    { id: 'premium', nome: 'Premium Inclusivo', preco: Number(cfgLegacy.precoPremium ?? 180), dias: 30 }
  ];
}

// Último acesso por aluno ativo, só dentro da JANELA da regra de negócio: o churn silencioso pergunta
// "este ativo teve acesso nos últimos 10 dias?" (ver getFinanceiroResumo), então acessos mais velhos não
// mudam a resposta e nem são lidos (data_hora=gte.<corte>). Varre ENTRADAs da mais recente para a mais
// antiga em páginas de 1000 e para quando todos os ativos têm um acesso ou a janela acaba.
// Só as colunas aluno_id/data_hora e só os alunos ativos (aluno_id=in.(...), em lotes de 100 ids): acessos de
// inativos não ocupam o teto de 50 páginas por lote. Quem não tem acesso na janela cai no fallback (cadastro).
const DIAS_CHURN_SILENCIOSO = 10;
const PAGINA_ACESSOS = 1000;
const MAX_PAGINAS_ACESSOS = 50;
const IDS_POR_LOTE_ACESSOS = 100;
const LOTES_EM_PARALELO = 3;
const MAX_PAGINAS_POR_RODADA = 5;

// Páginas em rodadas de tamanho crescente (1, 2, 3, 4, 5, 5...): se a primeira página já resolve (o caso comum
// com a janela), é UMA requisição por lote; só histórico grande abre paralelismo. As páginas de cada rodada
// são processadas em ordem, então o resultado é idêntico ao da varredura serial.
async function varrerAcessos(fetcher, base, ids, ultimo) {
  const faltam = new Set(ids);
  const absorve = (rows) => {
    for (const a of rows) {
      if (!ultimo.has(a.aluno_id)) {
        ultimo.set(a.aluno_id, a.data_hora);
        faltam.delete(a.aluno_id);
      }
    }
  };
  let ini = 0;
  let tamanho = 1;
  while (ini < MAX_PAGINAS_ACESSOS && faltam.size > 0) {
    const fim = Math.min(ini + tamanho, MAX_PAGINAS_ACESSOS);
    const requisicoes = [];
    for (let p = ini; p < fim; p++) {
      requisicoes.push(fetcher('acessos', { query: `${base}&limit=${PAGINA_ACESSOS}&offset=${p * PAGINA_ACESSOS}` }));
    }
    const rodada = await Promise.all(requisicoes);
    let acabou = false;
    for (const r of rodada) {
      const rows = r || [];
      absorve(rows);
      if (rows.length < PAGINA_ACESSOS) { acabou = true; break; }
      if (faltam.size === 0) break;
    }
    if (acabou) break;
    ini = fim;
    tamanho = Math.min(tamanho + 1, MAX_PAGINAS_POR_RODADA);
  }
}

async function ultimoAcessoDosAtivos(academyId, idsAtivos, { fetcher = sbFetch, local = LOCAL_DB, janelaDias = DIAS_CHURN_SILENCIOSO } = {}) {
  const ultimo = new Map();
  const ids = [...new Set(idsAtivos)];
  if (ids.length === 0) return ultimo;
  const corte = new Date(Date.now() - janelaDias * 24 * 60 * 60 * 1000).toISOString();
  const comum = `academy_id=eq.${encodeURIComponent(academyId)}&tipo=eq.ENTRADA&order=data_hora.desc,id.desc`;
  if (local) {
    // Banco local (arquivo JSON): sem rede, paginação nem operador "in"/"gte": a janela é aplicada aqui.
    for (const a of (await fetcher('acessos', { query: comum })) || []) {
      if (!ultimo.has(a.aluno_id) && a.data_hora >= corte) ultimo.set(a.aluno_id, a.data_hora);
    }
    return ultimo;
  }
  const lotes = [];
  for (let i = 0; i < ids.length; i += IDS_POR_LOTE_ACESSOS) lotes.push(ids.slice(i, i + IDS_POR_LOTE_ACESSOS));
  for (let i = 0; i < lotes.length; i += LOTES_EM_PARALELO) {
    await Promise.all(lotes.slice(i, i + LOTES_EM_PARALELO).map((lote) => {
      const lista = lote.map((id) => encodeURIComponent(id)).join(',');
      const base = `select=aluno_id,data_hora&${comum}&data_hora=gte.${encodeURIComponent(corte)}&aluno_id=in.(${lista})`;
      return varrerAcessos(fetcher, base, lote, ultimo);
    }));
  }
  return ultimo;
}

async function getFinanceiroResumo(academyId) {
  const [members, configRow, despesasList] = await Promise.all([
    getMembers(academyId),
    orFallback(sbFetch('financeiro_config', { query: `academy_id=eq.${encodeURIComponent(academyId)}&limit=1`, single: true }), null),
    listarDespesas(academyId)
  ]);

  const cfgLegacy = {
    despesasMensais: Number(configRow?.despesas_mensais || 0),
    precoMensal: Number(configRow?.preco_mensal ?? 120),
    precoEstudante: Number(configRow?.preco_estudante ?? 90),
    precoPremium: Number(configRow?.preco_premium ?? 180)
  };

  const planos = normalizarPlanos(configRow?.planos_lista, cfgLegacy);

  const precoPorPlano = (planName) => {
    const p = String(planName || '').trim().toLowerCase();
    const encontrado = planos.find(pl => pl.nome.toLowerCase() === p);
    if (encontrado) return Number(encontrado.preco || 0);
    if (p.includes('estudante')) return cfgLegacy.precoEstudante;
    if (p.includes('premium')) return cfgLegacy.precoPremium;
    return planos[0] ? Number(planos[0].preco || 0) : cfgLegacy.precoMensal;
  };

  const todosMembros = members || [];
  const ativos = todosMembros.filter(m => String(m.status).toUpperCase() === 'ATIVO');
  const pendentes = todosMembros.filter(m => String(m.status).toUpperCase() === 'PENDENTE');
  const inativos = todosMembros.filter(m => String(m.status).toUpperCase() === 'INATIVO');

  const faturamentoAtual = ativos.reduce((acc, m) => acc + precoPorPlano(m.plan), 0);
  const inadimplenciaAtual = pendentes.reduce((acc, m) => acc + precoPorPlano(m.plan), 0);
  const ticketMedio = ativos.length > 0 ? faturamentoAtual / ativos.length : 0;

  const ultimoAcessoPorAluno = await ultimoAcessoDosAtivos(academyId, ativos.map(m => m.id));

  const agoraMs = Date.now();
  let churnSilencioso = 0;
  for (const m of ativos) {
    const ult = ultimoAcessoPorAluno.get(m.id) || m.createdAt;
    if (ult) {
      const dias = Math.floor((agoraMs - new Date(ult).getTime()) / (1000 * 60 * 60 * 24));
      if (dias >= DIAS_CHURN_SILENCIOSO) churnSilencioso++;
    }
  }

  const totalBaseChurn = ativos.length + inativos.length;
  const churnMensalPct = totalBaseChurn > 0 ? Number(((inativos.length / totalBaseChurn) * 100).toFixed(1)) : 0;
  const ltvEstimado = churnMensalPct > 0 ? ticketMedio / (churnMensalPct / 100) : ticketMedio * 12;

  const mesesKeys = getUltimos6MesesKeys();
  const mesAtualKey = mesesKeys[mesesKeys.length - 1].key;

  const meses = mesesKeys.map(m => {
    const despMes = (despesasList || [])
      .filter(d => d.mes_referencia === m.key)
      .reduce((s, d) => s + Number(d.valor || 0), 0);

    const fimMes = `${m.key}-31T23:59:59.999Z`;
    const ativosNoMes = ativos.filter(al => !al.createdAt || al.createdAt <= fimMes);
    const fatMes = m.key === mesAtualKey
      ? faturamentoAtual
      : ativosNoMes.reduce((acc, al) => acc + precoPorPlano(al.plan), 0);

    const lucro = fatMes - despMes;
    const margem = fatMes > 0 ? Number(((lucro / fatMes) * 100).toFixed(1)) : (despMes > 0 ? -100 : 0);

    return {
      key: m.key,
      label: m.label,
      mesCurto: m.mesCurto,
      faturamento: fatMes,
      despesas: despMes,
      lucro,
      margem
    };
  });

  const atualObj = meses[meses.length - 1];
  const anteriorObj = meses[meses.length - 2] || { faturamento: 0 };

  return {
    config: { ...cfgLegacy, planos },
    planos,
    mesAtualKey,
    alunosAtivosPagantes: ativos.length,
    faturamentoAtual: atualObj.faturamento,
    faturamentoAnterior: anteriorObj.faturamento,
    despesasAtual: atualObj.despesas,
    lucroLiquido: atualObj.lucro,
    margem: atualObj.margem.toFixed(1),
    inadimplenciaAtual,
    alunosInadimplentes: pendentes.length,
    churnSilencioso,
    churnMensalPct,
    alunosInativos: inativos.length,
    ticketMedio,
    ltvEstimado,
    meses,
    despesasLancadas: despesasList || []
  };
}

async function salvarFinanceiroConfig(academyId, data) {
  const existente = await orFallback(
    sbFetch('financeiro_config', { query: `academy_id=eq.${encodeURIComponent(academyId)}&limit=1`, single: true }),
    null
  );

  const planosAtuais = normalizarPlanos(existente?.planos_lista, {
    precoMensal: existente?.preco_mensal,
    precoEstudante: existente?.preco_estudante,
    precoPremium: existente?.preco_premium
  });

  const planosNovos = Array.isArray(data.planos)
    ? normalizarPlanos(data.planos, {})
    : planosAtuais;

  const body = {
    academy_id: academyId,
    despesas_mensais: limitarValor(data.despesasMensais, DESPESA_MENSAL_MAX),
    preco_mensal: planosNovos[0]?.preco ?? 120,
    preco_estudante: planosNovos[1]?.preco ?? 90,
    preco_premium: planosNovos[2]?.preco ?? 180,
    planos_lista: planosNovos,
    updated_at: new Date().toISOString()
  };

  if (existente) {
    await sbFetch('financeiro_config', {
      method: 'PATCH',
      query: `academy_id=eq.${encodeURIComponent(academyId)}`,
      body
    });
  } else {
    await sbFetch('financeiro_config', { method: 'POST', body });
  }
  return getFinanceiroResumo(academyId);
}

function calcularVencimentoAluno(member, planos = []) {
  const bruto = member && (member.planEndDate || member.vencimento || member.data_vencimento);
  if (bruto) return String(bruto).slice(0, 10);
  const lista = Array.isArray(planos) ? planos : [];
  const nomePlano = String((member && member.plan) || '').trim().toLowerCase();
  const planoObj = lista.find(p => String(p.nome || '').trim().toLowerCase() === nomePlano) || lista[0];
  const dias = Math.max(1, Number(planoObj?.dias || 30));
  const baseSrc = member && (member.createdAt || member.created_at);
  const base = baseSrc ? new Date(baseSrc) : new Date();
  if (Number.isNaN(base.getTime())) return diaLocal(new Date().toISOString());
  base.setDate(base.getDate() + dias);
  return base.toISOString().slice(0, 10);
}

async function getPerfilAluno(academyId, memberId) {
  const member = await getMemberById(memberId);
  if (!member || String(member.academyId) !== String(academyId)) return null;
  const configRow = await orFallback(
    sbFetch('financeiro_config', { query: `academy_id=eq.${encodeURIComponent(academyId)}&limit=1`, single: true }),
    null
  );
  const planos = normalizarPlanos(configRow?.planos_lista, {
    precoMensal: configRow?.preco_mensal,
    precoEstudante: configRow?.preco_estudante,
    precoPremium: configRow?.preco_premium
  });
  const nomePlano = String(member.plan || '').trim().toLowerCase();
  const planoObj = planos.find(p => String(p.nome || '').trim().toLowerCase() === nomePlano) || planos[0];
  const mensalidade = planoObj ? Number(planoObj.preco || 0) : 0;
  const vencimento = calcularVencimentoAluno(member, planos);
  const hoje = diaLocal(new Date().toISOString());
  const diffMs = new Date(`${vencimento}T00:00:00Z`).getTime() - new Date(`${hoje}T00:00:00Z`).getTime();
  const diasRestantes = Math.round(diffMs / 86400000);
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    phone: member.phone || '',
    accessibilityNeeds: member.accessibilityNeeds || 'Nenhuma informada',
    plan: member.plan,
    mensalidade,
    vencimento,
    status: member.status,
    diasRestantes
  };
}

async function updatePerfilAluno(academyId, memberId, payload) {
  const existing = await getMemberById(memberId);
  if (!existing || String(existing.academyId) !== String(academyId)) return null;
  const body = payload && typeof payload === 'object' ? payload : {};
  const patch = { updated_at: new Date().toISOString() };

  // Tipos: nome e acessibilidade são texto; telefone é texto ou número. Objeto/lista = 400 (nunca "[object Object]").
  const ehTexto = (v) => v === undefined || v === null || typeof v === 'string';
  if (!ehTexto(body.name) || !ehTexto(body.accessibilityNeeds)
      || !(ehTexto(body.phone) || typeof body.phone === 'number')) {
    throw erroValidacao('Dados do perfil inválidos: envie nome, telefone e necessidades como texto.');
  }
  const nome = String(body.name || '').trim().slice(0, 120);
  if (nome.length < 2 || nome.length > 120) {
    throw erroValidacao('Informe seu nome completo (2 a 120 caracteres).');
  }
  patch.name = nome;

  const phoneDigits = String(body.phone || '').replace(/\D/g, '');
  if (phoneDigits.length < 10 || phoneDigits.length > 11) {
    throw erroValidacao('Informe um telefone/WhatsApp válido com DDD (10 ou 11 dígitos).');
  }
  patch.phone = phoneDigits;

  patch.accessibility_needs = String(body.accessibilityNeeds || '').trim().slice(0, 200) || 'Nenhuma informada';
  // Prova do consentimento (quando e por quem): o próprio aluno grava o seu.
  Object.assign(patch, montarCamposConsentimento(body, memberId));

  await sbFetch('members', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(memberId)}&academy_id=eq.${encodeURIComponent(academyId)}`,
    single: true,
    body: patch
  });

  await sbFetch('users', {
    method: 'PATCH',
    query: `member_id=eq.${encodeURIComponent(memberId)}&academy_id=eq.${encodeURIComponent(academyId)}`,
    body: { name: nome }
  });

  return getPerfilAluno(academyId, memberId);
}

module.exports = {
  normalizarPlanos,
  listarDespesas,
  inserirDespesa,
  excluirDespesa,
  getFinanceiroResumo,
  ultimoAcessoDosAtivos,
  salvarFinanceiroConfig,
  calcularVencimentoAluno,
  getPerfilAluno,
  updatePerfilAluno
};
