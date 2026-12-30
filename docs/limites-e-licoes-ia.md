# Limites e lições de uso de IA

Este documento registra o que este projeto **não** representa ou suporta e as lições práticas obtidas ao construí-lo com apoio de IA em fatias pequenas.

## Limites honestos do escopo sintético

- **Dados 100% sintéticos:** clientes, produtos, cupons, valores e datas são fictícios. Não representa sistema real, empresa nem regra fiscal/financeira de produção.
- **Placeholders declarados:** sem fonte de negócio aprovada, estão marcados explicitamente como placeholder:
  - faixas `ranges.quantity` (`1..5`) e `ranges.unitPriceCents` (`1000..30000`);
  - `allowedOverrides` (`quantity`, `unitPriceCents`);
  - `defaults.referenceDate` (`2026-12-30`);
  - política de arredondamento (`Math.round`);
  - `status` fixo em `CREATED` (ciclo de vida inicial);
  - `observacaoPlaceholder` (sem efeito de regra).
- **Centavos inteiros:** escolha local para JavaScript/SQLite evitando ponto flutuante e simplificando constraints `CHECK`. Em sistemas reais que usam decimal fixo (`DECIMAL`, `BigDecimal`, `decimal`), a massa e as validações devem seguir o padrão monetário oficial do projeto.
- **`unitPriceCents` opcional na entrada:** aceito em `POST /orders` e na tela apenas para espelhar `overrides`/randomização das Fatias 1–3. Em produção, preço unitário deve vir exclusivamente do servidor.
- **Vocabulário de erro compartilhado:** como `src/api/pricing.ts` reutiliza `ResolverError`, alguns erros de validação HTTP ainda usam nomes herdados do resolver (`INVALID_SCENARIO`, `OVERRIDE_INVALID_VALUE`, `OVERRIDE_OUT_OF_RANGE`).
- **Premissa de diretório raiz:** scripts, servidor e fixtures carregam `config/catalog.json` e `src/web/index.html` a partir de `process.cwd()`.
- **Dependência experimental:** `node:sqlite` é módulo nativo experimental no Node `22.13+` e emite `ExperimentalWarning` no console.

## O que não serve para produção

- Sem autenticação nem autorização.
- Sem limite de tamanho para corpo JSON nem quantidade máxima de itens por pedido.
- Sem idempotência, controle de concorrência alta ou pool de conexões.
- Sem edição, pagamento posterior ou cancelamento de pedido.
- Sem migrações versionadas de schema SQLite.
- Sem build/bundling de frontend, responsividade avançada ou testes em múltiplos navegadores (apenas Chromium headless).
- Workflow `.github/workflows/ci.yml` referencia actions por tag major (`@v6`/`@v7`), sem pin por commit SHA completo.
- `npm run test:all` executa as camadas Playwright/E2E duas vezes (~2× de custo nessas camadas) porque `test:evidence` reexecuta o Playwright em diretório isolado.
- `test-results/evidence/` limpa apenas a pasta do próprio teste ao iniciar; não há limpeza global automática local para pastas de testes renomeados ou removidos. Por isso, **pacotes antigos locais podem aparecer no relatório `test-results/evidence/index.html`** até limpeza manual do diretório (no CI o diretório sempre começa limpo).
- A verificação automatizada de higiene (allowlist de headers e ausência de caminhos pessoais) cobre os 4 arquivos JSON do pacote e o HTML gerado (que também aplica CSP restritivo, escapa/coage valores, redige chaves sensíveis por substring segura e `Bearer ` e valida assinatura PNG de 8 bytes). A redação de segredos e a remoção de caminhos pessoais são **best effort** — não substituem a regra de usar exclusivamente dados sintéticos.
- Limites conscientes ainda fora de escopo no gerador de relatório (Fatia R2): validação profunda da estrutura interna de arquivos PNG (além da assinatura de 8 bytes), proteção específica contra symlinks dentro do pacote, defesa contra JSONs com recursão extrema e deduplicação de entradas repetidas em `evidence.json.files[]`.
- Um relatório vazio (`test-results/evidence/index.html`) pode ser gerado com aviso explícito quando o diretório de evidências ainda não existe ou não contém pacotes.

## Lições práticas de uso de IA neste projeto

As lições abaixo vêm diretamente da forma como este repositório foi construído e verificado:

1. **Fatias pequenas com checkpoint evitam retrabalho:** separar resolver (Fatia 1), API + SQLite (Fatia 2), Playwright API (Fatia 3), tela + E2E (Fatia 4) e documentação em etapas pequenas manteve cada diff curto e revisável.
2. **Lista de testes aprovada antes do código:** definir o comportamento esperado e os casos de recusa antes de implementar ajudou a manter cada variante com regra explícita, sem cair em comportamento padrão escondido.
3. **Separar massa de teste da aplicação:** impedir a API e a tela de aceitar `variant`, `seed`, `scenarioName` ou totais calculados evitou atalhos de teste dentro da aplicação.
4. **Nomear placeholders em vez de inventar regra:** marcar `Math.round`, faixas, `referenceDate` e `unitPriceCents` como placeholders deixou claro o que é premissa sintética e o que exigiria definição de negócio real.
5. **Não parar no status HTTP nem no texto da tela:** validar contrato completo, tipos estritos (ex.: `null` real) e `SELECT` direto no SQLite garante prova real de persistência e de ausência de gravação em erros.
6. **Revisar casos de borda depois do primeiro verde:** as correções posteriores às primeiras fatias pegaram lacunas concretas que passaram nos cenários felizes:
   - datas impossíveis de calendário (`M1`: `2026-02-31`, `2026-02-29`, `2026-04-31`);
   - limites exatos (`M6`: `subtotal == minSubtotalCents`, `expiresAt == referenceDate`, `rawDiscount == capCents` com `capApplied = false`);
   - entrada malformada na URL (`A1`: `GET /orders/%` retornando `400 INVALID_ORDER_ID` em vez de `500`);
   - payloads com tipos inválidos (`M6` na API: `null`, array, número como string, decimal em inteiro).
7. **Reutilizar uma fonte única de regra:** extrair `applyCouponDiscount` para ser usada tanto pelo resolver quanto pela API evitou divergência entre o manifesto esperado e o valor realmente persistido.

### Observação prática do autor (alocação de modelo)

Como observação de condução das sessões — **sem evidência direta registrada no código ou histórico Git** — modelos econômicos tendem a funcionar bem em fatias pequenas, guiadas por critério claro e checkpoint, enquanto modelos mais fortes agregam mais valor em revisão independente e decisões difíceis de desenho ou risco. Nessa visão, o custo real se mede por resultado aceito sem retrabalho, não por prompt isolado.

## Referências relacionadas

- [arquitetura.md](./arquitetura.md) — visão geral e fronteiras.
- [decisoes.md](./decisoes.md) — registro das decisões técnicas.
- [fluxo-de-massa-e-resolver.md](./fluxo-de-massa-e-resolver.md) — regras e placeholders do resolver.
- [playwright-e-testes.md](./playwright-e-testes.md) — cobertura atual dos 82 testes.
- [operacao-local.md](./operacao-local.md) — pré-requisitos e avisos de execução.
