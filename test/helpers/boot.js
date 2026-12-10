/*
  Auxiliar das ondas de correcao: configura o ambiente de teste ANTES de carregar o backend e
  devolve db, servidor, chamador HTTP simulado e um cenario (academia + gestor + aluno + funcionario).
*/
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { makeCall } = require('./call');

function boot({ env = {} } = {}) {
  process.env.FITGESTY_LOCAL_DB = '1';
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 't'.repeat(40);
  delete process.env.SUPER_ADMIN_EMAIL;
  delete process.env.SUPER_ADMIN_PASSWORD;
  Object.assign(process.env, env);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-onda1-'));
  process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');
  const db = require('../../backend/db');
  const http = require('../../backend/http-utils');
  const { server, resetRateLimits } = require('../../backend/server');
  const call = makeCall(server);
  const cleanup = () => fs.rmSync(tmpDir, { recursive: true, force: true });
  const login = async (email, password) => (await call('POST', '/api/login', { body: { email, password } }));

  async function cenario(prefix = 'cen') {
    const adminEmail = `${prefix}-gestor@teste.com`;
    const acad = await db.createAcademyWithAdmin({
      academyName: `Academia ${prefix}`, ownerName: 'Gestor', ownerEmail: adminEmail,
      password: 'senha-gestor-1', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
    });
    const gestorId = (await db.getUserByEmail(adminEmail)).id;
    const alunoEmail = `${prefix}-aluno@teste.com`;
    const aluno = await db.insertMemberWithLogin(acad.id, {
      name: 'Aluno Teste', email: alunoEmail, phone: '67999990000', plan: 'Mensal',
      planEndDate: '2099-12-31', status: 'Ativo', password: 'senha-aluno-1',
      accessibilityNeeds: 'Cadeirante', accessibilityConsent: true
    }, gestorId);
    const funcEmail = `${prefix}-func@teste.com`;
    await db.sbFetch('users', {
      method: 'POST', single: true,
      body: {
        id: crypto.randomUUID(), name: 'Func', email: funcEmail,
        password_hash: db.hashPassword('senha-func-1'), role: 'funcionario',
        academy_id: acad.id, created_at: new Date().toISOString()
      }
    });
    resetRateLimits();
    const tokenGestor = (await login(adminEmail, 'senha-gestor-1')).body.token;
    const tokenAluno = (await login(alunoEmail, 'senha-aluno-1')).body.token;
    const tokenFunc = (await login(funcEmail, 'senha-func-1')).body.token;
    return { acad, aluno, adminEmail, alunoEmail, funcEmail, tokenGestor, tokenAluno, tokenFunc };
  }

  return { db, http, server, call, login, resetRateLimits, cleanup, cenario };
}

module.exports = { boot };
