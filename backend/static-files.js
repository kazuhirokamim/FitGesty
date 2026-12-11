/*
  =============================================================================
  FitGesty — Entrega de arquivos estáticos
  - Cache em memória por arquivo, validado por mtime+size (fs.stat por requisição): não relê o disco nem
    refaz o SHA-1 do ETag a cada requisição. Teto de entradas e de tamanho por arquivo (memória limitada).
  - Compressão br/gzip (text/html/css/js/json/svg/txt) quando o cliente aceita, gerada uma vez por versão do
    arquivo (assíncrona, sem travar o event loop) e guardada no cache. ETag por representação.
  - Cabeçalhos de segurança/CORS já foram aplicados via setHeader no início da requisição.
  =============================================================================
*/

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const security = require('./security');
const { STATUS } = require('./http-utils');

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8'
};

const IMAGENS_CACHEAVEIS = new Set(['.jpg', '.jpeg', '.png', '.svg', '.webp', '.ico']);
const COMPRIMIVEIS = new Set(['.html', '.css', '.js', '.json', '.svg', '.txt', '.md']);
const MIN_BYTES_COMPRESSAO = 1024;
const MAX_ENTRADAS_CACHE = 300;
const MAX_BYTES_POR_ARQUIVO = 5 * 1024 * 1024; // maiores que isto são servidos sem entrar no cache

// caminho -> { mtimeMs, size, content, etag, variantes: { br, gzip } } (em ordem de inserção: evicta a mais antiga)
const cache = new Map();

function guardarNoCache(filePath, entrada) {
  if (!cache.has(filePath) && cache.size >= MAX_ENTRADAS_CACHE) cache.delete(cache.keys().next().value);
  cache.set(filePath, entrada);
}

function etagDe(content) {
  return '"' + crypto.createHash('sha1').update(content).digest('base64url').slice(0, 20) + '"';
}

// Entrada de cache válida (mtime+size iguais) ou leitura nova do disco. cb(err, entrada).
function obterArquivo(filePath, cb) {
  fs.stat(filePath, (errStat, st) => {
    if (errStat || !st.isFile()) return cb(errStat || new Error('não é arquivo'));
    const hit = cache.get(filePath);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return cb(null, hit);
    fs.readFile(filePath, (err, content) => {
      if (err) return cb(err);
      const entrada = { mtimeMs: st.mtimeMs, size: st.size, content, etag: null, variantes: {} };
      if (content.length <= MAX_BYTES_POR_ARQUIVO) guardarNoCache(filePath, entrada);
      else cache.delete(filePath);
      cb(null, entrada);
    });
  });
}

// Accept-Encoding -> 'br' | 'gzip' | null (respeita q=0; prefere br).
function escolherCodificacao(header) {
  const aceitos = new Map();
  for (const parte of String(header || '').split(',')) {
    const [nome, ...params] = parte.trim().toLowerCase().split(';');
    if (!nome) continue;
    const q = params.map(p => /^\s*q\s*=\s*([\d.]+)/.exec(p)).find(Boolean);
    aceitos.set(nome.trim(), q ? Number(q[1]) : 1);
  }
  const aceita = (n) => (aceitos.has(n) ? aceitos.get(n) > 0 : (aceitos.get('*') || 0) > 0);
  if (aceita('br')) return 'br';
  if (aceita('gzip')) return 'gzip';
  return null;
}

function comprimir(entrada, tipo) {
  if (!entrada.variantes[tipo]) {
    entrada.variantes[tipo] = new Promise((resolve, reject) => {
      const fim = (err, buf) => (err ? reject(err) : resolve(buf));
      if (tipo === 'br') {
        zlib.brotliCompress(entrada.content, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }, fim);
      } else {
        zlib.gzip(entrada.content, { level: 6 }, fim);
      }
    });
    entrada.variantes[tipo].catch(() => { entrada.variantes[tipo] = null; });
  }
  return entrada.variantes[tipo];
}

function combinarVary(res, valor) {
  const atual = typeof res.getHeader === 'function' ? String(res.getHeader('Vary') || '') : '';
  const partes = atual.split(',').map(s => s.trim()).filter(Boolean);
  if (!partes.some(p => p.toLowerCase() === valor.toLowerCase())) partes.push(valor);
  return partes.join(', ');
}

const casaEtag = (header, etag) =>
  String(header || '').split(',').map(s => s.trim().replace(/^W\//, '')).includes(etag);

function naoEncontrado(res) {
  res.writeHead(STATUS.NOT_FOUND, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Arquivo não encontrado');
}

function sendStatic(res, filePath, req = null, { fontsDir = null } = {}) {
  const ext = path.extname(filePath).toLowerCase();
  obterArquivo(filePath, async (err, entrada) => {
    if (err) return naoEncontrado(res);
    try {
      const tipo = CONTENT_TYPES[ext] || 'application/octet-stream';
      const ehFonte = ext === '.woff2' && fontsDir && filePath.startsWith(fontsDir + path.sep);
      const compressivel = COMPRIMIVEIS.has(ext) && entrada.content.length >= MIN_BYTES_COMPRESSAO;
      const cod = compressivel ? escolherCodificacao(req && req.headers && req.headers['accept-encoding']) : null;

      let corpo = entrada.content;
      let codificacao = null;
      if (cod) {
        const comp = await comprimir(entrada, cod);
        if (comp && comp.length < corpo.length) { corpo = comp; codificacao = cod; }
      }
      const cabecalho = { 'Content-Type': tipo };
      if (compressivel) cabecalho['Vary'] = combinarVary(res, 'Accept-Encoding');
      if (codificacao) cabecalho['Content-Encoding'] = codificacao;
      cabecalho['Content-Length'] = String(corpo.length);

      if (ehFonte) {
        if (typeof res.removeHeader === 'function') res.removeHeader('Pragma');
        cabecalho['Cache-Control'] = 'public, max-age=2592000';
      } else if (ext === '.js' || ext === '.css') {
        // Revalida a cada uso (no-cache + ETag): o navegador recebe 304 quando o arquivo não mudou.
        if (!entrada.etag) entrada.etag = etagDe(entrada.content);
        const etag = codificacao ? entrada.etag.slice(0, -1) + '-' + codificacao + '"' : entrada.etag;
        if (req && req.headers && casaEtag(req.headers['if-none-match'], etag)) {
          const h304 = { 'ETag': etag, 'Cache-Control': 'no-cache' };
          if (compressivel) h304['Vary'] = cabecalho['Vary'];
          res.writeHead(304, h304);
          res.end();
          return;
        }
        cabecalho['Cache-Control'] = 'no-cache';
        cabecalho['ETag'] = etag;
      } else if (IMAGENS_CACHEAVEIS.has(ext)) {
        // Imagens estáticas da landing: 1 dia de cache (HTML e JSON seguem no-store).
        cabecalho['Cache-Control'] = 'public, max-age=86400';
      } else {
        cabecalho['Cache-Control'] = security.NO_STORE;
        cabecalho['Pragma'] = 'no-cache';
      }
      res.writeHead(STATUS.OK, cabecalho);
      res.end(corpo);
    } catch (e) {
      console.error('[estático] falha:', e?.code || '', e?.message || String(e));
      if (!res.headersSent) naoEncontrado(res);
    }
  });
}

module.exports = {
  sendStatic,
  CONTENT_TYPES,
  MAX_ENTRADAS_CACHE,
  __guardarNoCache: guardarNoCache,
  __tamanhoCache: () => cache.size
};
