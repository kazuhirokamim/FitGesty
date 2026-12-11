/*
  =============================================================================
  FitGesty — Camada de Persistência Cloud Multi-Tenant (Supabase PostgreSQL)
  Hierarquia SaaS: Super Admin (Dono do Software) -> Admin (Academia) -> Aluno
  =============================================================================
*/

const crypto = require('node:crypto');
const {
  SUPABASE_URL, SUPABASE_KEY, LOCAL_DB, TZ_APP, SENHA_MIN, upgradeLegacyPassword,
  hashPassword, hashPasswordAsync, verifyPassword, sbFetch, isInvalidUuid, colAusente, orFallback, erroValidacao
} = require('./db-core');
const { getMembers, getMemberById } = require('./db-membros');
const { insertMemberWithLogin, updateMember } = require('./db-membros-escrita');
const presenca = require('./db-presenca');
const financeiro = require('./db-financeiro');
const treinos = require('./db-treinos');
const leads = require('./db-leads');
const lgpd = require('./db-lgpd');

const {
  isPlanoVencido, temEntradaAberta, registrarEntradaApp, registrarPresencaBiometrica,
  registrarSaidaCatraca, getStatusPresenca, getEstatisticasCatraca
} = presenca;
const {
  listarDespesas, inserirDespesa, excluirDespesa, getFinanceiroResumo,
  salvarFinanceiroConfig, calcularVencimentoAluno, getPerfilAluno
} = financeiro;
const { deleteAcademy, deleteMember } = lgpd;
const updatePerfilAluno = lgpd.comConsentimentoAcessibilidade(financeiro.updatePerfilAluno);
const {
  registrarTreino, getTreinosAluno, getTreinosAcademia, getResumoAluno,
  getFichasAluno, salvarFichasAluno
} = treinos;
const {
  insertLead, getPlataformaValor, setPlataformaValor, insertPedidoPrivacidade,
  getPedidosPrivacidade, updatePedidoPrivacidadeStatus, deletePedidoPrivacidade,
  deleteLead, deleteStudentLead, getLeads, updateLeadStatus,
  searchActiveProAcademiesByCity, insertStudentLead, getStudentLeadsByAcademy,
  updateStudentLeadStatus
} = leads;

function mapUser(row) {
  if (Array.isArray(row)) row = row[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash || row.password || null,
    role: row.role,
    academyId: row.academy_id || null,
    memberId: row.member_id || null,
    createdAt: row.created_at
  };
}

function mapEquipamento(row) {
  if (!row) return null;
  return {
    id: row.id,
    academyId: row.academy_id,
    name: row.nome,
    category: row.categoria,
    quantity: Number(row.quantidade || 1),
    status: row.situacao,
    notes: row.observacao || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at
  };
}

function mapAnnouncement(row) {
  if (!row) return null;
  return {
    id: row.id,
    academyId: row.academy_id,
    title: row.title,
    audience: row.audience,
    message: row.message,
    createdAt: row.created_at
  };
}

// ── INICIALIZAÇÃO DO LOGIN MESTRE (SUPER ADMIN) ───────────────────────────
async function initDb() {
  if (LOCAL_DB) console.warn('⚠ MODO BANCO LOCAL (db.json) — não usar em produção');
  else if (!SUPABASE_URL || !SUPABASE_KEY) return;
  // Nunca há superadmin com senha fixa no código: só nasce com e-mail e senha vindos do ambiente.
  const masterEmail = (process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const masterPass = (process.env.SUPER_ADMIN_PASSWORD || '').trim();
  if (!masterEmail || !masterPass) {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[SEGURANÇA] SUPER_ADMIN_EMAIL/SUPER_ADMIN_PASSWORD ausentes: nenhum superadmin foi criado. Defina as duas variáveis para ter o Login Mestre.');
    }
    return;
  }

  try {
    const existingMaster = await getUserByEmail(masterEmail);
    if (!existingMaster) {
      await sbFetch('users', {
        method: 'POST',
        single: true,
        body: {
          id: crypto.randomUUID(),
          name: 'Dono FitGesty (Login Mestre)',
          email: masterEmail,
          password_hash: await hashPasswordAsync(masterPass),
          role: 'superadmin',
          created_at: new Date().toISOString()
        }
      });
    }
  } catch (err) {
    console.error('Erro ao inicializar Login Mestre:', err.message);
  }
}

