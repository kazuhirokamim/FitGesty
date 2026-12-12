/*
  XP de treino: só conta exercício que existe na ficha, tem teto por treino e teto diário.
  Também caracteriza a saída de datas do resumo (formatador de dia criado uma vez).
  Executa in-process com banco local temporário. Cenários: feliz, borda e erro.
*/
process.env.FITGESTY_LOCAL_DB = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'segredo-xp-treinos-teste-com-mais-de-32-caracteres';
process.env.SUPER_ADMIN_EMAIL = 'mestre-xp@teste.com';
process.env.SUPER_ADMIN_PASSWORD = 'mestre-xp-12345';

const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mock } = require('node:test');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fitgesty-xp-'));
process.env.FITGESTY_LOCAL_DB_PATH = path.join(tmpDir, 'db.json');

// Fuso fixo (UTC-04:00, sem horário de verão): os testes de data dependem dele e não do relógio da máquina.
process.env.APP_TZ = 'America/Campo_Grande';

const db = require('../backend/db');
const { diaLocal } = require('../backend/db-core');

let academyId;
let seq = 0;

before(async () => {
  await db.initDb();
  const a = await db.createAcademyWithAdmin({
    academyName: 'Academia XP', ownerName: 'Dono XP', ownerEmail: 'dono-xp@teste.com',
    password: 'senha123', plan: 'Pro', cidade: 'Campo Grande', uf: 'MS'
  });
  academyId = a.id;
});

async function novoAluno() {
  seq += 1;
  const m = await db.insertMemberWithLogin(academyId, { name: `Aluno XP ${seq}`, email: `xp${seq}@teste.com`, plan: 'Mensal', status: 'Ativo' });
  return { alunoId: m.id, alunoNome: m.name };
}

const lista = (n, prefixo = 'Exercício') => Array.from({ length: n }, (_, i) => ({ nome: `${prefixo} ${i + 1}`, series: '3x10' }));
const enviar = (aluno, extra) => db.registrarTreino({ academyId, ...aluno, minutos: 40, ...extra });

test('feliz: exercícios da ficha valem 100 XP cada, sem repetição', async () => {
  const aluno = await novoAluno();
  await db.salvarFichasAluno({
    academyId, alunoId: aluno.alunoId, ativa: 'A',
    fichas: { A: { grupo: 'Peito', minutos: 45, exercicios: [{ nome: 'Supino' }, { nome: 'Crucifixo' }, { nome: 'Tríceps' }] } }
  });
  const t = await enviar(aluno, {
    tipo: 'Treino A — Peito',
    exercicios: [{ nome: 'Supino' }, { nome: 'supino' }, { nome: 'Crucifixo' }, { nome: 'Inventado 1' }, ...lista(37, 'Falso')]
  });
  assert.equal(t.xp, 200, 'só Supino e Crucifixo existem na ficha (sem contar repetido)');
  assert.deepEqual(t.exercicios.map(e => e.nome), ['Supino', 'Crucifixo']);
});

test('feliz: teto por treino igual ao tamanho da ficha', async () => {
  const aluno = await novoAluno();
  await db.salvarFichasAluno({
    academyId, alunoId: aluno.alunoId, ativa: 'B',
    fichas: { B: { grupo: 'Costas', minutos: 45, exercicios: [{ nome: 'Remada' }, { nome: 'Puxada' }] } }
  });
  const t = await enviar(aluno, { tipo: 'Treino B — Costas', exercicios: [{ nome: 'Remada' }, { nome: 'Puxada' }, { nome: 'Remada' }] });
  assert.equal(t.xp, 200);
  assert.ok(t.exercicios.length <= 2);
});

test('borda: lista vazia gera 0 XP e 40 exercícios sem ficha não geram 4000 XP', async () => {
  const aluno = await novoAluno();
  const vazio = await enviar(aluno, { tipo: 'Musculação', exercicios: [] });
  assert.equal(vazio.xp, 0);
  const ausente = await enviar(aluno, { tipo: 'Musculação' });
  assert.equal(ausente.xp, 0);
  const grande = await enviar(aluno, { tipo: 'Musculação', exercicios: lista(40) });
  assert.ok(grande.xp < 4000, `XP ${grande.xp} deveria ter teto`);
  assert.equal(grande.xp, 1200, 'sem ficha o teto por treino é 12 exercícios');
});

test('borda: repetir no mesmo dia respeita o teto diário de 1500 XP', async () => {
  const aluno = await novoAluno();
  const t1 = await enviar(aluno, { tipo: 'Musculação', exercicios: lista(12) });
  const t2 = await enviar(aluno, { tipo: 'Musculação', exercicios: lista(12, 'Outro') });
  const t3 = await enviar(aluno, { tipo: 'Musculação', exercicios: lista(5, 'Mais') });
  assert.equal(t1.xp, 1200);
  assert.equal(t2.xp, 300, 'só restam 300 XP no dia');
  assert.equal(t3.xp, 0, 'teto diário esgotado');
  const resumo = await db.getResumoAluno(aluno.alunoId);
  assert.ok(resumo.xp <= 1500, `XP total do dia ${resumo.xp}`);
});

