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

async function insertMemberWithLogin(academyId, data, gestorId) {
  const cleanEmail = String(data.email).trim().toLowerCase();
  const senha = String(data.password || '').trim();
  if (senha && senha.length < SENHA_MIN) throw erroValidacao(`A senha do aluno deve ter no mínimo ${SENHA_MIN} caracteres.`);
  exigirConsentimentoAcessibilidade(data.accessibilityNeeds, data.accessibilityConsent);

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
      name: data.name,
      email: cleanEmail,
      phone: data.phone || '',
      plan: data.plan || 'Mensal',
      plan_end_date: data.planEndDate || null,
      status: data.status || 'Ativo',
      accessibility_needs: String(data.accessibilityNeeds || '').trim().slice(0, 200) || 'Nenhuma informada',
      ...lgpd.montarCamposConsentimento(data, gestorId),
      created_at: now
    }
  });

  if (senha) {
    await sbFetch('users', {
      method: 'POST',
      single: true,
      body: {
        id: crypto.randomUUID(),
        name: data.name,
        email: cleanEmail,
        password_hash: await hashPasswordAsync(senha),
        role: 'aluno',
        academy_id: academyId,
        member_id: memberId,
        created_at: now
      }
    });
  }

  return mapMember(row);
}

const VALID_MEMBER_STATUSES = ['Ativo', 'Pendente', 'Inativo'];

const EMAIL_MEMBER_RE = /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@]{2,}$/;

async function updateMember(id, data, gestorId) {
  const existing = await getMemberById(id);
  if (!existing) return null;

  const patch = { updated_at: new Date().toISOString() };
  const userPatch = {};

  if (data.name !== undefined) {
    const nome = String(data.name || '').trim().slice(0, 120);
    if (nome.length < 2) throw erroValidacao('Informe o nome do aluno (mínimo 2 caracteres).');
    patch.name = nome;
    userPatch.name = nome;
  }
  if (data.email !== undefined) {
    const cleanEmail = String(data.email || '').trim().toLowerCase();
    if (!EMAIL_MEMBER_RE.test(cleanEmail)) throw erroValidacao('Informe um e-mail válido.');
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
    }
  }
  // Telefone é opcional no cadastro: "" num aluno que nunca teve telefone não muda nada.
  const foneVazioSemFone = data.phone !== undefined && !String(data.phone ?? '').trim() && !String(existing.phone || '').trim();
  if (data.phone !== undefined && !foneVazioSemFone) {
    const tel = normalizeOptionalPhone(String(data.phone ?? ''), 'Telefone / WhatsApp');
    if (tel.error || !tel.value) {
      throw erroValidacao(tel.error || 'Informe um telefone/WhatsApp válido com DDD (10 ou 11 dígitos).');
    }
    patch.phone = tel.value;
  }
  if (data.accessibilityNeeds !== undefined) {
    exigirConsentimentoAcessibilidade(data.accessibilityNeeds, data.accessibilityConsent);
    patch.accessibility_needs = String(data.accessibilityNeeds || '').trim().slice(0, 200) || 'Nenhuma informada';
    Object.assign(patch, lgpd.montarCamposConsentimento(data, gestorId));
  }
  if (data.status !== undefined) {
    if (!VALID_MEMBER_STATUSES.includes(data.status)) {
      throw erroValidacao(`Situação inválida. Use: ${VALID_MEMBER_STATUSES.join(', ')}.`);
    }
    patch.status = data.status;
  }
  if (data.plan !== undefined) {
    const cleanPlan = String(data.plan || '').trim().slice(0, 80);
    const cfg = await orFallback(
      sbFetch('financeiro_config', { query: `academy_id=eq.${encodeURIComponent(existing.academyId)}&limit=1`, single: true }),
      null
    );
    const planos = normalizarPlanos(cfg?.planos_lista, cfg || {});
    if (!planos.some(p => p.nome === cleanPlan)) {
      throw erroValidacao('Plano inexistente nesta academia.');
    }
    patch.plan = cleanPlan;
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
  if (Object.keys(userPatch).length > 0) {
    linkedUser = await sbFetch('users', {
      query: `member_id=eq.${encodeURIComponent(id)}&academy_id=eq.${encodeURIComponent(existing.academyId)}&limit=1`,
      single: true
    });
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

  try {
    const row = await sbFetch('members', {
      method: 'PATCH',
      query: `id=eq.${encodeURIComponent(id)}`,
      single: true,
      body: patch
    });
    // Senha trocada = credenciais antigas (passkeys WebAuthn) deixam de valer: quem tinha a senha antiga
    // ou um aparelho cadastrado com ela não segue entrando. Só depois de a troca ter sido gravada.
    if (linkedUser && userPatch.password_hash) await lgpd.apagarBiometriasDosUsuarios([linkedUser]);
    return mapMember(row);
  } catch (err) {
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
