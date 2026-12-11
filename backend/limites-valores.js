/*
  Limites de valores monetários vindos do cliente (planos, despesas). "1e999" vira Infinity em Number(),
  que passa em ">= 0" e sairia como null no JSON; por isso todo valor passa por Number.isFinite e por um teto.
*/

const PRECO_PLANO_MAX = 100000;
const DESPESA_MENSAL_MAX = 10000000;

// Número finito entre 0 e o teto (aceita texto numérico, como o formulário envia).
function valorEntre0e(valor, teto) {
  const n = Number(valor);
  return Number.isFinite(n) && n >= 0 && n <= teto;
}

// Para gravar: não finito ou inválido vira 0; acima do teto vira o teto.
function limitarValor(valor, teto) {
  const n = Number(valor);
  if (!Number.isFinite(n)) return 0;
  return Math.min(teto, Math.max(0, n));
}

module.exports = { PRECO_PLANO_MAX, DESPESA_MENSAL_MAX, valorEntre0e, limitarValor };
