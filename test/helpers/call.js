/* Auxiliar das ondas de correcao: chama o servidor sem abrir porta (req/res simulados). */
const { Readable } = require('node:stream');

let ipSeq = 100;
const novoIp = () => `10.99.0.${(++ipSeq % 250) + 1}`;

function makeCall(server) {
  return function call(method, url, { token, body, ip = novoIp(), headers = {} } = {}) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? '' : JSON.stringify(body);
      const req = Readable.from(payload ? [Buffer.from(payload)] : []);
      req.method = method;
      req.url = url;
      req.socket = { remoteAddress: ip };
      req.headers = { host: 'localhost:3000', 'content-type': 'application/json', ...headers };
      if (token) req.headers.authorization = `Bearer ${token}`;
      const res = {
        req,
        _headers: {},
        setHeader(k, v) { this._headers[k.toLowerCase()] = v; },
        getHeader(k) { return this._headers[k.toLowerCase()]; },
        writeHead(status, h = {}) {
          this.status = status;
          for (const [k, v] of Object.entries(h)) this._headers[k.toLowerCase()] = v;
        },
        end(data) {
          let parsed = data;
          try { parsed = JSON.parse(data); } catch { /* nao-JSON */ }
          resolve({ status: this.status, headers: this._headers, body: parsed });
        }
      };
      server.emit('request', req, res);
      setTimeout(() => reject(new Error(`timeout ${method} ${url}`)), 5000).unref();
    });
  };
}

module.exports = { makeCall };
