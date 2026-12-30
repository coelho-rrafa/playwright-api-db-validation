# Playwright e organização dos testes

Este documento descreve como os 82 testes estão distribuídos, como os projetos Playwright (`api` e `e2e`) são configurados, como o isolamento funciona, como os specs validam contrato, tipos estritos e SQLite direto, como o pacote e o relatório HTML de evidências são gerados e como o CI executa a suíte.

## Distribuição dos 82 testes

| Camada / runner | Arquivo | Qtd | O que cobre |
| --- | --- | --- | --- |
| Unitário (`node:test`) | [config-declaration.test.ts](../tests/unit/config-declaration.test.ts) | 7 | Catálogo, referências inexistentes, pagamento padrão e sobrescritas permitidas/proibidas (testes 1–7). |
| Unitário (`node:test`) | [variants-discount.test.ts](../tests/unit/variants-discount.test.ts) | 8 | 5 variantes, variante desconhecida, datas impossíveis de calendário (`M1`) e limites exatos (`M6`: `subtotal == minSubtotalCents`, `expiresAt == referenceDate`, `rawDiscount == capCents`). |
| Unitário (`node:test`) | [seed-manifest.test.ts](../tests/unit/seed-manifest.test.ts) | 7 | Determinismo por `seed`, variação entre seeds, faixas, campos do manifesto, troca de cliente/cupom e placeholders explícitos (testes 14–20). |
| Unitário (`node:test`) | [evidence-packager.test.ts](../tests/unit/evidence-packager.test.ts) | 6 | Empacotador de evidência (Fatias E1/E4): slug seguro/anti-colisão, allowlist de headers e proteção contra caminhos pessoais, sucesso, erro com múltiplos subcasos, `not_applicable`/falha e regra estrita de `provesNoPersistence` (`M3`). |
| Unitário (`node:test`) | [evidence-report.test.ts](../tests/unit/evidence-report.test.ts) | 11 | Gerador HTML estático de relatório (Fatias R1a/R2): sucesso `api`/`e2e`, cenário negativo com `provesNoPersistence: true`, falha real com `not_queried`/`null`, diretório ausente/vazio, pacote incompleto/JSON inválido, screenshot ausente/PNG inválido/path traversal, defesa em profundidade, escape HTML, CSP + coerção numérica/status, formato interno inválido (`try/catch`) e redação por substring segura. |
| Banco (`node:test`) | [db.test.ts](../tests/api/db.test.ts) | 5 | Persistência com/sem cupom (`NULL`), constraints `CHECK`, `FOREIGN KEY` (item órfão), rollback transacional e ordenação determinística (testes 1–5). |
| API (`node:test`) | [api.test.ts](../tests/api/api.test.ts) | 12 | `GET /health`, `POST /orders` nas 5 variantes, referências inexistentes, rejeição de campos de cenário/totais, `GET /orders/:id`, `GET /orders`, `GET /orders/%` (`A1` → `400 INVALID_ORDER_ID`) e tipos inválidos (`M6`). |
| Integração (`node:test`) | [integration-resolver-api-db.test.ts](../tests/api/integration-resolver-api-db.test.ts) | 5 | Fluxo resolver → API → SQLite para as 5 variantes (testes 16–20). |
| Playwright `api` | [orders-api-db.spec.ts](../tests/playwright/orders-api-db.spec.ts) | 8 | 5 variantes via `APIRequestContext`, determinismo com `seed` fixa, rejeição de campos proibidos e listagem/consulta inexistente. |
| Playwright `e2e` | [orders-ui.spec.ts](../tests/e2e/orders-ui.spec.ts) | 6 | 5 variantes pela tela em Chromium headless (UI + API + SQLite) + ação **Limpar** e isolamento visual. |
| Evidência integrado (`node:test`) | [evidence-integration.test.ts](../tests/evidence/evidence-integration.test.ts) | 7 | **Reexecuta Playwright (`api` + `e2e`, exigindo Chromium)** + cenário controlado de falha E2E ([controlled-failure.spec.ts](../tests/evidence/controlled-failure.spec.ts)) + geração e CLI do relatório HTML sobre pacotes reais em `os.tmpdir()`. |

Subtotais: `39` unitários + `22` API/banco (`61` via `node:test`) + `8` Playwright `api` + `6` Playwright `e2e` + `7` integrados de evidência (`node:test`) = **82 testes**.

