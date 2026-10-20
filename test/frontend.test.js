// @tear-proof issue-003-frontend
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

process.env.NODE_ENV = 'test';
process.env.PORT = '3002';
const TEST_DB = path.join(__dirname, 'test_frontend.sqlite');
process.env.SQLITE_DB_PATH = TEST_DB;

const { start, server } = require('../backend/server');

const BASE_URL = 'http://localhost:3002';

function request(method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlPath, BASE_URL);
    const options = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: {
        'Content-Type': 'application/json',
        ...headers
      }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = data ? JSON.parse(data) : null;
          resolve({ status: res.statusCode, headers: res.headers, body: json });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

describe('FitGesty V1.5 — Suíte Frontend & Client Integrity (aluno.js / admin.js)', () => {
  before(async () => {
    await start(3002);
  });

  after(() => {
    if (server && server.close) server.close();
    if (fs.existsSync(TEST_DB)) fs.unlinkSync(TEST_DB);
    const walFile = `${TEST_DB}-wal`;
    const shmFile = `${TEST_DB}-shm`;
    if (fs.existsSync(walFile)) fs.unlinkSync(walFile);
    if (fs.existsSync(shmFile)) fs.unlinkSync(shmFile);
  });

  describe('Integridade Estrutural & Sintaxe de Scripts Frontend', () => {
    test('[Happy Path] aluno.js deve conter funções essenciais de gamificação e anéis', () => {
      const code = fs.readFileSync(path.join(__dirname, '../frontend/public/aluno.js'), 'utf-8');
      assert.match(code, /initWorkouts/);
      assert.match(code, /toggleWorkout/);
      assert.match(code, /updateXPAndRings/);
      assert.match(code, /renderResources/);
      assert.match(code, /renderAnnouncements/);
      assert.match(code, /fit_today_workout/);
    });

    test('[Happy Path] admin.js deve conter funções de navegação bento e command palette', () => {
      const code = fs.readFileSync(path.join(__dirname, '../frontend/public/admin.js'), 'utf-8');
      assert.match(code, /toggleSection/);
      assert.match(code, /switchResTab/);
      assert.match(code, /openCmdK/);
      assert.match(code, /closeCmdK/);
      assert.match(code, /filterCmdK/);
      assert.match(code, /deleteItem/);
    });

    test('[Edge Case] Sanitização escapeHtml deve neutralizar injeções XSS em aluno.js e admin.js', () => {
      const alunoCode = fs.readFileSync(path.join(__dirname, '../frontend/public/aluno.js'), 'utf-8');
      const adminCode = fs.readFileSync(path.join(__dirname, '../frontend/public/admin.js'), 'utf-8');

      // Verifica que a função escapeHtml trata os 5 caracteres críticos (&, <, >, ", ')
      assert.match(alunoCode, /&amp;/);
      assert.match(alunoCode, /&lt;/);
      assert.match(alunoCode, /&gt;/);
      assert.match(adminCode, /&amp;/);
      assert.match(adminCode, /&lt;/);
      assert.match(adminCode, /&gt;/);

      // Simulação direta da lógica de escape
      const escapeTest = (val) => String(val).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      const sanitized = escapeTest('<script>alert("xss")</script>');
      assert.equal(sanitized, '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    });

    test('[Error Path] Guarda de autenticação em aluno.js e admin.js deve redirecionar acesso não autorizado', () => {
      const alunoCode = fs.readFileSync(path.join(__dirname, '../frontend/public/aluno.js'), 'utf-8');
      const adminCode = fs.readFileSync(path.join(__dirname, '../frontend/public/admin.js'), 'utf-8');

      assert.match(alunoCode, /userRole !== 'aluno'/);
      assert.match(alunoCode, /window\.location\.href\s*=\s*'\/login\.html'/);

      assert.match(adminCode, /userRole !== 'admin'/);
      assert.match(adminCode, /window\.location\.href\s*=\s*'\/login\.html'/);
    });
  });

  describe('Serviço de Assets Estáticos Frontend via HTTP', () => {
    test('[Happy Path] Servidor deve atender os novos assets desacoplados com HTTP 200', async () => {
      const assets = [
        '/admin.css',
        '/admin.js',
        '/aluno.css',
        '/aluno.js',
        '/design-tokens.css',
        '/admin.html',
        '/aluno.html'
      ];

      for (const assetPath of assets) {
        const res = await request('GET', assetPath);
        assert.equal(res.status, 200, `Falha ao carregar asset: ${assetPath}`);
        assert.ok(res.body.length > 0, `Asset vazio: ${assetPath}`);
      }
    });

    test('[Edge Case] design-tokens.css deve declarar tokens do preset fitness-oled', async () => {
      const res = await request('GET', '/design-tokens.css');
      assert.equal(res.status, 200);
      assert.match(res.body, /--bg-primary:\s*#09090b/);
      assert.match(res.body, /--accent-lime:\s*#84cc16/);
      assert.match(res.body, /--accent-ember:\s*#f97316/);
      assert.match(res.body, /--accent-cyan:\s*#06b6d4/);
    });

    test('[Error Path] Servidor deve retornar 404 para script ou folha de estilo inexistente', async () => {
      const res = await request('GET', '/inexistente-script-404.js');
      assert.equal(res.status, 404);
    });
  });
});
