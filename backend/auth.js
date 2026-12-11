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
// Denylist em memória, particionada por USUÁRIO (sub = userId do token): sub -> jti -> exp (segundos).
// A entrada some quando o token expiraria de qualquer forma. Limitação conhecida: some ao reiniciar o
// processo e não é compartilhada entre instâncias.
// Regra de ouro: a revogação NUNCA pode ter efeito sobre outro usuário. Por isso:
//  - cada usuário tem uma cota (MAX_REVOKED_POR_USUARIO): quem faz login+logout sem parar enche só a dele;
//  - cota cheia: descarta as vencidas dele; se ainda cheia, solta a mais antiga e grava uma MARCA D'ÁGUA
//    DAQUELE usuário (tokens dele com exp <= marca são recusados, fail-closed): só ele precisa logar de novo;
//  - teto global (MAX_REVOKED) sem espaço mesmo após expirar as vencidas: a revogação vira marca do próprio
//    usuário que está saindo (nunca de terceiros); marcas também têm teto (MAX_MARCAS) e vencem sozinhas.
// Não existe marca d'água global.
const MAX_REVOKED = 50000;
const MAX_REVOKED_POR_USUARIO = 100;
const MAX_MARCAS = 10000;
const revokedPorUsuario = new Map(); // sub -> Map(jti -> exp), em ordem de inserção
const marcasUsuario = new Map(); // sub -> exp máximo (segundos) já não verificável
let revokedTotal = 0;
let ultimaPurgaGlobal = 0;

const nowSec = () => Math.floor(Date.now() / 1000);

function subjectOf(payload) {
  const s = payload.userId ?? payload.sub ?? payload.id;
  return s === undefined || s === null ? '_sem-usuario' : String(s).slice(0, 128);
}

function purgeUsuario(sub, agora) {
  const mine = revokedPorUsuario.get(sub);
  if (!mine) return;
  for (const [jti, exp] of mine) {
    if (exp <= agora) { mine.delete(jti); revokedTotal -= 1; }
  }
  if (!mine.size) revokedPorUsuario.delete(sub);
}

function purgeRevoked(agora = nowSec()) {
  for (const sub of [...revokedPorUsuario.keys()]) purgeUsuario(sub, agora);
  for (const [sub, exp] of marcasUsuario) if (exp <= agora) marcasUsuario.delete(sub);
}

function revokedCount() {
  return revokedTotal;
}
setInterval(() => purgeRevoked(), 5 * 60 * 1000).unref();

// Marca d'água do usuário (só dele). false = não coube (mapa de marcas cheio de marcas vivas).
function marcarUsuario(sub, exp, agora) {
  if (!marcasUsuario.has(sub) && marcasUsuario.size >= MAX_MARCAS) {
    for (const [s, e] of marcasUsuario) if (e <= agora) marcasUsuario.delete(s);
    if (marcasUsuario.size >= MAX_MARCAS) return false;
  }
  marcasUsuario.set(sub, Math.max(marcasUsuario.get(sub) || 0, exp));
  return true;
}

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

// Impressão digital da senha: vai no JWT como `pv`. Trocou a senha, mudou o hash, mudou o `pv`: os tokens
// antigos deixam de bater e a sessão cai, sem coluna nova no banco.
// HMAC com o segredo do servidor (como o Login Mestre): um SHA-256 puro seria um oráculo offline da senha
// para quem só tem o JWT, porque hash LEGADO (texto puro/SHA-256 sem sal) é diretamente testável.
// Prefixo `pv2:` separa dos tokens antigos (`pv1:`, SHA-256 sem segredo), que passam a ser recusados.
function passwordFingerprint(passwordHash) {
  if (!passwordHash) return undefined;
  return crypto.createHmac('sha256', JWT_SECRET).update(`pv2:${passwordHash}`).digest('hex').slice(0, 16);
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
    if (payload.jti && revokedPorUsuario.get(subjectOf(payload))?.has(payload.jti)) {
      return null; // Token revogado (logout)
    }
    // Revogações DESTE usuário que não cabem mais na lista viram marca d'água só dele: não dá para provar que
    // este token não foi revogado, então é recusado (fail-closed). Nunca afeta outros usuários.
    const marca = marcasUsuario.get(subjectOf(payload));
    if (marca && payload.exp && payload.exp <= marca) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

// Revoga o token (assinatura válida exigida). Devolve true se o token passou a ser recusado por causa desta
// chamada; false se ele já era inválido/revogado ou se não coube nem como marca do usuário (caso extremo).
function revokeToken(token) {
  const payload = verifyToken(token);
  if (!payload || !payload.jti) return false;
  const agora = nowSec();
  const sub = subjectOf(payload);
  const exp = payload.exp || agora + DEFAULT_EXP_SECONDS;
  let mine = revokedPorUsuario.get(sub);

  if (mine && mine.size >= MAX_REVOKED_POR_USUARIO) {
    purgeUsuario(sub, agora);
    mine = revokedPorUsuario.get(sub);
    if (mine && mine.size >= MAX_REVOKED_POR_USUARIO) {
      const [jtiSolto, expSolto] = mine.entries().next().value;
      if (!marcarUsuario(sub, expSolto, agora)) return false; // sem como manter a revogação dela: não solta
      mine.delete(jtiSolto);
      revokedTotal -= 1;
    }
  }

  if (revokedTotal >= MAX_REVOKED) {
    if (agora !== ultimaPurgaGlobal) { ultimaPurgaGlobal = agora; purgeRevoked(agora); } // no máx. 1 varredura por segundo
    if (revokedTotal >= MAX_REVOKED) return marcarUsuario(sub, exp, agora); // vale só para quem está saindo
  }

  mine = revokedPorUsuario.get(sub);
  if (!mine) { mine = new Map(); revokedPorUsuario.set(sub, mine); }
  mine.set(payload.jti, exp);
  revokedTotal += 1;
  return true;
}

module.exports = {
  generateToken,
  verifyToken,
  revokeToken,
  purgeRevoked,
  revokedCount,
  MAX_REVOKED,
  MAX_REVOKED_POR_USUARIO,
  passwordFingerprint,
  superadminFingerprint,
  resolveJwtSecret,
  JWT_SECRET
};