> **Custo de execução:** `npm run test:evidence` reexecuta toda a suíte Playwright (`api` + `e2e`, exigindo Chromium) mais uma execução controlada de falha E2E. Por isso, `npm run test:all` custa aproximadamente **2×** nas camadas Playwright/E2E.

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
- `api`: cria `APIRequestContext` apontando para `app.baseUrl` com `accept: "application/json"`, envolve o contexto em um proxy fino que registra automaticamente cada troca HTTP (`source: "api_fixture"`) em `evidence` e descarta o contexto ao final (sem abrir navegador).
- `evidence`: fixture automática (`auto: true`, implementada em [evidence.ts](../tests/playwright/evidence.ts)) que depende de `app`, coleta manifesto, trocas HTTP e `SELECT` direto no SQLite antes de `app` fechar o banco e anexa todos os arquivos do pacote ao relatório HTML via `testInfo.attach`.
- `attachManifest`: registra o `ResolvedManifest` no coletor `evidence` (gerando `manifest.json` no pacote e anexando-o no relatório).

### Playwright E2E ([tests/e2e/fixtures.ts](../tests/e2e/fixtures.ts))

Estende o `test` base exclusivamente para o projeto `e2e` (mantendo o projeto `api` 100% sem navegador):

- `_e2eEvidenceBridge`: fixture automática (`auto: true`) que observa `page.on("response", ...)` filtrando apenas `/orders` e `/orders/*` (`source: "browser_ui"`), aguarda as leituras pendentes no teardown e captura `ui-final.png` (`fullPage: true`) tanto no sucesso quanto na falha.
- `captureUiScreenshot(label)`: captura screenshots intermediárias nomeadas (`ui-<label>.png`) para testes com mais de um subcaso na mesma página (ex.: Teste 5 E2E).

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

## Pacote de evidência por cenário (Fatia E1)

Todo teste Playwright (`api` e `e2e`) gera um pacote de evidência autocontido **tanto no sucesso quanto na falha** (independentemente de `screenshot: "only-on-failure"` ou `trace: "retain-on-failure"` no `playwright.config.ts`).

### Onde fica e integração com CI

- **Pasta local (fora do Git):** `test-results/evidence/<project>/<slug>/`, coberta por `test-results/` em `.gitignore` e pronta para publicação como artefato único de CI.
- **Relatório HTML do Playwright:** no teardown, todos os arquivos do pacote também são anexados ao teste via `testInfo.attach(...)`.
- **Execução isolada nos testes integrados (`M1`):** `tests/evidence/evidence-integration.test.ts` redireciona `EVIDENCE_OUTPUT_DIR`, `--output`, `--reporter=list` e `PLAYWRIGHT_HTML_REPORT` para subdiretórios temporários em `os.tmpdir()`. Isso garante que a execução aninhada **não** sobrescreva `test-results/evidence/`, `test-results/playwright-artifacts/` nem `test-results/playwright-report/` da execução principal (e o Teste 10 verifica que o `index.html` principal permanece inalterado).

### Contrato dos 4 arquivos JSON + screenshots

| Arquivo | O que contém | Regras |
| --- | --- | --- |
| `evidence.json` | Índice e amarração: `schemaVersion`, `project` (`api` \| `e2e`), `specFile` (relativo com `/`), `testTitle`, `slug`, `status`, `durationMs`, `scenarios[]`, `manifestStatus`, `httpExchangeCount`, `dbVerificationStatus` (`verified` \| `not_queried`), `dbCounts` (objeto ou `null`), `provesNoPersistence` (`boolean` ou `null`) e `files[]`. | Sempre presente. |
| `manifest.json` | Envelope explícito de resolução: `status: "resolved"` (`manifests[]`), `status: "rejected_by_resolver"` (`entries[]` com `scenario` e `{ code, message }`) ou `status: "not_applicable"` (com `reason`). | Sempre presente, mesmo sem `ScenarioDeclaration`. Múltiplos subcasos acumulam em `entries[]` sem sobrescrita. |
| `http-exchanges.json` | Lista sequencial (`sequence: 1..N`) com `source` (`api_fixture` \| `browser_ui`), `request` (`method`, `path`, `headers`, `body`) e `response` (`status`, `headers`, `body`). | Sempre presente. No projeto `e2e`, captura **apenas** `/orders` e `/orders/*` (ignora `/` e `/catalog`). |
| `db-verification.json` | `verificationStatus` (`verified` \| `not_queried`), `counts` (`{ orders, orderItems }` ou `null`), `provesNoPersistence` (`boolean` ou `null`), `orders[]` (preservando `null` real) e `orderItems[]` (com `order_id`). | Sempre presente. Nunca grava `dbPath`. Sem consulta real ao SQLite, retorna `not_queried` com `counts: null` e `provesNoPersistence: null`. |
| `ui-final.png` (+ `ui-<etapa>.png`) | Capturas `fullPage: true` da página, inclusive quando o teste passa. | Somente no projeto `e2e`. Projeto `api` nunca abre navegador nem gera `.png`. |