test('erro: tipo vazio, duração inválida e itens malformados continuam sem XP', async () => {
  const aluno = await novoAluno();
  await assert.rejects(() => enviar(aluno, { tipo: '', exercicios: lista(2) }), /tipo/i);
  await assert.rejects(() => enviar(aluno, { tipo: 'Musculação', minutos: 0, exercicios: lista(2) }), /dura/i);
  const t = await enviar(aluno, { tipo: 'Musculação', exercicios: [null, 5, 'x', { nome: '  ' }, { series: '3x3' }] });
  assert.equal(t.xp, 0);
});

// Executa fn com o relógio congelado em `quando` (Date.now() e new Date() mockados) e sempre o restaura.
async function comRelogio(quando, fn) {
  mock.timers.enable({ apis: ['Date'], now: quando });
  try { return await fn(); } finally { mock.timers.reset(); }
}
const H = 3600000;

test('resumo: dias ativos e streak saem idênticos ao cálculo de referência (formatador único)', async () => {
  assert.equal(db.TZ_APP, 'America/Campo_Grande');
  const aluno = await novoAluno();
  // Relógio fixo ao meio-dia do fuso da academia: o resultado não depende da hora em que o teste roda.
  const agora = new Date('2026-12-11T12:00:00-04:00').getTime();
  const datas = [1, 2, 3, 5].map(d => new Date(agora - d * 86400000 - H).toISOString());
  const resumo = await comRelogio(agora, async () => {
    for (const dataHora of datas) await enviar(aluno, { tipo: 'Cardio', exercicios: [], dataHora });
    return db.getResumoAluno(aluno.alunoId);
  });
  const esperado = Array.from(new Set(datas.map(diaLocal))).sort();
  assert.deepEqual(resumo.diasAtivos, esperado);
  assert.equal(resumo.streak, 3, 'ontem, anteontem e 3 dias atrás seguidos; hoje ainda sem treino não quebra');
  assert.equal(resumo.treinosHoje.length, 0);
  const fonte = fs.readFileSync(path.join(__dirname, '..', 'backend', 'db-treinos.js'), 'utf8');
  assert.doesNotMatch(fonte, /toLocaleDateString/, 'sem formatador criado por chamada');
  assert.match(fonte, /new Intl\.DateTimeFormat\(/);
});

// Bordas do dia: o "dia" do treino é o do fuso da academia, não o UTC nem o da máquina.
for (const [rotulo, agoraIso, hoje, ontem, anteontem] of [
  ['23:30', '2026-12-11T23:30:00-04:00', '2026-12-11', '2026-12-10', '2026-12-09'],
  ['00:30', '2026-12-12T00:30:00-04:00', '2026-12-12', '2026-12-11', '2026-12-10'],
]) {
  test(`borda: streak e dias ativos corretos com o relógio em ${rotulo} no fuso da academia`, async () => {
    const aluno = await novoAluno();
    const agora = new Date(agoraIso).getTime();
    const meioDia = (dia) => new Date(`${dia}T12:00:00-04:00`).toISOString();
    const r = await comRelogio(agora, async () => {
      await enviar(aluno, { tipo: 'Cardio', exercicios: [], dataHora: meioDia(ontem) });
      await enviar(aluno, { tipo: 'Cardio', exercicios: [], dataHora: meioDia(anteontem) });
      const antes = await db.getResumoAluno(aluno.alunoId);
      await enviar(aluno, { tipo: 'Cardio', exercicios: [], dataHora: new Date(agora).toISOString() });
      return { antes, depois: await db.getResumoAluno(aluno.alunoId) };
    });
    assert.equal(r.antes.streak, 2, `${rotulo}: hoje sem treino não quebra a sequência`);
    assert.equal(r.antes.treinosHoje.length, 0);
    assert.deepEqual(r.antes.diasAtivos, [anteontem, ontem]);
    assert.equal(r.depois.streak, 3, `${rotulo}: treino agora conta como hoje (${hoje})`);
    assert.equal(r.depois.treinosHoje.length, 1);
    assert.deepEqual(r.depois.diasAtivos, [anteontem, ontem, hoje]);
  });
}

test('front: finalizar treino envia só os exercícios concluídos (lista vazia se nenhum)', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'public', 'aluno.js'), 'utf8');
  assert.doesNotMatch(src, /concluidosLista\.length > 0 \? concluidosLista : f\.exercicios/);
  assert.match(src, /exerciciosParaEnviar = concluidosLista\.map/);
});
