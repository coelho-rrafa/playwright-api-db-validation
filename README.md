# playwright-api-db-validation

Montei este projeto sintético para provar, em código rodando localmente, um fluxo completo de QA com apoio de IA: o cenário declara a intenção, a configuração guarda o que é permitido, o resolver gera um pedido determinístico com manifesto, a API aplica a regra sem conhecer o teste, o SQLite comprova a persistência e o Playwright valida UI, API e banco juntos.

Tudo aqui é fictício — clientes, produtos, cupons e valores. O domínio escolhido foi pedidos com desconto em centavos inteiros.

## O problema que eu quis resolver

Em muitas suítes de teste, dado de massa fica espalhado pelos specs, o teste valida só `status === 201` ou uma mensagem na tela, e a própria aplicação acaba ganhando atalho para aceitar campo de teste.

Aqui eu quis separar as responsabilidades:

- o spec declara a intenção, não espalha número mágico;
- a mesma entrada com a mesma `seed` gera o mesmo manifesto;
- a API **recusa** campos de cenário (`variant`, `seed`, `scenarioName`, totais calculados);
- nos fluxos de integração e E2E, o fechamento não para na tela ou no status HTTP: confere contrato, tipos estritos e `SELECT` direto no SQLite (enquanto os testes unitários e de banco cobrem suas camadas isoladamente).

## Como o fluxo funciona

```text
cenário declarado (intenção + seed + variante)
        ↓
config/catalog.json (clientes, produtos, cupons, pagamentos, faixas)
        ↓
src/resolver/ (valida combinação, aplica seed/overrides, calcula e gera manifesto)
        ↓
src/web/index.html (tela vanilla opcional) → src/api/ (POST /orders sem conhecer cenário)
        ↓
src/db/ (SQLite local com CHECK, FOREIGN KEY e transação)
        ↓
tests/playwright/ e tests/e2e/ (Playwright valida UI + API + SELECT direto no SQLite)
```

- A regra de desconto tem uma fonte única (`applyCouponDiscount` em `src/resolver/discount.ts`), reutilizada pelo resolver e pela API.
- Nos testes, o banco SQLite é criado em diretório temporário (`os.tmpdir()`) e o servidor sobe em `127.0.0.1:0` (porta efêmera), sendo encerrados e removidos ao final de cada teste.

## Variantes cobertas

| Variante | Regra esperada | API (`POST /orders`) | SQLite |
| --- | --- | --- | --- |
| `sem_cupom` | Desconto zero, total igual ao subtotal; usa pagamento padrão (`pix`) quando omitido | `201`, `couponCode: null`, `discountMeta: null` | `coupon_code IS NULL`, `discount_cents = 0` |
| `cupom_valido` | Desconto percentual (`DESC10` = 10%) com `Math.round` | `201`, `capApplied: false` | `discount_cap_applied = 0` |
| `cupom_com_teto` | Desconto limitado ao teto (`DESC20TETO` = 20%, teto 3000 centavos) | `201`, `discountCents === capCents`, `capApplied: true` | `discount_cap_applied = 1` + itens em `order_items` |
| `abaixo_do_minimo` | Recusa cupom quando subtotal não atinge `minSubtotalCents` | `422` (`COUPON_MIN_SUBTOTAL_NOT_MET`) | 0 pedidos e 0 itens gravados |
| `cupom_invalido` | Recusa cupom inexistente ou expirado (contra `referenceDate` fixa) | `404` (`COUPON_NOT_FOUND`) / `422` (`COUPON_EXPIRED`) | 0 pedidos e 0 itens gravados |

## Como rodar localmente no Windows (`npm.cmd`)

Pré-requisito: Node.js `22.13+` (testado com `v22.15.0`). No PowerShell do Windows, uso `npm.cmd` e `npx.cmd` porque a ExecutionPolicy pode bloquear scripts `.ps1`.

```powershell
# 1. Instalar dependências de desenvolvimento (typescript, @types/node, @playwright/test)
npm.cmd install

# 2. Instalar somente o Chromium (necessário apenas para os testes E2E da Fatia 4)
npx.cmd playwright install chromium

# 3. (Opcional) Subir a API e a tela manualmente em http://127.0.0.1:3000
npm.cmd start
```

O comando `npm.cmd start` grava os pedidos em `test-results/local-orders.sqlite` (diretório e extensão já ignorados pelo Git) e aceita a variável `PORT` para trocar a porta.

Comandos disponíveis em `package.json`:

| Comando | O que executa |
| --- | --- |
| `npm.cmd run typecheck` | Checagem estrita de tipos (`tsc --noEmit`) |
| `npm.cmd run build` | Compila TypeScript para `dist/` (`tsc`) |
| `npm.cmd start` | Sobe API e tela localmente em `http://127.0.0.1:3000` (usa `test-results/local-orders.sqlite`) |
| `npm.cmd run test:unit` | 22 testes unitários da Fatia 1 + limites e datas (`node:test`) |
| `npm.cmd run test:api` | 22 testes de banco, API, tipos inválidos, `GET /orders/%` e integração (`node:test`) |
| `npm.cmd test` | Roda os 44 testes `node:test` (Fatia 1 + Fatia 2 + correções) |
| `npm.cmd run test:pw` | 8 testes Playwright de API + `SELECT` direto no SQLite (`--project=api`, sem navegador) |
| `npm.cmd run test:e2e` | 6 testes Playwright E2E em Chromium headless (`--project=e2e`: UI + API + SQLite) |
| `npm.cmd run test:all` | Suíte completa: 58 testes (44 `node:test` + 8 Playwright API + 6 Playwright E2E) |
| `npm.cmd run manifest:sample` | Gera `test-results/manifesto-exemplo.json` para conferência |