### Prova de ausência de gravação em cenários de erro (`M3`)

Nos cenários negativos (`abaixo_do_minimo`, `cupom_invalido` e fronteira de campos proibidos `400 UNKNOWN_FIELD`):

- `manifest.json` registra `status: "rejected_by_resolver"` com cada erro do resolver (no Teste 5, acumula `COUPON_NOT_FOUND` e `COUPON_EXPIRED` em `entries[]`) ou `status: "not_applicable"` com `reason` nos testes sem `ScenarioDeclaration`.
- `http-exchanges.json` registra cada requisição e sua resposta real de erro (`422`, `404` ou `400`) no formato `{ error: { code, message } }`.
- `db-verification.json` só marca `provesNoPersistence: true` quando há **consulta real ao SQLite** (`verificationStatus: "verified"`), `counts: { orders: 0, orderItems: 0 }` **e** ao menos uma troca HTTP de erro (`status >= 400`). Banco vazio sem erro HTTP resulta em `provesNoPersistence: false`; ausência de consulta ao banco resulta em `verificationStatus: "not_queried"`, `counts: null` e `provesNoPersistence: null`.
- No E2E, `ui-final.png` registra o painel de erro visível; no Teste 5 (`cupom_invalido`), também são gravadas `ui-01-cupom-inexistente.png` e `ui-02-cupom-expirado.png`.

### Nível de prova para falha de teste (`M4`)

A geração do pacote com `status: "failed"` está comprovada em dois níveis automatizados locais e em uma verificação de CI:

1. **Unitário (`tests/unit/evidence-packager.test.ts`, Teste 5):** valida `EvidenceCollector.finalize({ status: "failed" })` sem banco (`not_queried`, `counts: null`, `provesNoPersistence: null`).
2. **E2E controlado no Playwright (`tests/evidence/evidence-integration.test.ts`, Teste 10):** executa [controlled-failure.spec.ts](../tests/evidence/controlled-failure.spec.ts) com config temporário isolado, confirma exit code ≠ 0 e valida `evidence.json` (`status: "failed"`), `manifest.json` (`resolved`), `http-exchanges.json` (`browser_ui`, `POST /orders` `201`), `db-verification.json` (`verified`, `{ orders: 1, orderItems: 1 }`, `provesNoPersistence: false`) e `ui-final.png` válido.
3. **CI (PR efêmero de verificação):** comprovou publicação dos 2 artefatos em run vermelho (`pull_request`); a leitura do `evidence.json` interno do `.zip` no Actions depende de download autenticado no GitHub.

### Higiene e privacidade

- **Apenas dados sintéticos:** nenhum dado real, segredo ou token entra nos pacotes.
- **Allowlist de headers:** `http-exchanges.json` mantém apenas `accept` e `content-type`. Headers sensíveis (ex.: `authorization`, `cookie`, `set-cookie`, `x-api-key`) e seus valores são descartados.
- **Sem caminhos pessoais:** `os.tmpdir()`, `os.homedir()`, `process.cwd()` e `app.dbPath` nunca são serializados; `specFile` é relativo à raiz com `/` e `request.path` contém apenas caminho + query (sem host ou porta efêmera).
- **Slug seguro:** derivado de `testInfo.title` (evitando colisão quando dois testes reutilizam o mesmo `scenario.name`), normalizado para ASCII `[a-z0-9-]`, compatível com Windows e Linux, truncado em até 64 caracteres com sufixo hash SHA-256 curto quando necessário.

## Relatório HTML estático de evidências (Fatia R1)

