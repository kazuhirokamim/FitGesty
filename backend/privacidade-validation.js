/*
  =============================================================================
  FitGesty — Pedidos de privacidade (LGPD): acesso, correção ou exclusão.
  Pedido feito pelo próprio titular dentro do sistema. Valida no servidor.
  =============================================================================
*/

const TIPOS_PEDIDO = ['acesso', 'correcao', 'exclusao'];
const ACADEMIA_MAX = 80;
const PRIVACIDADE_STATUS = ['aberto', 'em_analise', 'concluido'];

function validatePedidoPrivacidade(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const nome = typeof p.nome === 'string' ? p.nome.trim() : '';
  if (nome.length < 2 || nome.length > 120) {
    return { error: 'Informe seu nome (de 2 a 120 caracteres).' };
  }
  const contato = typeof p.contato === 'string' ? p.contato.trim() : '';
  if (!contato || contato.length > 160) {
    return { error: 'Informe o WhatsApp ou o e-mail usado no cadastro.' };
  }
  const digitos = contato.replace(/\D/g, '');
  const ehEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(contato);
  const ehTelefone = !/[a-zA-Z@]/.test(contato) && (digitos.length === 10 || digitos.length === 11);
  if (!ehEmail && !ehTelefone) {
    return { error: 'Contato inválido: informe um e-mail ou um WhatsApp com DDD.' };
  }
  if (!TIPOS_PEDIDO.includes(p.tipo)) {
    return { error: 'Escolha o tipo do pedido: acesso, correção ou exclusão.' };
  }
  const observacao = typeof p.observacao === 'string' ? p.observacao.trim() : '';
  if (observacao.length > 500) {
    return { error: 'A observação deve ter no máximo 500 caracteres.' };
  }
  // Academia (opcional): a academia é a controladora dos dados do aluno, então o pedido a identifica. A tabela
  // não tem coluna própria (sem mudança de schema): vai como prefixo "Academia: X" do texto do pedido.
  if (p.academia !== undefined && p.academia !== null && typeof p.academia !== 'string') {
    return { error: 'Informe o nome da academia como texto.' };
  }
  const academia = String(p.academia || '').replace(/\s+/g, ' ').trim();
  if (academia.length > ACADEMIA_MAX) {
    return { error: `O nome da academia deve ter no máximo ${ACADEMIA_MAX} caracteres.` };
  }
  const texto = academia ? `Academia: ${academia}${observacao ? ` | ${observacao}` : ''}` : observacao;
  if (texto.length > 500) {
    return { error: 'A mensagem, somada ao nome da academia, deve ter no máximo 500 caracteres.' };
  }
  return {
    value: {
      nome,
      contato: ehEmail ? contato.toLowerCase() : digitos,
      tipo: p.tipo,
      observacao: texto || null
    }
  };
}

module.exports = { validatePedidoPrivacidade, TIPOS_PEDIDO, PRIVACIDADE_STATUS };