## Mapa de pastas

```text
playwright-api-db-validation/
├── config/catalog.json              # Catálogo sintético, padrões, faixas e placeholders
├── src/
│   ├── resolver/                    # Tipos, PRNG com seed, desconto único e manifesto (Fatia 1)
│   ├── db/                          # Schema SQLite (CHECK, FK) e repositório transacional (Fatia 2)
│   ├── api/                         # API HTTP local (GET /, /catalog, /health, /orders e POST /orders)
│   └── web/index.html               # Tela mínima HTML/CSS/JS vanilla (Fatia 4)
├── scripts/
│   ├── generate-sample-manifest.ts  # Gera manifesto de exemplo em test-results/
│   └── start.ts                     # Sobe API e tela localmente usando test-results/local-orders.sqlite
├── tests/
│   ├── unit/                        # 22 testes: catálogo, variantes, seed, manifesto, datas e limites
│   ├── api/                         # 22 testes: SQLite (5), API + tipos + URL inválida (12) e integração (5)
│   ├── playwright/                  # 8 testes: APIRequestContext + tipos + SELECT direto
│   └── e2e/                         # 6 testes: Chromium UI + API + SELECT direto
├── docs/                            # Arquitetura, decisões e listas de testes por fatia (1 a 4)
├── playwright.config.ts             # Projetos separados: api e e2e
└── test-results/                    # Artefatos, manifestos, screenshots, traces e report HTML (gitignored)
```

## O que os 58 testes provam

- **22 unitários (`tests/unit/`):** validação de catálogo e sobrescritas permitidas, comportamento explícito das 5 variantes (e recusa de variante desconhecida), determinismo por `seed`, limites de faixa, datas impossíveis de calendário (`2026-02-31`, `2026-02-29`, `2026-04-31`) e limites exatos (`subtotal == minSubtotalCents`, `expiresAt == referenceDate`, `rawDiscount == capCents` com `capApplied = false`).
- **22 API e banco (`tests/api/`):** 5 testes de SQLite (`CHECK`, `FOREIGN KEY`, rollback transacional e ordenação), 12 testes de endpoints/erros (`400`/`404`/`422`), `GET /orders/%` sem `500`, tipos inválidos e rejeição de campos de cenário, e 5 testes de integração resolver → API → banco.
- **8 Playwright API + banco (`tests/playwright/`):** `APIRequestContext` com validação completa (status, schema, tipos estritos como `null` real vs string/vazio) e double check por `SELECT` SQL direto no SQLite.
- **6 Playwright E2E (`tests/e2e/`):** preenchimento pela tela mínima (`src/web/index.html`), checagem visual de sucesso/erro, conferência do `POST /orders` + `GET /orders/:id` e `SELECT` direto no SQLite para as 5 variantes + botão **Limpar**.

## Limites honestos

- **Dados 100% sintéticos:** não representa sistema real, empresa nem regra fiscal/financeira de produção.
- **Placeholders declarados:** faixas (`quantity`, `unitPriceCents`), `allowedOverrides`, `referenceDate` padrão e `observacaoPlaceholder` são valores sintéticos explícitos sem fonte de negócio externa.
- **Arredondamento (`Math.round`):** documentado como placeholder no catálogo, no manifesto e na resposta da API.
- **Centavos inteiros (escolha do projeto):** usei centavos inteiros neste projeto sintético em JavaScript/SQLite para evitar erro de ponto flutuante, manter soma e total exatos, permitir `CHECK` simples no banco e deixar arredondamento só no cálculo percentual do cupom. Sistemas reais também usam decimal fixo em banco/backend (`DECIMAL`, `BigDecimal`, `decimal`), e num projeto real a massa e a validação devem seguir o padrão monetário oficial da casa.
- **`unitPriceCents` opcional na entrada (`POST /orders` e tela):** aceito apenas para espelhar `overrides`/randomização das Fatias 1–3; em produção, preço unitário deveria vir exclusivamente do servidor.
- **Vocabulário de erro compartilhado:** como a API reaproveita `ResolverError`, alguns códigos de erro de entrada ainda carregam termos de cenário/override (`INVALID_SCENARIO`, `OVERRIDE_OUT_OF_RANGE`, `OVERRIDE_INVALID_VALUE`).
- **Robustez local:** não há limite de tamanho para o corpo JSON nem limite máximo de itens por pedido; não foi endurecido para tráfego externo.
- **Premissa de diretório raiz:** `scripts/start.ts`, `src/api/server.ts` e fixtures carregam `config/catalog.json` e `src/web/index.html` a partir de `process.cwd()`, então os comandos devem ser executados da raiz do projeto.
- **`node:sqlite` experimental:** o projeto usa o módulo nativo do Node `22.13+` para evitar dependências nativas extras; ele emite `ExperimentalWarning` no console.
- **Fora de escopo de produção:** sem autenticação/autorização, sem idempotência, sem concorrência alta, sem edição/cancelamento de pedido (status fixo em `CREATED`) e sem build de frontend.

## Relação com o `qa-ai-context-template`

Eu construí este repositório aplicando fatias pequenas, checkpoint entre etapas e TDD neste projeto — com lista de testes aprovada antes do código, ciclo Red/Green e suíte completa rodando antes de cada commit.

O [qa-ai-context-template](https://github.com/coelho-rrafa/qa-ai-context-template) concentra o método de contexto e skills. Este repositório é uma prova executável independente, sem sincronização automática entre os dois projetos.