// ── GESTÃO DE ACADEMIAS CLIENTES & ADMINS (EXCLUSIVO LOGIN MESTRE) ────────
async function getAcademies() {
  return (await sbFetch('academies', { query: 'order=created_at.desc' })) || [];
}

async function getAcademyById(id) {
  if (!id) return null;
  try {
    return await sbFetch('academies', { query: `id=eq.${encodeURIComponent(id)}&limit=1`, single: true });
  } catch (err) {
    if (isInvalidUuid(err)) return null;
    throw err;
  }
}

async function createAcademyWithAdmin({ academyName, ownerName, ownerEmail, ownerPhone, password, plan = 'Pro', cidade, uf }) {
  const cleanEmail = String(ownerEmail).trim().toLowerCase();
  const cleanPassword = String(password).trim();
  const academyId = crypto.randomUUID();
  const now = new Date().toISOString();

  const existingUser = await getUserByEmail(cleanEmail);
  const existingAcad = await sbFetch('academies', {
    query: `owner_email=eq.${encodeURIComponent(cleanEmail)}&limit=1`,
    single: true
  });
  if (existingUser || existingAcad) {
    throw Object.assign(new Error('Já existe uma academia ou usuário cadastrado com este e-mail.'), { statusCode: 409 });
  }

  const academyBody = {
    id: academyId,
    name: String(academyName).trim(),
    owner_name: String(ownerName).trim(),
    owner_email: cleanEmail,
    owner_phone: ownerPhone ? String(ownerPhone).trim() : null,
    plan,
    status: 'Ativa',
    created_at: now
  };
  if (cidade !== undefined) academyBody.cidade = cidade ? String(cidade).trim().slice(0, 80) : null;
  if (uf !== undefined) academyBody.uf = uf ? String(uf).trim().toUpperCase().slice(0, 2) : null;

  let academy;
  try {
    academy = await sbFetch('academies', { method: 'POST', single: true, body: academyBody });
  } catch (err) {
    if (!colAusente(err, 'owner_phone')) throw err;
    const { owner_phone: _ignored, ...semFone } = academyBody;
    academy = await sbFetch('academies', { method: 'POST', single: true, body: semFone });
  }

  try {
    await sbFetch('users', {
      method: 'POST',
      single: true,
      body: {
        id: crypto.randomUUID(),
        name: String(ownerName).trim(),
        email: cleanEmail,
        password_hash: await hashPasswordAsync(cleanPassword),
        role: 'admin',
        academy_id: academyId,
        created_at: now
      }
    });
  } catch (err) {
    await sbFetch('academies', { method: 'DELETE', query: `id=eq.${encodeURIComponent(academyId)}` });
    throw new Error(`Falha ao criar login do gestor no Supabase: ${err.message}`);
  }

  return academy;
}

async function upsertAcademyAdmin({ academyId, name, email, password }) {
  const cleanEmail = String(email).trim().toLowerCase();
  const cleanPass = String(password).trim();
  const existing = await getUserByEmail(cleanEmail);

  if (existing) {
    const atualizado = await sbFetch('users', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(existing.id)}`,
      single: true,
      body: {
        name: String(name || existing.name).trim(),
        password_hash: await hashPasswordAsync(cleanPass),
        role: 'admin',
        academy_id: academyId || existing.academyId
      }
    });
    await lgpd.apagarBiometriasDosUsuarios([existing]); // senha redefinida: passkeys antigas deixam de valer
    return atualizado;
  }

  return sbFetch('users', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      name: String(name).trim(),
      email: cleanEmail,
      password_hash: await hashPasswordAsync(cleanPass),
      role: 'admin',
      academy_id: academyId,
      created_at: new Date().toISOString()
    }
  });
}

async function updateAcademy(id, data = {}) {
  const patch = {};
  if (data.plan !== undefined) patch.plan = data.plan;
  if (data.status !== undefined) patch.status = data.status;
  if (data.cidade !== undefined) patch.cidade = data.cidade ? String(data.cidade).trim().slice(0, 80) : null;
  if (data.uf !== undefined) patch.uf = data.uf ? String(data.uf).trim().toUpperCase().slice(0, 2) : null;
  if (data.ownerPhone !== undefined) patch.owner_phone = data.ownerPhone ? String(data.ownerPhone).trim() : null;
  try {
    return await sbFetch('academies', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      single: true,
      body: patch
    });
  } catch (err) {
    if (isInvalidUuid(err)) return null;
    if (colAusente(err, 'owner_phone')) {
      const { owner_phone: _ignored, ...semFone } = patch;
      if (!Object.keys(semFone).length) return getAcademyById(id);
      return await sbFetch('academies', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(id)}`,
        single: true,
        body: semFone
      });
    }
    throw err;
  }
}

