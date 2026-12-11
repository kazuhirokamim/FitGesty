// @tear-proof fitgesty-v2-hardening
/*
  Onda 1 / item 1: Host malformado nao pode derrubar o processo; responde 400 e o servidor segue.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'h'.repeat(40);
delete process.env.SUPER_ADMIN_EMAIL;
delete process.env.SUPER_ADMIN_PASSWORD;

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');

process.env.FITGESTY_LOCAL_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-host-')), 'db.json');
const { server } = require('../backend/server');

function call(url, host) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    req.method = 'GET';
    req.url = url;
    req.socket = { remoteAddress: '10.88.0.1' };
    req.headers = host === undefined ? {} : { host };
    const res = {
      req,
      _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) { this.status = status; Object.assign(this._headers, h); },
      end(data) { resolve({ status: this.status, body: data }); }
    };
    server.emit('request', req, res);
    setTimeout(() => reject(new Error('timeout')), 3000).unref();
  });
}

test('feliz: Host valido segue o fluxo normal', async () => {
  const r = await call('/index.html', 'localhost:3000');
  assert.notEqual(r.status, 400);
});

test('erro: Host malformado recebe 400 sem excecao nao tratada', async () => {
  let uncaught = null;
  const onUncaught = (e) => { uncaught = e; };
  process.once('unhandledRejection', onUncaught);
  const r = await call('/index.html', 'bad host/with spaces');
  await new Promise((ok) => setImmediate(ok));
  process.removeListener('unhandledRejection', onUncaught);
  assert.equal(uncaught, null);
  assert.equal(r.status, 400);
});

test('borda: servidor continua respondendo apos Host malformado', async () => {
  await call('/index.html', 'bad host/with spaces');
  const r = await call('/index.html', 'localhost:3000');
  assert.notEqual(r.status, 400);
  assert.ok(r.status);
});
