# playwright-api-db-validation

[![CI](https://github.com/coelho-rrafa/playwright-api-db-validation/actions/workflows/ci.yml/badge.svg)](https://github.com/coelho-rrafa/playwright-api-db-validation/actions/workflows/ci.yml)

Projeto sintético que prova, em código rodando localmente, um fluxo completo de QA com apoio de IA: o cenário declara a intenção, a configuração guarda o que é permitido, o resolver gera um pedido determinístico com manifesto, a API aplica a regra sem conhecer o teste, o SQLite comprova a persistência e o Playwright valida UI, API e banco juntos.

Tudo aqui é fictício — clientes, produtos, cupons e valores. O domínio escolhido foi pedidos com desconto em centavos inteiros.

## O problema que eu quis resolver

- O spec declara a intenção, em vez de espalhar números mágicos pelos testes.
- A mesma entrada com a mesma `seed` gera sempre o mesmo manifesto.
- A API **recusa** campos de cenário (`variant`, `seed`, `scenarioName`, `placeholders`, totais calculados).
- Nos fluxos de integração e E2E, a validação não para na tela nem no status HTTP: confere contrato, tipos estritos e `SELECT` direto no SQLite.

## Como o fluxo funciona

```text
cenário declarado (intenção + seed + variante)
        ↓
config/catalog.json (catálogo sintético, padrões, faixas e placeholders)
        ↓
src/resolver/ (valida combinação, aplica seed/overrides e gera manifesto)
        ↓
src/web/index.html (tela vanilla opcional) → src/api/ (6 rotas HTTP sem conhecer cenário)
        ↓
src/db/ (SQLite local com CHECK, FOREIGN KEY e transação)
        ↓
tests/playwright/ e tests/e2e/ (UI + API + SELECT direto no SQLite)
```

- A regra de desconto tem uma fonte única (`applyCouponDiscount` em `src/resolver/discount.ts`), reutilizada pelo resolver e pela API.
- Nos testes, cada execução usa SQLite temporário (`os.tmpdir()`) e servidor em `127.0.0.1:0`, removidos ao final.

## Variantes cobertas (5)

| Variante | Regra esperada | API (`POST /orders`) | SQLite |
| --- | --- | --- | --- |
| `sem_cupom` | Desconto zero, total igual ao subtotal; usa pagamento padrão (`pix`) quando omitido | `201`, `couponCode: null`, `discountMeta: null` | `coupon_code IS NULL`, `discount_cents = 0` |
| `cupom_valido` | Desconto percentual (`DESC10` = 10%) com `Math.round` | `201`, `capApplied: false` | `discount_cap_applied = 0` |
| `cupom_com_teto` | Desconto limitado ao teto (`DESC20TETO` = 20%, teto 3000 centavos) | `201`, `discountCents === capCents`, `capApplied: true` | `discount_cap_applied = 1` + itens em `order_items` |
| `abaixo_do_minimo` | Recusa cupom quando subtotal não atinge `minSubtotalCents` | `422` (`COUPON_MIN_SUBTOTAL_NOT_MET`) | 0 pedidos e 0 itens gravados |
| `cupom_invalido` | Recusa cupom inexistente ou expirado (contra `referenceDate` fixa) | `404` (`COUPON_NOT_FOUND`) / `422` (`COUPON_EXPIRED`) | 0 pedidos e 0 itens gravados |

## Quickstart no Windows (`npm.cmd`)

Pré-requisito: Node.js `22.13+`. No PowerShell, use `npm.cmd` e `npx.cmd`.

```powershell
# 1. Instalar dependências de desenvolvimento
npm.cmd install

# 2. Instalar somente o Chromium (necessário para test:e2e, test:evidence e test:all)
npx.cmd playwright install chromium

# 3. Rodar a suíte completa (82 testes; reexecuta Playwright/E2E em test:evidence, ~2x nessas camadas)
npm.cmd run test:all

# (Opcional) Gerar relatório HTML estático em test-results/evidence/index.html
npm.cmd run report:evidence

# (Opcional) Reexecutar Playwright + falha controlada E2E validando os pacotes e o relatório (7 testes; exige Chromium)
npm.cmd run test:evidence

# 4. (Opcional) Subir API e tela em http://127.0.0.1:3000
npm.cmd start
```

Tabela completa de scripts, uso de `PORT`, `local-orders.sqlite`, geração de manifesto de exemplo e avisos conhecidos ficam em [docs/operacao-local.md](./docs/operacao-local.md).

## Mapa de pastas

```text
playwright-api-db-validation/
├── config/catalog.json              # Catálogo sintético, padrões, faixas e placeholders
├── src/
│   ├── resolver/                    # PRNG com seed, desconto único e manifesto
│   ├── db/                          # Schema SQLite (CHECK, FK) e repositório transacional
│   ├── api/                         # API HTTP local (6 rotas: /, /catalog, /health, /orders, /orders/:id e POST /orders)
│   └── web/index.html               # Tela mínima HTML/CSS/JS vanilla
├── scripts/                         # Subida local (start.ts), manifesto de exemplo e relatório HTML de evidências
├── tests/                           # unit (39), api (22), playwright (8), e2e (6) e evidence (7)
├── docs/                            # Documentação completa e registros históricos por fatia
├── playwright.config.ts             # Projetos separados: api e e2e
└── test-results/                    # Artefatos locais, pacotes e relatório HTML (evidence/index.html) e playwright-report/ (gitignored)
```

## O que os 82 testes provam

- **39 unitários (`tests/unit/`):** catálogo, sobrescritas, 5 variantes, determinismo por `seed`, datas impossíveis de calendário, limites exatos, empacotador/sanitizador de evidências (6) e gerador HTML estático de relatório de evidências (11, incluindo CSP, coerção/escape e formato interno inválido).
- **22 API e banco (`tests/api/`):** `CHECK`, `FOREIGN KEY`, rollback, contratos e erros (`400`/`404`/`422`), `GET /orders/%`, tipos inválidos e integração resolver → API → banco.
- **8 Playwright `api` (`tests/playwright/`):** `APIRequestContext` com contrato/tipos estritos (`null` real), `SELECT` direto no SQLite e pacote de evidência por cenário em `test-results/evidence/api/`.
- **6 Playwright `e2e` (`tests/e2e/`):** Chromium headless validando UI, API e `SELECT` direto no SQLite para as 5 variantes + botão **Limpar**, com pacote de evidência e screenshots (`ui-final.png` inclusive no sucesso) em `test-results/evidence/e2e/`.
- **7 integrados de evidência (`tests/evidence/`):** reexecutam Playwright (`api` + `e2e`, exigindo Chromium) mais uma falha controlada E2E em diretórios isolados em `os.tmpdir()` (elevando o custo das camadas Playwright/E2E em `test:all` para cerca de **2×**) e validam o relatório HTML e a CLI sobre pacotes reais.

Detalhamento por arquivo, fixtures e configuração em [docs/playwright-e-testes.md](./docs/playwright-e-testes.md).

## Limites principais

- **Dados 100% sintéticos:** não representa sistema real, empresa nem regra fiscal/financeira de produção.
- **Placeholders declarados:** faixas, `allowedOverrides`, `referenceDate`, `Math.round`, `status: CREATED`, `unitPriceCents` opcional na entrada e `observacaoPlaceholder`.
- **Centavos inteiros:** escolha local em JavaScript/SQLite; sistemas reais podem usar decimal fixo (`DECIMAL`, `BigDecimal`, `decimal`) e a validação deve seguir o padrão do projeto (ver [docs/decisoes.md](./docs/decisoes.md)).
- **`node:sqlite` experimental e fora de escopo de produção:** sem autenticação, sem limite de body/itens, sem idempotência/concorrência alta e apenas Chromium headless.

Lista completa de limites e lições de uso de IA em [docs/limites-e-licoes-ia.md](./docs/limites-e-licoes-ia.md).

## Documentação completa (ordem de leitura)

1. [docs/operacao-local.md](./docs/operacao-local.md) — pré-requisitos, scripts, `PORT`, manifesto de exemplo e avisos no Windows.
2. [docs/arquitetura.md](./docs/arquitetura.md) — camadas, fluxo completo e fronteiras entre teste e aplicação.
3. [docs/fluxo-de-massa-e-resolver.md](./docs/fluxo-de-massa-e-resolver.md) — catálogo, precedência, PRNG com `seed`, 5 variantes, `applyCouponDiscount` e manifesto.
4. [docs/api.md](./docs/api.md) — contrato HTTP das 6 rotas, payloads e tabela de status/códigos de erro.
5. [docs/sqlite.md](./docs/sqlite.md) — schema de `orders` e `order_items`, constraints, transação e `SELECT` direto.
6. [docs/tela.md](./docs/tela.md) — tela vanilla, `GET /catalog`, `data-ready`, `data-testid` e isolamento.
7. [docs/playwright-e-testes.md](./docs/playwright-e-testes.md) — organização dos 82 testes, projetos `api`/`e2e`, fixtures, pacote e relatório HTML de evidências e pipeline de CI.
8. [docs/decisoes.md](./docs/decisoes.md) — registro curto das decisões técnicas por fatia.
9. [docs/limites-e-licoes-ia.md](./docs/limites-e-licoes-ia.md) — limites honestos do escopo sintético e lições práticas de uso de IA.

Registros históricos de entrega por fatia: [fatia-1-testes.md](./docs/fatia-1-testes.md), [fatia-2-testes.md](./docs/fatia-2-testes.md), [fatia-3-testes.md](./docs/fatia-3-testes.md) e [fatia-4-testes.md](./docs/fatia-4-testes.md).

## Relação com o `qa-ai-context-template`

Este repositório foi construído em fatias pequenas, com checkpoint entre etapas, lista de testes aprovada antes do código e suíte completa rodando antes de cada commit.

O [qa-ai-context-template](https://github.com/coelho-rrafa/qa-ai-context-template) concentra o método de contexto e skills. Este projeto é uma prova executável independente, sem sincronização automática entre os dois repositórios.

## Licença

Este projeto está licenciado sob a licença MIT — veja [LICENSE](./LICENSE).
