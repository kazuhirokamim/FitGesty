/* Autenticador WebAuthn simulado para os testes das ondas de correcao (copia dos auxiliares de webauthn.test.js). */
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const webauthn = require('../../backend/webauthn');

const ORIGIN_LOCAL = 'http://localhost:3000';
const RP_ID_LOCAL = 'localhost';
let ipSeq = 1;
const novoIp = () => `10.51.0.${(++ipSeq % 250) + 1}`;

function criarFluxo(call, SENHA) {
// ── AUTENTICADOR REAL (gera par de chaves, authenticatorData, clientDataJSON e assinatura) ──
function criarAutenticador(alg = -7) {
  const { publicKey, privateKey } = alg === -7
    ? crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' })
    : crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const credIdBuf = crypto.randomBytes(32);
  const credId = webauthn.bufferToBase64url(credIdBuf);
  return {
    alg,
    publicKey,
    privateKey,
    spkiB64: webauthn.bufferToBase64url(spkiDer),
    credIdBuf,
    credId
  };
}

function montarAuthData({ rpId = RP_ID_LOCAL, up = true, uv = true, at = false, signCount = 0, credIdBuf = null }) {
  const rpHash = crypto.createHash('sha256').update(rpId).digest();
  let flags = 0;
  if (up) flags |= 0x01;
  if (uv) flags |= 0x04;
  if (at) flags |= 0x40;
  const header = Buffer.alloc(37);
  rpHash.copy(header, 0);
  header[32] = flags;
  header.writeUInt32BE(signCount >>> 0, 33);
  if (!at) return header;

  const aaguid = Buffer.alloc(16, 0xaa);
  const cid = credIdBuf || crypto.randomBytes(32);
  const lenBuf = Buffer.alloc(2);
  lenBuf.writeUInt16BE(cid.length, 0);
  return Buffer.concat([header, aaguid, lenBuf, cid]);
}

function montarClientData({ type, challenge, origin = ORIGIN_LOCAL }) {
  return Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }), 'utf8');
}

function assinarWebAuthn(auth, authDataBuf, clientDataBuf) {
  const clientHash = crypto.createHash('sha256').update(clientDataBuf).digest();
  const signedData = Buffer.concat([authDataBuf, clientHash]);
  if (auth.alg === -257) {
    return crypto.sign('sha256', signedData, { key: auth.privateKey, padding: crypto.constants.RSA_PKCS1_PADDING });
  }
  return crypto.sign('sha256', signedData, auth.privateKey);
}

async function cadastrarDispositivo(token, autenticador, { origin = ORIGIN_LOCAL, rpId = RP_ID_LOCAL } = {}) {
  const optRes = await call('POST', '/api/webauthn/register-options', { token, body: { password: SENHA } });
  assert.equal(optRes.status, 200, `register-options falhou: ${JSON.stringify(optRes.body)}`);
  const clientDataBuf = montarClientData({ type: 'webauthn.create', challenge: optRes.body.challenge, origin });
  const authDataBuf = montarAuthData({ rpId, up: true, uv: true, at: true, signCount: 0, credIdBuf: autenticador.credIdBuf });
  const verRes = await call('POST', '/api/webauthn/register-verify', {
    token,
    body: {
      password: SENHA,
      id: autenticador.credId,
      rawId: autenticador.credId,
      clientDataJSON: webauthn.bufferToBase64url(clientDataBuf),
      authenticatorData: webauthn.bufferToBase64url(authDataBuf),
      publicKey: autenticador.spkiB64,
      publicKeyAlgorithm: autenticador.alg
    }
  });
  return { optRes, verRes, userHandle: optRes.body.user.id };
}

async function loginComDispositivo(email, autenticador, {
  ip = novoIp(),
  signCount = 1,
  origin = ORIGIN_LOCAL,
  rpId = RP_ID_LOCAL,
  up = true,
  uv = true,
  userHandle = null,
  overrideChallenge = null,
  adulterarAssinatura = false
} = {}) {
  const optRes = await call('POST', '/api/webauthn/login-options', { ip, body: { email } });
  assert.equal(optRes.status, 200, `login-options falhou: ${JSON.stringify(optRes.body)}`);
  const challenge = overrideChallenge || optRes.body.challenge;
  const clientDataBuf = montarClientData({ type: 'webauthn.get', challenge, origin });
  const authDataBuf = montarAuthData({ rpId, up, uv, at: false, signCount });
  const sigBuf = assinarWebAuthn(autenticador, authDataBuf, clientDataBuf);
  if (adulterarAssinatura) sigBuf[0] ^= 0xff;

  const verRes = await call('POST', '/api/webauthn/login-verify', {
    ip,
    body: {
      challengeId: optRes.body.challengeId,
      email,
      id: autenticador.credId,
      rawId: autenticador.credId,
      clientDataJSON: webauthn.bufferToBase64url(clientDataBuf),
      authenticatorData: webauthn.bufferToBase64url(authDataBuf),
      signature: webauthn.bufferToBase64url(sigBuf),
      userHandle
    }
  });
  return { optRes, verRes };
}

  return { criarAutenticador, cadastrarDispositivo, loginComDispositivo };
}

module.exports = { criarFluxo };
