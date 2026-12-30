# Playwright e organização dos testes

Este documento descreve como os 58 testes estão distribuídos, como os projetos Playwright (`api` e `e2e`) são configurados, como o isolamento funciona e como os specs validam contrato, tipos estritos e SQLite direto.

## Distribuição dos 58 testes

| Camada / runner | Arquivo | Qtd | O que cobre |
| --- | --- | --- | --- |
| Unitário (`node:test`) | [config-declaration.test.ts](../tests/unit/config-declaration.test.ts) | 7 | Catálogo, referências inexistentes, pagamento padrão e sobrescritas permitidas/proibidas (testes 1–7). |
| Unitário (`node:test`) | [variants-discount.test.ts](../tests/unit/variants-discount.test.ts) | 8 | 5 variantes, variante desconhecida, datas impossíveis de calendário (`M1`) e limites exatos (`M6`: `subtotal == minSubtotalCents`, `expiresAt == referenceDate`, `rawDiscount == capCents`). |
| Unitário (`node:test`) | [seed-manifest.test.ts](../tests/unit/seed-manifest.test.ts) | 7 | Determinismo por `seed`, variação entre seeds, faixas, campos do manifesto, troca de cliente/cupom e placeholders explícitos (testes 14–20). |
| Banco (`node:test`) | [db.test.ts](../tests/api/db.test.ts) | 5 | Persistência com/sem cupom (`NULL`), constraints `CHECK`, `FOREIGN KEY` (item órfão), rollback transacional e ordenação determinística (testes 1–5). |
| API (`node:test`) | [api.test.ts](../tests/api/api.test.ts) | 12 | `GET /health`, `POST /orders` nas 5 variantes, referências inexistentes, rejeição de campos de cenário/totais, `GET /orders/:id`, `GET /orders`, `GET /orders/%` (`A1` → `400 INVALID_ORDER_ID`) e tipos inválidos (`M6`). |
| Integração (`node:test`) | [integration-resolver-api-db.test.ts](../tests/api/integration-resolver-api-db.test.ts) | 5 | Fluxo resolver → API → SQLite para as 5 variantes (testes 16–20). |
| Playwright `api` | [orders-api-db.spec.ts](../tests/playwright/orders-api-db.spec.ts) | 8 | 5 variantes via `APIRequestContext`, determinismo com `seed` fixa, rejeição de campos proibidos e listagem/consulta inexistente. |
| Playwright `e2e` | [orders-ui.spec.ts](../tests/e2e/orders-ui.spec.ts) | 6 | 5 variantes pela tela em Chromium headless (UI + API + SQLite) + ação **Limpar** e isolamento visual. |

Subtotais: `22` unitários + `22` API/banco (`44` via `node:test`) + `8` Playwright `api` + `6` Playwright `e2e` = **58 testes**.

## Configuração do Playwright (`playwright.config.ts`)

O arquivo [playwright.config.ts](../playwright.config.ts) separa dois projetos com execução sequencial e sem retentativas:

- **Configuração global:**
  - `fullyParallel: false`, `workers: 1`, `retries: 0`;
  - `outputDir: "./test-results/playwright-artifacts"`;
  - reporters: `list` no terminal e `html` com `open: "never"` em `./test-results/playwright-report`.
- **Projeto `api` (`tests/playwright/`):**
  - usa somente `APIRequestContext` (sem navegador) com `extraHTTPHeaders: { accept: "application/json" }`.
- **Projeto `e2e` (`tests/e2e/`):**
  - usa somente `chromium` em modo `headless: true`;
  - `screenshot: "only-on-failure"` e `trace: "retain-on-failure"`.

## Fixtures, cenários e isolamento

### Playwright (`tests/playwright/fixtures.ts`)

- `catalog`: carrega `config/catalog.json` a partir de `process.cwd()`.
- `app`: cria diretório temporário único em `os.tmpdir()` (`pw-api-db-*`), abre `orders.sqlite` via `openDatabase`, instancia `createApiServer` com `clock` fixo (`2026-12-30T12:00:00.000Z`) e sobe em `127.0.0.1:0` (porta efêmera). No `finally`, fecha servidor, fecha banco e remove o diretório temporário.
- `api`: cria `APIRequestContext` apontando para `app.baseUrl` com `accept: "application/json"` e descarta ao final.
- `attachManifest`: anexa `manifesto.json` no relatório do Playwright (`testInfo.attach`).

Os cenários declarados usados tanto em `tests/playwright/` quanto em `tests/e2e/` ficam centralizados em [scenarios.ts](../tests/playwright/scenarios.ts).

### Testes `node:test` (`tests/api/helpers.ts`)

`createTempDb()` e `createApiTestContext()` seguem o mesmo padrão: SQLite em diretório temporário (`os.tmpdir()`), servidor em `127.0.0.1:0` e `clock` fixo (`2026-12-30T12:00:00.000Z`), com encerramento e limpeza em `afterEach`.

Em ambas as suítes, `manifestToCreateOrderRequest` converte `ResolvedManifest` em `CreateOrderRequest` **fora** de `src/api/`, preservando a fronteira entre teste e aplicação.

## Validação estrita além do status

Os helpers em [helpers.ts](../tests/playwright/helpers.ts) garantem que os testes Playwright não parem em `status === 201` ou em texto de tela:

- **`assertOrderContract(value)`:** verifica objeto válido, tipos estritos (`string`, `number`, `boolean`, `null` real em `couponCode`), `status === "CREATED"`, `totalCents === subtotalCents - discountCents`, `roundingPolicy` (`Math.round` / `placeholder`), `discountMeta` quando não nulo e `lineTotalCents === quantity * unitPriceCents` em cada item.
- **`assertErrorContract(value, expectedCode)`:** exige `{ error: { code, message } }` com `code` igual ao esperado e `message` não vazia.
- **`queryOrderDirectSqlite(db, orderId)` e `countDirectSqlite(db)`:** executam `SELECT` direto no SQLite (detalhes em [sqlite.md](./sqlite.md)) para confirmar valores, `NULL` real e contagem `0` após recusas.

Nos specs E2E ([orders-ui.spec.ts](../tests/e2e/orders-ui.spec.ts)), cada cenário positivo valida as 3 camadas juntas: painel visual da tela, respostas de `POST /orders` + `GET /orders/:id` e `SELECT` direto no SQLite.

## Artefatos em `test-results/`

- `test-results/playwright-artifacts/`: screenshots e traces gerados em caso de falha no projeto `e2e`.
- `test-results/playwright-report/`: relatório HTML gerado pelo Playwright (com os `manifesto.json` anexados).
- O diretório `test-results/` inteiro está listado em `.gitignore` e não é versionado.

## Referências relacionadas

- [arquitetura.md](./arquitetura.md) — camadas e fronteiras do projeto.
- [fluxo-de-massa-e-resolver.md](./fluxo-de-massa-e-resolver.md) — declaração, `seed`, variantes e manifesto.
- [api.md](./api.md) — contrato HTTP validado pelos testes.
- [sqlite.md](./sqlite.md) — schema, constraints e `SELECT` direto.
- [tela.md](./tela.md) — `data-testid` e estados da tela usados no E2E.
- [operacao-local.md](./operacao-local.md) — comandos para rodar cada suíte.
