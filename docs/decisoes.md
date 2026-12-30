# Decisões

## 2026-12-30 — Projeto sintético separado

O projeto nasce separado do template público e de qualquer contexto corporativo. O template guarda o método; este repositório guarda a prova executável.

## 2026-12-30 — Domínio de pedidos com desconto

Pedidos com desconto provam configuração, resolver, API, banco e assert de regra sem carregar contexto de trabalho real.

## 2026-12-30 — Stack enxuta

TypeScript, Node, SQLite local e Playwright. Sem framework pesado na primeira fatia.

## 2026-12-30 — Fatia 1 sem API

A primeira fatia prova configuração, declaração de cenário, resolver, seed e manifesto com testes unitários. API e banco entram na Fatia 2.

## 2026-12-30 — Valores monetários em centavos inteiros

Usei centavos inteiros neste projeto sintético em JavaScript/SQLite para evitar erro de ponto flutuante, manter soma e total exatos, permitir constraints `CHECK` simples no banco e deixar o arredondamento apenas na regra percentual do cupom. Em sistemas reais também se usa decimal fixo em banco/backend (`DECIMAL`, `BigDecimal`, `decimal`), então a massa e a validação devem seguir o padrão monetário oficial de cada projeto.

## 2026-12-30 — `node:sqlite` nativo experimental

Na Fatia 2, a persistência passou a usar `node:sqlite` (`DatabaseSync`) nativo do Node `22.13+`, junto de `node:http`, `node:crypto` e `node:test`. Isso evita dependências nativas extras neste projeto sintético, aceitando em troca o `ExperimentalWarning` emitido no console.

## 2026-12-30 — Fonte única da regra de desconto

A lógica de cupom e arredondamento (`Math.round`, marcado como placeholder) foi extraída para `applyCouponDiscount` em `src/resolver/discount.ts`. Tanto o resolver quanto a API reutilizam essa função, evitando divergência entre o valor esperado no manifesto e o valor aplicado no `POST /orders`.

## 2026-12-30 — Fronteira de API e tela sem cenário

`POST /orders` aceita apenas o contrato de criação de pedido e recusa campos de cenário ou totais calculados (`variant`, `seed`, `scenarioName`, `placeholders`, `subtotalCents`, `discountCents`, `totalCents`) com `400` (`UNKNOWN_FIELD`). A conversão entre manifesto e payload fica nos helpers de teste, fora de `src/api/`. A tela também não conhece cenário, variante, `seed` nem manifesto.

## 2026-12-30 — `referenceDate` fixa e validação de calendário real

A expiração de cupom compara `expiresAt` com uma `referenceDate` ISO explícita (ou o padrão em `config/catalog.json`), sem depender do relógio do sistema. Na correção posterior da Fatia 1, `validateReferenceDate` passou a recusar datas inexistentes no calendário (como `2026-02-31`, `2026-02-29` e `2026-04-31`) mantendo anos bissextos válidos (`2024-02-29`).

## 2026-12-30 — `unitPriceCents` opcional como placeholder sintético

`unitPriceCents` é aceito de forma opcional em `POST /orders` e na tela (dentro de `catalog.ranges.unitPriceCents`) apenas para espelhar `overrides` e randomização das Fatias 1–3. Quando omitido, a API usa `basePriceCents` do catálogo. Em produção, preço unitário deveria vir exclusivamente do servidor.

## 2026-12-30 — `status` fixo em `CREATED`

O pedido nasce sempre com status `CREATED`, reforçado por constraint `CHECK` no SQLite. É um placeholder de ciclo de vida inicial: não há edição, pagamento posterior nem cancelamento de pedido no escopo atual.

## 2026-12-30 — `GET /catalog` restrito a opções públicas

Para alimentar a tela mínima sem vazar detalhes internos do catálogo, `GET /catalog` retorna apenas `customers`, `products`, `paymentMethods`, `defaults` e `ranges`. Campos internos como `placeholders` e a lista de regras de `coupons` ficam fora dessa resposta.

## 2026-12-30 — Tela mínima HTML/CSS/JS vanilla

A Fatia 4 foi entregue como uma única página em `src/web/index.html`, sem framework frontend nem etapa extra de build. Como `tsc` não copia `.html` para `dist/`, `src/api/server.ts` resolve o arquivo a partir de `process.cwd()` (ou `webIndexPath` injetável nas opções do servidor).

## 2026-12-30 — Projetos Playwright separados e Chromium único

`playwright.config.ts` separa dois projetos: `api` (`tests/playwright/`, somente `APIRequestContext`, sem navegador) e `e2e` (`tests/e2e/`, apenas Chromium headless). A execução é determinística e sequencial (`fullyParallel: false`, `workers: 1`, `retries: 0`), com `screenshot: "only-on-failure"` e `trace: "retain-on-failure"` no projeto `e2e`.

## 2026-12-30 — Isolamento por teste e artefatos fora do Git

Cada teste cria seu próprio banco SQLite em diretório temporário (`os.tmpdir()`) e sobe o servidor em `127.0.0.1:0` (porta efêmera), com `clock` fixo nos helpers e fixtures. Tudo é encerrado e removido ao final do teste. Artefatos gerados (manifestos, report HTML, screenshots, traces e o banco local de `scripts/start.ts`) ficam em `test-results/`, ignorado pelo Git.