async function updateAcademyStatus(id, status) {
  return updateAcademy(id, { status });
}

// ── USUÁRIOS & BIOMETRIA ──────────────────────────────────────────────────
async function getUserByEmail(email) {
  const clean = encodeURIComponent(String(email).trim().toLowerCase());
  const row = await sbFetch('users', { query: `email=eq.${clean}&limit=1`, single: true });
  return mapUser(row);
}

async function getUsersByEmail(email) {
  const clean = encodeURIComponent(String(email).trim().toLowerCase());
  const rows = await sbFetch('users', { query: `email=eq.${clean}` });
  return (rows || []).map(mapUser);
}

async function getUserById(id) {
  const row = await sbFetch('users', { query: `id=eq.${encodeURIComponent(id)}&limit=1`, single: true });
  return mapUser(row);
}

// ── MEMBERS: leitura em db-membros.js, escrita em db-membros-escrita.js ───────

// ── EQUIPAMENTOS & RESERVAS (ISOLADOS POR ACADEMIA) ───────────────────────
const EQUIP_SITUACOES = ['Operacional', 'Em manutenção', 'Quebrado', 'Fora de uso'];
const EQUIP_CATEGORIAS = ['Musculação', 'Cardio', 'Funcional', 'Outro'];

async function getEquipamentos(academyId) {
  if (!academyId || !String(academyId).trim()) return [];
  const rows = await sbFetch('equipamentos', { query: `academy_id=eq.${encodeURIComponent(academyId)}&order=created_at.desc` });
  return (rows || []).map(mapEquipamento);
}

async function insertEquipamento(academyId, data) {
  const nome = String(data.name || '').trim();
  if (!nome) throw erroValidacao('Informe o nome do equipamento.');
  const situacao = EQUIP_SITUACOES.includes(data.status) ? data.status : 'Operacional';
  const categoria = EQUIP_CATEGORIAS.includes(data.category) ? data.category : 'Outro';
  const quantidade = Math.max(1, Math.min(500, Math.round(Number(data.quantity) || 1)));

  const row = await sbFetch('equipamentos', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      academy_id: academyId,
      nome,
      categoria,
      quantidade,
      situacao,
      observacao: String(data.notes || '').trim().slice(0, 300),
      created_at: new Date().toISOString()
    }
  });
  return mapEquipamento(row);
}

async function updateEquipamento(academyId, id, data) {
  const patch = { updated_at: new Date().toISOString() };
  if (data.status !== undefined) {
    if (!EQUIP_SITUACOES.includes(data.status)) throw erroValidacao('Situação inválida.');
    patch.situacao = data.status;
  }
  if (data.quantity !== undefined) {
    patch.quantidade = Math.max(1, Math.min(500, Math.round(Number(data.quantity) || 1)));
  }
  if (data.notes !== undefined) patch.observacao = String(data.notes).trim().slice(0, 300);
  const row = await sbFetch('equipamentos', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`,
    single: true,
    body: patch
  });
  return mapEquipamento(row);
}

async function deleteEquipamento(academyId, id) {
  await sbFetch('equipamentos', {
    method: 'DELETE',
    query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`
  });
  return { id };
}

async function getAnnouncements(academyId) {
  if (!academyId || !String(academyId).trim()) return []; // tenant obrigatório: sem academia, nada é lido
  const q = `academy_id=eq.${encodeURIComponent(academyId)}&order=created_at.desc`;
  const rows = await sbFetch('announcements', { query: q });
  return (rows || []).map(mapAnnouncement);
}

// Campos de texto opcionais: objeto/lista/número = 400 (em vez de virar "[object Object]" gravado).
function exigirTextos(data, campos) {
  for (const [campo, rotulo] of campos) {
    const v = data[campo];
    if (v !== undefined && v !== null && typeof v !== 'string') throw erroValidacao(`${rotulo} deve ser texto.`);
  }
}

async function insertAnnouncement(academyId, data) {
  exigirTextos(data, [['title', 'O título'], ['audience', 'O público'], ['message', 'A mensagem']]);
  const row = await sbFetch('announcements', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      academy_id: academyId,
      title: data.title,
      audience: data.audience || 'Todos',
      message: data.message,
      created_at: new Date().toISOString()
    }
  });
  return mapAnnouncement(row);
}

