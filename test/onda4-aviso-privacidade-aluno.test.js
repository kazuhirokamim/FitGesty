/*
  Onda 4 / item 15 (LGPD art. 9): aviso de privacidade para o aluno cadastrado pelo gestor, em
  privacidade.html (#aviso-aluno), com link no portal do aluno. Controlador = a academia.
*/
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { boot } = require('./helpers/boot');

const ctx = boot();
after(() => ctx.cleanup());

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', f), 'utf8');
const secao = () => {
  const html = ler('privacidade.html');
  const ini = html.indexOf('id="aviso-aluno"');
  assert.ok(ini > 0, 'secao #aviso-aluno nao encontrada');
  const fim = html.indexOf('</section>', ini);
  return html.slice(ini, fim);
};

test('feliz: a pagina tem a secao do aluno cadastrado pela academia com dados, finalidade, controlador, direitos e contato', () => {
  const s = secao();
  assert.match(s, /cadastrad[oa] pela sua academia/i);
  for (const dado of [/nome/i, /e-mail/i, /telefone/i, /plano/i, /treino/i, /presen[cç]a/i, /acessibilidade/i]) assert.match(s, dado);
  assert.match(s, /finalidade/i);
  assert.match(s, /controlador/i);
  assert.match(s, /operador/i);
  for (const direito of [/acesso/i, /corre[cç][aã]o/i, /exclus[aã]o/i]) assert.match(s, direito);
  assert.match(s, /recep[cç][aã]o/i);
  assert.match(s, /formul[aá]rio/i);
  assert.match(s, /dado de sa[uú]de/i);
  assert.match(s, /consentimento/i);
});

test('feliz: o portal do aluno tem link para a secao (abre em nova aba, sem opener)', () => {
  const link = ler('aluno.html').match(/<a[^>]*href="\/privacidade\.html#aviso-aluno"[^>]*>[^<]*<\/a>/);
  assert.ok(link, 'link para /privacidade.html#aviso-aluno ausente no aluno.html');
  assert.match(link[0], /rel="noopener/);
  assert.match(link[0], /Privacidade/);
});

test('borda: a pagina segue sem mailto/tel/wa.me e sem e-mail pessoal (a LP nao inicia contato)', () => {
  const html = ler('privacidade.html');
  assert.doesNotMatch(html, /mailto:|tel:|wa\.me/i);
  assert.ok(!html.includes(['kazuhirokamim', 'gmail.com'].join('@')));
  assert.match(html, /id="formPrivacidade"/);
  assert.match(html, /12 meses/);
});

test('erro: nao promete o que o sistema nao faz (nada de venda de dados, nem digital armazenada)', () => {
  const s = secao();
  assert.doesNotMatch(s, /vend[eê]mos|compartilhamos com terceiros para fins/i);
  assert.match(s, /n[aã]o (guardamos|armazenamos)[^.]*digital|chave p[uú]blica/i);
});

test('feliz: a pagina e o portal sao servidos (publico) com o aviso', async () => {
  const r = await ctx.call('GET', '/privacidade.html');
  assert.equal(r.status, 200);
  assert.match(String(r.raw || r.body), /aviso-aluno/);
});