## 2026-12-30 — Erros padronizados e correções de robustez

Erros da API usam sempre `{ error: { code, message } }`. Nas correções posteriores às Fatias 2 e 3, `GET /orders/%` passou a responder `400` (`INVALID_ORDER_ID`) em vez de `500`, e payloads com tipos inválidos passaram a ser barrados explicitamente com `400` sem gravar no banco. Como a API reaproveita `ResolverError`, alguns códigos de validação de entrada ainda mantêm termos herdados do resolver (`INVALID_SCENARIO`, `OVERRIDE_INVALID_VALUE`, `OVERRIDE_OUT_OF_RANGE`).

## 2026-12-30 — Evidência por cenário em sucesso e falha

Nas Fatias E1–E4, todo teste Playwright (`api` e `e2e`) passou a gerar um pacote autocontido em `test-results/evidence/<project>/<slug>/` e anexar os arquivos no relatório HTML tanto no sucesso quanto na falha (com `ui-final.png` no `e2e` e sem abrir navegador no `api`). O funcionamento em falha está comprovado no unitário e em cenário controlado E2E isolado em `os.tmpdir()`.

## 2026-12-30 — Allowlist de headers e sanitização nas evidências

`http-exchanges.json` registra apenas headers presentes em `SAFE_HEADER_ALLOWLIST` (`accept` e `content-type`), descartando headers sensíveis (`authorization`, `cookie`, `set-cookie`, `x-api-key`). Os 4 JSONs do pacote não serializam caminhos pessoais (`os.tmpdir()`, `os.homedir()`, `process.cwd()`, `dbPath`), já que em repositório público qualquer conta autenticada no GitHub pode baixar artefatos do CI.

## 2026-12-30 — `provesNoPersistence` estrito com `not_queried` e `null`

Na correção das Fatias E1–E4, `provesNoPersistence` passou a ser `true` somente com consulta real ao SQLite (`verificationStatus: "verified"`), `counts: { orders: 0, orderItems: 0 }` e ao menos uma troca HTTP de erro (`status >= 400`). Banco vazio sem erro HTTP resulta em `false`; ausência de consulta ao SQLite grava `verificationStatus: "not_queried"`, `counts: null` e `provesNoPersistence: null`.

## 2026-12-30 — CI com artefatos em sucesso e falha

`.github/workflows/ci.yml` executa `npm ci`, `npm run typecheck`, `npm run test:all` (82 testes) e `npm run report:evidence` (`if: ${{ !cancelled() }}`) em `push` e `pull_request` para `main`, com `permissions: { contents: read }`. Os 2 artefatos (`test-results/evidence/` contendo `index.html` e `test-results/playwright-report/`) são publicados com `if: ${{ !cancelled() }}` e `if-no-files-found: warn`, garantindo coleta tanto em sucesso quanto em falha.

## 2026-12-30 — Retenção de 14 dias nos artefatos de CI

Os dois artefatos publicados pelo workflow (`evidence-run-...` e `playwright-report-run-...`) usam `retention-days: 14`, mantendo janela suficiente para revisão de PRs e execuções recentes sem retenção indefinida.

## 2026-12-30 — Actions em runtime Node 24 mantendo o projeto em Node 22

O workflow usa `actions/checkout@v7`, `actions/setup-node@v7`, `actions/cache@v6` e `actions/upload-artifact@v7` (compatíveis com o runtime Node 24 do GitHub Actions), enquanto `setup-node` (`node-version: "22"`) e `package.json` (`engines.node: ">=22.13.0"`) mantêm a execução do projeto e dos 82 testes em Node.js `22`. As actions seguem referenciadas por tag major, sem pin por SHA (limite registrado em [limites-e-licoes-ia.md](./limites-e-licoes-ia.md)).

## 2026-12-30 — Relatório HTML estático dentro do artefato `evidence`

Na Fatia R1, optei por um único arquivo HTML estático (`test-results/evidence/index.html`, CSS inline, zero dependências, zero CDN e zero `<script>`) gravado na raiz do próprio artefato `evidence`, com links relativos `./<project>/<slug>/<arquivo>`. Assim o relatório abre direto de um único `.zip`, sem criar um 3º artefato separado nem duplicar PNGs e JSONs no CI.

## 2026-12-30 — Geração do relatório no CI em falha e defesa em profundidade

O step `npm run report:evidence` roda com `if: ${{ !cancelled() }}` antes do upload de `evidence`, para consolidar inclusive runs vermelhos. Como defesa em profundidade (de caráter **best effort**, mantendo a exigência de dados sintéticos), o gerador aplica meta tag CSP restritiva, coage/escapa campos numéricos e de status, valida forma interna com `try/catch` por pacote, reaplica a allowlist de headers (`accept`, `content-type`), mascara chaves sensíveis por substring segura e `Bearer ` como `[REDACTED]`, remove caminhos pessoais e valida assinatura PNG e nomes seguros. Relatório vazio pode ser gerado com aviso quando não há pacotes.
