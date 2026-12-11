/*
  Fila em memória por chave (ex.: um aluno): tarefas da mesma chave rodam uma de cada vez, na ordem de chegada;
  chaves diferentes não esperam umas pelas outras. Vale dentro de UM processo (o servidor roda em um só);
  falha de uma tarefa rejeita só ela e não trava as seguintes. A chave sai do mapa quando a fila esvazia.
*/

const filas = new Map();

function emSerie(chave, tarefa) {
  const anterior = filas.get(chave) || Promise.resolve();
  const atual = anterior.then(() => tarefa());
  const marcador = atual.then(() => {}, () => {});
  filas.set(chave, marcador);
  marcador.then(() => { if (filas.get(chave) === marcador) filas.delete(chave); });
  return atual;
}

function tamanhoFilas() { return filas.size; }

module.exports = { emSerie, tamanhoFilas };
