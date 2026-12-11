/*
  =============================================================================
  FitGestão — Módulo de Autenticação JWT Nativo (Zero-Dependency)
  Assinatura e verificação via HMAC-SHA256 utilizando apenas node:crypto.
  =============================================================================
*/

const crypto = require('node:crypto');

// Sem segredo padrão no código: quem lê o repositório conseguiria forjar tokens de superadmin.
// - Produção (NODE_ENV=production) SEM JWT_SECRET: o servidor recusa iniciar (um segredo aleatório
//   por processo derrubaria todas as sessões a cada reinício e mascararia a falta de configuração).
// - Desenvolvimento/teste: segredo aleatório por processo, com aviso (sessões caem ao reiniciar).
const JWT_SECRET_MIN_PROD = 32;

function resolveJwtSecret(env = process.env) {
  // Mantém o valor exatamente como configurado (não faz trim) para não invalidar tokens já emitidos.
  if (typeof env.JWT_SECRET === 'string' && env.JWT_SECRET.trim()) {
    // Em produção um segredo curto é adivinhável por força bruta offline e permite forjar token de superadmin.
    if (env.NODE_ENV === 'production' && env.JWT_SECRET.length < JWT_SECRET_MIN_PROD) {
      throw new Error(
        `[SEGURANÇA] JWT_SECRET muito curto em NODE_ENV=production (${env.JWT_SECRET.length} caracteres). ` +
        `Use uma string aleatória com no mínimo ${JWT_SECRET_MIN_PROD} caracteres e reinicie o servidor.`
      );
    }
    return env.JWT_SECRET;
  }
  if (env.NODE_ENV === 'production') {
    throw new Error(
      '[SEGURANÇA] JWT_SECRET não definido em NODE_ENV=production. ' +
      'Defina a variável de ambiente JWT_SECRET (string aleatória com 32+ caracteres) e reinicie o servidor.'
    );
  }
  if (env.NODE_ENV !== 'test') {
    console.warn('[SEGURANÇA] JWT_SECRET não definido: usando segredo aleatório deste processo (somente desenvolvimento).');
  }
  return crypto.randomBytes(48).toString('hex');
}

const JWT_SECRET = resolveJwtSecret();
const DEFAULT_EXP_SECONDS = 24 * 60 * 60; // 24 horas

// ── REVOGAÇÃO DE TOKENS (logout real) ─────────────────────────────────────
// Denylist em memória: jti -> exp (segundos). A entrada some quando o token expiraria de qualquer forma.
// Limitação conhecida: some ao reiniciar o processo e não é compartilhada entre instâncias.
// Limite de tamanho: ao encher, primeiro descarta as vencidas; se ainda assim cheio, solta a mais antiga
// inserida (a primeira do Map). Soltar uma entrada ainda válida não pode "desrevogar" o token dela: por isso
// a validade dela vira uma MARCA D'ÁGUA (fail-closed): todo token com exp <= marca é recusado, pois sua
// revogação deixou de ser verificável. Custo: sessões mais antigas que a entrada solta precisam logar de novo.
// A marca vence sozinha (token com exp no passado já é recusado por expirar). Evita crescimento sem fim da memória.
const MAX_REVOKED = 50000;
const revokedJti = new Map();
let revokedAteExp = 0; // marca d'água em segundos (mesma unidade do exp do JWT)

function purgeRevoked(nowSec = Math.floor(Date.now() / 1000)) {
  for (const [jti, exp] of revokedJti) if (exp <= nowSec) revokedJti.delete(jti);
}

function revokedCount() {
  return revokedJti.size;
}
setInterval(purgeRevoked, 5 * 60 * 1000).unref();

function base64UrlEncode(str) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) {
    base64 += '=';
  }
  return Buffer.from(base64, 'base64').toString('utf-8');
}

function sign(headerStr, payloadStr, secret = JWT_SECRET) {
  const data = `${headerStr}.${payloadStr}`;
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(data);
  return hmac.digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

// Impressão digital da senha (não reversível, 64 bits): vai no JWT como `pv`. Trocou a senha, mudou o hash,
// mudou o `pv`: os tokens antigos deixam de bater e a sessão cai, sem coluna nova no banco.
function passwordFingerprint(passwordHash) {
  if (!passwordHash) return undefined;
  return crypto.createHash('sha256').update(`pv1:${passwordHash}`).digest('hex').slice(0, 16);
}

// Impressão digital da credencial do Login Mestre (SUPER_ADMIN_EMAIL + SUPER_ADMIN_PASSWORD do ambiente).
// HMAC com o segredo do servidor: quem tem só o JWT não consegue testar senhas offline contra o `pv`.
// Sem as duas variáveis devolve undefined (o Login Mestre está desativado).
function superadminFingerprint(env = process.env) {
  const email = String(env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const senha = String(env.SUPER_ADMIN_PASSWORD || '').trim();
  if (!email || !senha) return undefined;
  return crypto.createHmac('sha256', JWT_SECRET).update(`pv-sa1:${email}\n${senha}`).digest('hex').slice(0, 16);
}

function generateToken(payload, expiresInSeconds = DEFAULT_EXP_SECONDS) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  // jti único por token: permite revogá-lo no logout sem invalidar as demais sessões do usuário.
  const fullPayload = { ...payload, jti: crypto.randomUUID(), exp };

  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(fullPayload));
  const signature = sign(encodedHeader, encodedPayload);

  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

function verifyToken(token, secret = JWT_SECRET) {
  if (!token || typeof token !== 'string') return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  const expectedSignature = sign(headerB64, payloadB64, secret);

  const sigBuffer = Buffer.from(signatureB64);
  const expBuffer = Buffer.from(expectedSignature);

  if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) {
    return null;
  }

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null; // Token expirado
    }
    if (payload.jti && revokedJti.has(payload.jti)) {
      return null; // Token revogado (logout)
    }
    // Denylist saturada já soltou revogações com validade até esta marca: não dá para provar que este
    // token não foi revogado, então é recusado (fail-closed).
    if (revokedAteExp && payload.exp && payload.exp <= revokedAteExp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

// Revoga o token (assinatura válida exigida). Devolve true se passou a constar na denylist.
function revokeToken(token) {
  const payload = verifyToken(token);
  if (!payload || !payload.jti) return false;
  if (revokedJti.size >= MAX_REVOKED && !revokedJti.has(payload.jti)) {
    purgeRevoked();
    if (revokedJti.size >= MAX_REVOKED) {
      const [jtiSolto, expSolto] = revokedJti.entries().next().value;
      revokedAteExp = Math.max(revokedAteExp, expSolto);
      revokedJti.delete(jtiSolto);
    }
  }
  revokedJti.set(payload.jti, payload.exp || Math.floor(Date.now() / 1000) + DEFAULT_EXP_SECONDS);
  return true;
}

module.exports = {
  generateToken,
  verifyToken,
  revokeToken,
  purgeRevoked,
  revokedCount,
  MAX_REVOKED,
  passwordFingerprint,
  superadminFingerprint,
  resolveJwtSecret,
  JWT_SECRET
};