O script `npm.cmd run report:evidence` ([generate-evidence-report.ts](../scripts/generate-evidence-report.ts) e [evidence-report.ts](../scripts/evidence-report.ts)) lê `test-results/evidence/` (ou `EVIDENCE_OUTPUT_DIR`) e gera um único arquivo estático em **`test-results/evidence/index.html`**, sem dependência externa, sem CDN e sem `<script>`.

- **Links autocontidos:** referencia os arquivos de cada pacote via caminhos relativos `./<project>/<slug>/<arquivo>`, permitindo navegar abrindo apenas o próprio artefato `evidence` no navegador.
- **Conteúdo:** resumo da execução (contagens, durações, `verified`/`not_queried` e `provesNoPersistence: true`), índice navegável e bloco por cenário com manifesto resumido, trocas HTTP expansíveis, verificação no SQLite (preservando `null` literal), screenshots E2E (validadas por assinatura PNG) e links dos 4 JSONs.
- **Tolerância e segurança (*best effort*):** isola pacotes incompletos, com JSON inválido ou com formato interno inválido em `invalidBundles` (com validação profunda e `try/catch` por pacote), gera relatório vazio com aviso quando não há pacotes, aplica meta tag CSP restritiva (`default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none';`), coage/escapa campos numéricos e de status, rejeita nomes inseguros (`../`), reaplica `SAFE_HEADER_ALLOWLIST`, redige chaves sensíveis por substring segura e `Bearer ` como `[REDACTED]`, remove caminhos pessoais e escapa HTML em todo texto vindo dos JSONs. A redação de segredos e a remoção de caminhos pessoais são **best effort** e não substituem a regra de usar apenas dados sintéticos.
- **Limite local:** como `evidence.ts` limpa apenas a pasta do próprio teste ao iniciar, pacotes locais de testes antigos ou renomeados continuam aparecendo no relatório local até limpeza manual de `test-results/evidence/`. No CI o diretório começa limpo.

## Artefatos em `test-results/`

- `test-results/evidence/`: pacotes de evidência por cenário (`api/` e `e2e/`) + relatório HTML estático `index.html` na raiz da pasta, gerados tanto no sucesso quanto na falha.
- `test-results/playwright-artifacts/`: screenshots e traces automáticos de falha do Playwright no projeto `e2e`.
- `test-results/playwright-report/`: relatório HTML gerado pelo Playwright (com os arquivos do pacote de evidência anexados).
- O diretório `test-results/` inteiro está listado em `.gitignore` e não é versionado.

## Pipeline de CI (`.github/workflows/ci.yml`)

- **Triggers:** `push` na branch `main` e `pull_request` com alvo `main` (`concurrency` cancela runs obsoletos apenas em PR).
- **Ambiente e permissões:** `ubuntu-latest`, Node.js `22`, `permissions: { contents: read }`, cache de `npm` e cache de `~/.cache/ms-playwright` (com `npx playwright install-deps chromium` em cache hit).
- **Execução:** `npm ci` → `npm run typecheck` → `npm run test:all` → `npm run report:evidence` (com `if: ${{ !cancelled() }}`, rodando mesmo em falha de `test:all`).
- **Artefatos publicados (somente 2, sempre em sucesso e falha):** `if: ${{ !cancelled() }}`, retenção de **14 dias**, `if-no-files-found: warn`:
  - `evidence-run-<run_id>-attempt-<run_attempt>` (`test-results/evidence/`, contendo os pacotes e o `index.html` na raiz);
  - `playwright-report-run-<run_id>-attempt-<run_attempt>` (`test-results/playwright-report/`).
- **Visibilidade em repositório público:** metadados do workflow, status dos steps e nomes/tamanhos dos artefatos ficam públicos; logs brutos e download dos `.zip` exigem login no GitHub, mas qualquer conta autenticada pode baixar artefatos de repositório público. Por isso, **nenhum dado real, segredo ou caminho pessoal** pode entrar nas evidências.

## Referências relacionadas

- [arquitetura.md](./arquitetura.md) — camadas e fronteiras do projeto.
- [fluxo-de-massa-e-resolver.md](./fluxo-de-massa-e-resolver.md) — declaração, `seed`, variantes e manifesto.
- [api.md](./api.md) — contrato HTTP validado pelos testes.
- [sqlite.md](./sqlite.md) — schema, constraints e `SELECT` direto.
- [tela.md](./tela.md) — `data-testid` e estados da tela usados no E2E.
- [operacao-local.md](./operacao-local.md) — comandos para rodar cada suíte.
