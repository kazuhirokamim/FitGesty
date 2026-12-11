/*
  =============================================================================
  FitGesty — Escrita de alunos (members + login do aluno em users)
  insertMemberWithLogin / updateMember. Extraído de db.js (teto de 700 linhas por arquivo).
  db.js reexporta as duas funções: a superfície pública não muda.
  =============================================================================
*/

const crypto = require('node:crypto');
const { normalizeOptionalPhone } = require('./captacao-validation');
const {
  SENHA_MIN, hashPasswordAsync, sbFetch, orFallback, erroValidacao, MSG_EMAIL_INDISPONIVEL
} = require('./db-core');
const { mapMember, getMemberById } = require('./db-membros');
const financeiro = require('./db-financeiro');
const lgpd = require('./db-lgpd');

const { normalizarPlanos } = financeiro;
const { exigirConsentimentoAcessibilidade } = lgpd;

// Usuário (qualquer papel) dono do e-mail; só o que a escrita de alunos precisa.
async function getUserByEmail(email) {
  const clean = encodeURIComponent(String(email).trim().toLowerCase());
  const row = await sbFetch('users', { query: `email=eq.${clean}&limit=1`, single: true });
  const u = Array.isArray(row) ? row[0] : row;
  return u ? { id: u.id, memberId: u.member_id || null } : null;
}

const VALID_MEMBER_STATUSES = ['Ativo', 'Pendente', 'Inativo'];

const EMAIL_MEMBER_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@]{2,}$/;

// ── Validações compartilhadas entre o cadastro (POST) e a edição (PUT) de alunos ──────────────
function validarEmailAluno(raw) {
  const cleanEmail = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!EMAIL_MEMBER_RE.test(cleanEmail)) throw erroValidacao('Informe um e-mail válido.');
  return cleanEmail;
}

// Campos de texto opcionais (senha, necessidades de acessibilidade, vencimento): objeto/lista/número = 400, em vez
// de String() virar "[object Object]" e ser gravado.
function exigirTextoOpcional(valor, rotulo) {
  if (valor !== undefined && valor !== null && typeof valor !== 'string') {
    throw erroValidacao(`${rotulo} deve ser texto.`);
  }
}
function exigirTextosDoAluno(data) {
  exigirTextoOpcional(data.password, 'A senha');
  exigirTextoOpcional(data.accessibilityNeeds, 'As necessidades de acessibilidade');
  exigirTextoOpcional(data.planEndDate, 'A data de vencimento');
}

const NOME_MAX = 120;
// Nome do aluno: texto, 2 a 120 caracteres (mesma regra no POST e no PUT; objeto/numero/gigante = 400).
function validarNomeAluno(raw) {
  const nome = typeof raw === 'string' ? raw.trim() : '';
  if (nome.length < 2) throw erroValidacao('Informe o nome do aluno (mínimo 2 caracteres).');
  if (nome.length > NOME_MAX) throw erroValidacao(`O nome do aluno deve ter no máximo ${NOME_MAX} caracteres.`);
  return nome;
}

function validarStatusAluno(status) {
  if (!VALID_MEMBER_STATUSES.includes(status)) {
    throw erroValidacao(`Situação inválida. Use: ${VALID_MEMBER_STATUSES.join(', ')}.`);
  }
  return status;
}

// Telefone informado (não vazio) tem de ser texto com DDD + 10/11 dígitos; devolve só os dígitos.
function validarTelefoneAluno(raw) {
  const tel = typeof raw === 'string' ? normalizeOptionalPhone(raw, 'Telefone / WhatsApp') : { error: 'Telefone / WhatsApp deve ser texto.' };
  if (tel.error || !tel.value) {
    throw erroValidacao(tel.error || 'Informe um telefone/WhatsApp válido com DDD (10 ou 11 dígitos).');
  }
  return tel.value;
}

async function validarPlanoAluno(academyId, plan) {
  const cleanPlan = typeof plan === 'string' ? plan.trim().slice(0, 80) : '';
  const cfg = await orFallback(
    sbFetch('financeiro_config', { query: `academy_id=eq.${encodeURIComponent(academyId)}&limit=1`, single: true }),
    null
  );
  const planos = normalizarPlanos(cfg?.planos_lista, cfg || {});
  if (!planos.some(p => p.nome === cleanPlan)) throw erroValidacao('Plano inexistente nesta academia.');
  return cleanPlan;
}

