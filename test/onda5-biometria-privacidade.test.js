/*
  Onda 5 / item 11: a frase de biometria do aviso de privacidade descreve exatamente o que o codigo guarda
  (credencial WebAuthn/passkey: id, chave publica, contador, identificador aleatorio, rotulo do aparelho e datas;
  nunca a digital/rosto) e ha link para a politica em login.html, lead-bot.js e lead-bot-aluno.js.
*/
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUB = path.join(__dirname, '..', 'frontend', 'public');
const ler = (f) => fs.readFileSync(path.join(PUB, f), 'utf8');

test('feliz: o aviso descreve a credencial guardada e que a digital/rosto nao saem do aparelho', () => {
  const html = ler('privacidade.html');
  const item = /<li><strong>Biometria:<\/strong>([\s\S]*?)<\/li>/.exec(html);
  assert.ok(item, 'item Biometria ausente');
  const t = item[1].replace(/\s+/g, ' ');
  for (const termo of ['passkey', 'chave pública', 'identificador', 'nome resumido do aparelho', 'datas']) {
    assert.ok(t.includes(termo), 'falta: ' + termo);
  }
  assert.match(t, /digital ou o rosto[^.]*(ficam|permanecem)[^.]*no (seu )?aparelho/i);
  assert.doesNotMatch(t, /Guardamos só a chave pública/, 'frase antiga inexata');
});

test('erro: o texto nao promete o que o codigo nao guarda (sem imagem/modelo da digital ou do rosto)', () => {
  const t = /<li><strong>Biometria:<\/strong>([\s\S]*?)<\/li>/.exec(ler('privacidade.html'))[1];
  assert.doesNotMatch(t, /guardamos (a|o) (sua )?(digital|rosto)/i);
});

test('feliz: login.html leva link para a politica de privacidade perto do botao de biometria', () => {
  const html = ler('login.html');
  const i = html.indexOf('id="biometricBtn"');
  const resto = html.slice(i, i + 3000);
  assert.match(resto, /<a [^>]*href="\/privacidade\.html#aviso-aluno"[^>]*>/);
  assert.match(resto, /rel="noopener noreferrer"/);
});

test('feliz: os dois assistentes expoem o link da politica no passo de consentimento (fonte)', () => {
  for (const f of ['lead-bot.js', 'lead-bot-aluno.js']) {
    const src = ler(f);
    assert.match(src, /\/privacidade\.html/, f + ' sem link da politica');
    assert.match(src, /noopener noreferrer/, f + ' sem rel seguro');
    assert.match(src, /chat-lgpd-link/, f + ' sem a classe do link');
  }
});

test('borda: o link abre em nova aba sem tirar o visitante do atendimento e o CSS tem a regra', () => {
  for (const f of ['lead-bot.js', 'lead-bot-aluno.js']) assert.match(ler(f), /target = '_blank'|\.target = "_blank"|setAttribute\('target', '_blank'\)/);
  assert.match(ler('lead-bot.css'), /\.chat-lgpd-link\s*\{/);
  assert.match(ler('login.css'), /\.login-privacy-link\s*\{/);
});
