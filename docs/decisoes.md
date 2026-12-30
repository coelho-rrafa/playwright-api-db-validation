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
