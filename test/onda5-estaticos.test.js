/*
  Onda 5 / item 14: estaticos com cache por arquivo (mtime+size: sem reler o disco nem refazer o hash a cada
  requisicao) e compressao br/gzip quando o cliente aceita. Efeitos colaterais vigiados: memoria do cache e
  correcao do ETag/304 por representacao.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Readable } = require('node:stream');
const { boot } = require('./helpers/boot');

const ctx = boot();
const PUB = path.join(__dirname, '..', 'frontend', 'public');
const ARQ = '/session.js';
const bruto = fs.readFileSync(path.join(PUB, 'session.js'));

function pedir(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = Readable.from([]);
    req.method = 'GET'; req.url = url; req.socket = { remoteAddress: '10.88.0.1' };
    req.headers = { host: 'localhost:3000', ...headers };
    const partes = [];
    const res = {
      req, _headers: {},
      setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
      getHeader(k) { return this._headers[k.toLowerCase()]; },
      removeHeader(k) { delete this._headers[k.toLowerCase()]; },
      writeHead(status, h = {}) { this.status = status; for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v; },
      end(d) { if (d) partes.push(Buffer.from(d)); resolve({ status: this.status, headers: this._headers, body: Buffer.concat(partes) }); }
    };
    ctx.server.emit('request', req, res);
    setTimeout(() => reject(new Error('timeout ' + url)), 5000).unref();
  });
}

let leituras = 0; let leituraOriginal;
before(() => {
  leituraOriginal = fs.readFile;
  fs.readFile = function (p, ...resto) { if (String(p).endsWith('session.js')) leituras++; return leituraOriginal.call(this, p, ...resto); };
});
after(() => { fs.readFile = leituraOriginal; ctx.cleanup(); });

test('feliz: sem Accept-Encoding o corpo e o arquivo original, com ETag e Vary', async () => {
  const r = await pedir(ARQ);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, bruto);
  assert.ok(r.headers.etag);
  assert.match(String(r.headers.vary), /Accept-Encoding/);
  assert.match(String(r.headers.vary), /Origin/, 'o Vary de CORS foi preservado');
  assert.equal(r.headers['content-encoding'], undefined);
});

test('feliz: br preferido, gzip como alternativa; corpo descomprime para o original e ETag difere por representacao', async () => {
  const br = await pedir(ARQ, { 'accept-encoding': 'gzip, deflate, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.deepEqual(zlib.brotliDecompressSync(br.body), bruto);
  assert.ok(br.body.length < bruto.length);
  const gz = await pedir(ARQ, { 'accept-encoding': 'gzip' });
  assert.equal(gz.headers['content-encoding'], 'gzip');
  assert.deepEqual(zlib.gunzipSync(gz.body), bruto);
  const id = await pedir(ARQ);
  assert.equal(new Set([br.headers.etag, gz.headers.etag, id.headers.etag]).size, 3);
});

test('borda: q=0, identity e imagens/fontes nao sao comprimidos; 304 vale por representacao', async () => {
  assert.equal((await pedir(ARQ, { 'accept-encoding': 'br;q=0, gzip;q=0' })).headers['content-encoding'], undefined);
  assert.equal((await pedir(ARQ, { 'accept-encoding': 'identity' })).headers['content-encoding'], undefined);
  const fonte = await pedir('/assets/fonts/inter-latin-wght.woff2', { 'accept-encoding': 'gzip, br' });
  assert.equal(fonte.headers['content-encoding'], undefined);
  const br = await pedir(ARQ, { 'accept-encoding': 'br' });
  const igual = await pedir(ARQ, { 'accept-encoding': 'br', 'if-none-match': br.headers.etag });
  assert.equal(igual.status, 304);
  const outra = await pedir(ARQ, { 'accept-encoding': 'gzip', 'if-none-match': br.headers.etag });
  assert.equal(outra.status, 200, 'ETag de br nao vale para a representacao gzip');
});

test('volume: 200 requisicoes seguidas leem o disco no maximo uma vez (cache por mtime/size)', async () => {
  await pedir(ARQ);
  const antes = leituras;
  for (let i = 0; i < 200; i++) await pedir(ARQ, { 'accept-encoding': i % 2 ? 'br' : 'gzip' });
  assert.equal(leituras - antes, 0);
});

test('erro: mudou o mtime do arquivo -> o cache invalida e o arquivo e relido; inexistente e diretorio = 404', async () => {
  const caminho = path.join(PUB, 'session.js');
  const st = fs.statSync(caminho);
  await pedir(ARQ);
  const antes = leituras;
  const novo = new Date(st.mtimeMs + 5000);
  fs.utimesSync(caminho, st.atime, novo);
  try {
    const r = await pedir(ARQ);
    assert.equal(r.status, 200);
    assert.equal(leituras - antes, 1);
  } finally { fs.utimesSync(caminho, st.atime, st.mtime); }
  assert.equal((await pedir('/nao-existe.js')).status, 404);
  assert.equal((await pedir('/assets')).status, 404);
});

test('erro/memoria: o cache tem teto de entradas', () => {
  const est = require('../backend/static-files');
  assert.ok(est.MAX_ENTRADAS_CACHE <= 500);
  for (let i = 0; i < est.MAX_ENTRADAS_CACHE + 50; i++) est.__guardarNoCache('/x/' + i, { mtimeMs: 1, size: 1, content: Buffer.alloc(1) });
  assert.ok(est.__tamanhoCache() <= est.MAX_ENTRADAS_CACHE);
});