async function insertMemberWithLogin(academyId, data, gestorId) {
  const nome = validarNomeAluno(data.name);
  const cleanEmail = validarEmailAluno(data.email);
  exigirTextosDoAluno(data);
  const senha = String(data.password || '').trim();
  if (senha && senha.length < SENHA_MIN) throw erroValidacao(`A senha do aluno deve ter no mínimo ${SENHA_MIN} caracteres.`);
  exigirConsentimentoAcessibilidade(data.accessibilityNeeds, data.accessibilityConsent);
  // Campos opcionais: ausente/vazio usa o padrão; informado passa pela mesma validação do PUT.
  const informado = (v) => v !== undefined && v !== null && !(typeof v === 'string' && !v.trim());
  const status = informado(data.status) ? validarStatusAluno(data.status) : 'Ativo';
  const phone = informado(data.phone) ? validarTelefoneAluno(data.phone) : '';
  const plan = informado(data.plan) ? await validarPlanoAluno(academyId, data.plan) : 'Mensal';

  const dup = await sbFetch('members', {
    query: `academy_id=eq.${encodeURIComponent(academyId)}&email=eq.${encodeURIComponent(cleanEmail)}&limit=1`,
    single: true
  });
  if (dup || await getUserByEmail(cleanEmail)) {
    throw Object.assign(new Error(MSG_EMAIL_INDISPONIVEL), { statusCode: 409 });
  }

  const memberId = crypto.randomUUID();
  const now = new Date().toISOString();

  const row = await sbFetch('members', {
    method: 'POST',
    single: true,
    body: {
      id: memberId,
      academy_id: academyId,
      name: nome,
      email: cleanEmail,
      phone,
      plan,
      plan_end_date: data.planEndDate || null,
      status,
      accessibility_needs: String(data.accessibilityNeeds || '').trim().slice(0, 200) || 'Nenhuma informada',
      ...lgpd.montarCamposConsentimento(data, gestorId),
      created_at: now
    }
  });

  if (senha) {
    try {
      await sbFetch('users', {
        method: 'POST',
        single: true,
        body: {
          id: crypto.randomUUID(),
          name: nome,
          email: cleanEmail,
          password_hash: await hashPasswordAsync(senha),
          role: 'aluno',
          academy_id: academyId,
          member_id: memberId,
          created_at: now
        }
      });
    } catch (err) {
      // Compensação: sem o login, o aluno ficaria órfão e o e-mail travaria a repetição com 409.
      await sbFetch('members', { method: 'DELETE', query: `id=eq.${encodeURIComponent(memberId)}` }).catch(() => {});
      throw err;
    }
  }

  return mapMember(row);
}