async function deleteAnnouncement(academyId, id) {
  await sbFetch('announcements', { method: 'DELETE', query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}` });
  return { id };
}

// ── TAREFAS OPERACIONAIS (HOJE) ───────────────────────────────────────────
async function getTasks(academyId) {
  if (!academyId || !String(academyId).trim()) return []; // tenant obrigatório: sem academia, nada é lido
  const q = `academy_id=eq.${encodeURIComponent(academyId)}&order=created_at.desc`;
  return (await orFallback(sbFetch('tasks', { query: q }), [])) || [];
}

async function insertTask(academyId, data) {
  exigirTextos(data, [['title', 'O título'], ['responsible', 'O responsável'], ['priority', 'A prioridade'],
    ['status', 'A situação'], ['dueDate', 'O prazo']]);
  return await sbFetch('tasks', {
    method: 'POST',
    single: true,
    body: {
      id: crypto.randomUUID(),
      academy_id: academyId,
      title: String(data.title || '').trim(),
      responsible: String(data.responsible || '').trim(),
      priority: data.priority || 'Média',
      status: data.status || 'Pendente',
      due_date: data.dueDate || null,
      created_at: new Date().toISOString()
    }
  });
}

async function updateTask(academyId, id, data) {
  const patch = {};
  if (data.status !== undefined) patch.status = data.status;
  return await sbFetch('tasks', {
    method: 'PATCH',
    query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}`,
    single: true,
    body: patch
  });
}

async function deleteTask(academyId, id) {
  await sbFetch('tasks', { method: 'DELETE', query: `id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(academyId)}` });
  return { id };
}

async function buildDashboard(academyId) {
  const [members, equipamentos, tasks, presenca] = await Promise.all([
    getMembers(academyId),
    orFallback(getEquipamentos(academyId), []),
    orFallback(getTasks(academyId), []),
    getStatusPresenca(academyId)
  ]);
  const activeMembers = members.filter(m => m.status === 'Ativo').length;
  const equipamentosAtencao = equipamentos.filter(e => e.status !== 'Operacional').length;
  const pendingTasks = tasks.filter(t => t.status !== 'Concluída').length;
  const accessibilityNotes = members.filter(
    m => m.accessibilityNeeds && m.accessibilityNeeds !== 'Nenhuma informada' && m.accessibilityNeeds !== ''
  ).length;

  return {
    activeMembers,
    totalEquipamentos: equipamentos.length,
    equipamentosAtencao,
    pendingTasks,
    accessibilityNotes,
    presentesNaAcademia: presenca.totalPresentes
  };
}

module.exports = {
  initDb,
  SENHA_MIN,
  upgradeLegacyPassword,
  sbFetch,
  orFallback,
  mapUser,
  TZ_APP,
  getFichasAluno,
  salvarFichasAluno,
  hashPassword,
  verifyPassword,
  getAcademies,
  getAcademyById,
  createAcademyWithAdmin,
  upsertAcademyAdmin,
  updateAcademy,
  updateAcademyStatus,
  deleteAcademy,
  deleteLead,
  deleteStudentLead,
  insertPedidoPrivacidade,
  getPedidosPrivacidade,
  updatePedidoPrivacidadeStatus,
  deletePedidoPrivacidade,
  getPlataformaValor,
  setPlataformaValor,
  searchActiveProAcademiesByCity,
  insertStudentLead,
  getStudentLeadsByAcademy,
  updateStudentLeadStatus,
  getUserByEmail,
  getUsersByEmail,
  getUserById,
  getMembers,
  getMemberById,
  insertMemberWithLogin,
  updateMember,
  deleteMember,
  getEquipamentos,
  insertEquipamento,
  updateEquipamento,
  deleteEquipamento,
  getAnnouncements,
  insertAnnouncement,
  deleteAnnouncement,
  getTasks,
  insertTask,
  updateTask,
  deleteTask,
  isPlanoVencido,
  temEntradaAberta,
  registrarEntradaApp,
  registrarPresencaBiometrica,
  registrarSaidaCatraca,
  getStatusPresenca,
  getEstatisticasCatraca,
  listarDespesas,
  inserirDespesa,
  excluirDespesa,
  getFinanceiroResumo,
  salvarFinanceiroConfig,
  calcularVencimentoAluno,
  getPerfilAluno,
  updatePerfilAluno,
  registrarTreino,
  getTreinosAluno,
  getTreinosAcademia,
  getResumoAluno,
  buildDashboard,
  insertLead,
  getLeads,
  updateLeadStatus
};
