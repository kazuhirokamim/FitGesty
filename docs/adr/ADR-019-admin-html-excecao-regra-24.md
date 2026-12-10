---
numero: 19
titulo: Exceção à Regra #24 para admin.html sem Divisão em Parciais
status: Aprovado
data: 2026-12-10
autores: ["founder"]
aplica_a: ["frontend/public/admin.html", "frontend/public/admin.js", "frontend/public/fg-acoes.js"]
tags: ["frontend", "limite-de-linhas", "excecao", "manutencao"]
---

# ADR-019: Exceção à Regra #24 para admin.html sem Divisão em Parciais

## Decisão (Y-Statement)

No contexto de manutenção do painel administrativo `frontend/public/admin.html` (954 linhas, somente marcação HTML, com scripts e estilos já em arquivos externos), enfrentando a regra de limite de 700 linhas por arquivo (Regra #24, pensada para código) e o fato de que dividir a marcação exigiria carregar parciais via JavaScript ou uma etapa de build, decidimos por manter o arquivo único e aceitar a exceção à Regra #24 aprovada pelo founder em 10/12/2026, para alcançar comportamento inalterado do painel e zero dependência de build, aceitando que o arquivo continue acima do orçamento de linhas até que o painel ganhe um build.

## Contexto

- `admin.html` é marcação pura: não há `<script>` inline nem bloco `<style>`. Os 5 `<script>` são `src=` externos (`session.js`, `auth-guard.js`, `theme-manager.js`, `fg-acoes.js`, `admin.js`) e os estilos são `<link>` externos. A lógica já está fora do HTML e coberta pela guarda de CSP.
- Dividir a marcação exigiria carregar parciais em tempo de execução (por exemplo, `fetch` de fragmentos HTML com injeção no DOM) ou uma etapa de build que monte o HTML final. Ambas mudam o comportamento do painel: a ordem de carregamento, o momento em que os elementos existem para `admin.js` e `fg-acoes.js`, e o caminho de entrega do arquivo. A segunda ainda introduz dependência de build em um projeto de zero dependências.
- A Regra #24 limita arquivos a 700 linhas para código. Marcação estática linear, sem lógica, não ganha clareza real com a divisão no estado atual do projeto.

## Opções Consideradas

1. **Manter o arquivo único (escolhida):** preserva o comportamento atual e a ausência de build. Exige exceção formal à Regra #24.
2. **Dividir em parciais carregados por JavaScript:** cumpre o limite de linhas, mas altera a ordem de inicialização e o momento de existência dos elementos. Rejeitada por mudar o comportamento do painel.
3. **Etapa de build que monta o HTML final:** cumpre o limite no código-fonte, mas introduz dependência de build no projeto. Rejeitada nesta fase.

## Consequências

### Positivas

- Nenhuma mudança de comportamento no painel administrativo: a ordem de carregamento e a estrutura do DOM permanecem as mesmas.
- Zero dependência nova e zero etapa de build, mantendo o princípio de projeto sem dependências.
- Scripts e estilos seguem separados, então a lógica continua fora do HTML.

### Negativas

- `admin.html` continua acima do orçamento de 700 linhas da Regra #24, o que exige lembrar esta exceção em revisões futuras.
- Edições na marcação exigem navegar em um arquivo longo.

### Neutras/Riscos Mitigados

- **Revisitar quando o painel ganhar build:** se o painel passar a ter uma etapa de build (ou um mecanismo de composição de parciais aprovado em ADR próprio), o arquivo deve ser dividido e esta exceção revogada.
- **Escopo da exceção:** vale somente para `frontend/public/admin.html`. Qualquer outro arquivo continua sujeito à Regra #24.