async function updateMember(id, data, gestorId) {
  const existing = await getMemberById(id);
  if (!existing) return null;

  exigirTextosDoAluno(data);
  const patch = { updated_at: new Date().toISOString() };
  const userPatch = {};
  let emailParaReconciliar = null; // e-mail igual ao de members: users pode ter ficado para tras (falha antiga)

  if (data.name !== undefined) {
    const nome = validarNomeAluno(data.name);
    patch.name = nome;
    userPatch.name = nome;
  }
  if (data.email !== undefined) {
    const cleanEmail = validarEmailAluno(data.email);
    if (cleanEmail !== String(existing.email || '').trim().toLowerCase()) {
      const dupMember = await sbFetch('members', {
        query: `academy_id=eq.${encodeURIComponent(existing.academyId)}&email=eq.${encodeURIComponent(cleanEmail)}&limit=1`,
        single: true
      });
      if (dupMember && String(dupMember.id) !== String(id)) {
        throw Object.assign(new Error(MSG_EMAIL_INDISPONIVEL), { statusCode: 409 });
      }
      const dupUser = await getUserByEmail(cleanEmail);
      if (dupUser && String(dupUser.memberId || '') !== String(id)) {
        throw Object.assign(new Error(MSG_EMAIL_INDISPONIVEL), { statusCode: 409 });
      }
      patch.email = cleanEmail;
      userPatch.email = cleanEmail;
    } else {
      emailParaReconciliar = cleanEmail;
    }
  }
  // Telefone é opcional no cadastro: "" num aluno que nunca teve telefone não muda nada.
  const foneVazio = data.phone === null || (typeof data.phone === 'string' && !data.phone.trim());
  const foneVazioSemFone = foneVazio && !String(existing.phone || '').trim();
  if (data.phone !== undefined && !foneVazioSemFone) {
    patch.phone = validarTelefoneAluno(data.phone);
  }
  if (data.accessibilityNeeds !== undefined) {
    exigirConsentimentoAcessibilidade(data.accessibilityNeeds, data.accessibilityConsent);
    patch.accessibility_needs = String(data.accessibilityNeeds || '').trim().slice(0, 200) || 'Nenhuma informada';
    Object.assign(patch, lgpd.montarCamposConsentimento(data, gestorId));
  }
  if (data.status !== undefined) {
    patch.status = validarStatusAluno(data.status);
  }
  if (data.plan !== undefined) {
    patch.plan = await validarPlanoAluno(existing.academyId, data.plan);
  }
  if (data.planEndDate !== undefined) patch.plan_end_date = data.planEndDate || null;

  if (data.password !== undefined && String(data.password) !== '') {
    const cleanPass = String(data.password).trim();
    if (cleanPass.length < SENHA_MIN) {
      throw erroValidacao(`A nova senha deve ter no mínimo ${SENHA_MIN} caracteres.`);
    }
    userPatch.password_hash = await hashPasswordAsync(cleanPass);
  }

  let linkedUser = null;
  let prevUserSnapshot = null;
  let createdUser = null;
  if (Object.keys(userPatch).length > 0 || emailParaReconciliar) {
    linkedUser = await sbFetch('users', {
      query: `member_id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(existing.academyId)}&limit=1`,
      single: true
    });
    if (linkedUser && emailParaReconciliar && !userPatch.email
        && String(linkedUser.email || '').trim().toLowerCase() !== emailParaReconciliar) {
      const dono = await getUserByEmail(emailParaReconciliar);
      if (dono && String(dono.id) !== String(linkedUser.id)) {
        throw Object.assign(new Error(MSG_EMAIL_INDISPONIVEL), { statusCode: 409 });
      }
      userPatch.email = emailParaReconciliar;
    }
    if (linkedUser && Object.keys(userPatch).length === 0) {
      linkedUser = null; // nada a gravar em users
    }
    if (linkedUser) {
      prevUserSnapshot = {
        name: linkedUser.name,
        email: linkedUser.email,
        password_hash: linkedUser.password_hash
      };
      await sbFetch('users', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(linkedUser.id)}`,
        single: true,
        body: userPatch
      });
    } else if (userPatch.password_hash) {
      // Aluno cadastrado sem senha (sem login): definir a senha cria o acesso, como no POST. Nunca
      // responde 200 descartando a senha.
      const loginEmail = String(userPatch.email || existing.email || '').trim().toLowerCase();
      if (await getUserByEmail(loginEmail)) {
        throw Object.assign(new Error(MSG_EMAIL_INDISPONIVEL), { statusCode: 409 });
      }
      createdUser = await sbFetch('users', {
        method: 'POST',
        single: true,
        body: {
          id: crypto.randomUUID(),
          name: userPatch.name || existing.name,
          email: loginEmail,
          password_hash: userPatch.password_hash,
          role: 'aluno',
          academy_id: existing.academyId,
          member_id: id,
          created_at: new Date().toISOString()
        }
      });
    }
  }

  // Snapshot de members só quando há passo posterior que pode falhar (apagar passkeys): permite desfazer tudo.
  let membroAntes = null;
  let membroGravado = false;
  if (linkedUser && userPatch.password_hash) {
    membroAntes = await sbFetch('members', { query: `id=eq.${encodeURIComponent(id)}&limit=1`, single: true });
  }

  try {
    const row = await sbFetch('members', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      single: true,
      body: patch
    });
    membroGravado = true;
    // Senha trocada = credenciais antigas (passkeys WebAuthn) deixam de valer: quem tinha a senha antiga
    // ou um aparelho cadastrado com ela não segue entrando. Só depois de a troca ter sido gravada.
    if (linkedUser && userPatch.password_hash) await lgpd.apagarBiometriasDosUsuarios([linkedUser]);
    return mapMember(row);
  } catch (err) {
    if (membroGravado && membroAntes) {
      // Falha depois de gravar members (ex.: ao apagar as passkeys): devolve members ao estado anterior,
      // junto com users abaixo, para a operação ser repetível sem deixar e-mail/nome divergentes.
      const volta = {};
      for (const k of Object.keys(patch)) volta[k] = membroAntes[k] === undefined ? null : membroAntes[k];
      await sbFetch('members', {
        method: 'PATCH', query: `id=eq.${encodeURIComponent(id)}`, single: true, body: volta
      }).catch(() => {});
    }
    if (linkedUser && prevUserSnapshot) {
      await sbFetch('users', {
        method: 'PATCH',
        query: `id=eq.${encodeURIComponent(linkedUser.id)}`,
        single: true,
        body: prevUserSnapshot
      }).catch(() => {});
    }
    if (createdUser) {
      await sbFetch('users', { method: 'DELETE', query: `id=eq.${encodeURIComponent(createdUser.id)}` }).catch(() => {});
    }
    throw err;
  }
}

module.exports = { insertMemberWithLogin, updateMember };
