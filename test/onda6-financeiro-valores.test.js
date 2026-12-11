/*
  Onda 6 / item 3: PUT /api/financeiro nao aceita valores nao finitos ("1e999" vira Infinity e sairia como null
  no JSON) nem absurdos: preco de plano 0..100.000 e despesas mensais 0..10.000.000, senao 400 e nada e salvo.
*/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./helpers/boot');

let env; let cen;
before(async () => { env = boot(); cen = await env.cenario('o6f'); });
after(() => env.cleanup());

const put = (body) => env.call('PUT', '/api/financeiro', { token: cen.tokenGestor, body });
const plano = (preco, extra = {}) => ({ id: 'p1', nome: 'Mensal', preco, dias: 30, ...extra });
const lido = async () => (await env.call('GET', '/api/financeiro', { token: cen.tokenGestor })).body;

test('feliz: preco comum e os extremos validos (0 e 100000) sao aceitos; despesasMensais valida passa e volta na leitura', async () => {
  assert.equal((await put({ planos: [plano(129.9)] })).status, 200);
  assert.equal((await put({ planos: [plano(0)] })).status, 200);
  const r = await put({ planos: [plano(100000)], despesasMensais: 8500 });
  assert.equal(r.status, 200);
  const atual = await lido();
  assert.equal(atual.planos[0].preco, 100000);
  assert.equal(atual.config.despesasMensais, 8500);
});

test('borda: 1e999, Infinity, valores acima do teto e numeros enormes dao 400 e nao alteram o que estava salvo', async () => {
  await put({ planos: [plano(150)], despesasMensais: 1000 });
  const invalidos = ['1e999', '-1e999', 'Infinity', '1e308', 100000.01, 1e12, 1e21, '1e5000'];
  for (const preco of invalidos) {
    const r = await put({ planos: [plano(preco)] });
    assert.equal(r.status, 400, `preco ${JSON.stringify(preco)}`);
  }
  for (const despesas of ['1e999', 'Infinity', 10000001, 1e30]) {
    const r = await put({ planos: [plano(150)], despesasMensais: despesas });
    assert.equal(r.status, 400, `despesasMensais ${JSON.stringify(despesas)}`);
  }
  assert.equal((await put({ planos: [plano(150), plano('1e999', { id: 'p2', nome: 'Outro' })] })).status, 400, 'um plano ruim na lista recusa tudo');
  const atual = await lido();
  assert.equal(atual.planos[0].preco, 150);
  assert.equal(atual.config.despesasMensais, 1000);
  assert.ok(atual.planos.every((p) => Number.isFinite(p.preco)));
});

test('erro: texto, negativo e duracao nao finita continuam 400; despesasMensais ausente nao e exigida', async () => {
  for (const preco of ['abc', -1, {}, [1, 2]]) assert.equal((await put({ planos: [plano(preco)] })).status, 400, JSON.stringify(preco));
  assert.equal((await put({ planos: [plano(10, { dias: '1e999' })] })).status, 400);
  assert.equal((await put({ planos: [plano(10)], despesasMensais: -5 })).status, 400);
  assert.equal((await put({ planos: [plano(10)] })).status, 200);
});

test('defesa no banco: normalizarPlanos e salvarFinanceiroConfig nunca gravam valor nao finito ou acima do teto', async () => {
  const { normalizarPlanos } = require('../backend/db-financeiro');
  const [a, b, c] = normalizarPlanos([plano(Infinity), plano(1e12, { id: 'b' }), plano('x', { id: 'c' })]);
  assert.equal(a.preco, 0);
  assert.equal(b.preco, 100000);
  assert.equal(c.preco, 0);
  await env.db.salvarFinanceiroConfig(cen.acad.id, { planos: [plano(20)], despesasMensais: Infinity });
  assert.equal((await lido()).config.despesasMensais, 0);
  await env.db.salvarFinanceiroConfig(cen.acad.id, { planos: [plano(20)], despesasMensais: 1e30 });
  assert.equal((await lido()).config.despesasMensais, 10000000);
});

test('despesa lancada: valor acima do teto ou nao finito e recusado com 400', async () => {
  const lanca = (valor) => env.call('POST', '/api/despesas', { token: cen.tokenGestor, body: { descricao: 'Luz', valor } });
  assert.equal((await lanca(250.5)).status, 201);
  for (const v of ['1e999', 1e30, 10000001]) assert.equal((await lanca(v)).status, 400, String(v));
});
