# Fatia 4 — Tela mínima e E2E Playwright (UI + API + SQLite)

> **Registro histórico:** este documento registra o escopo e a lista de testes aprovados na entrega da Fatia 4. Para a referência atual do projeto, consulte [arquitetura.md](./arquitetura.md), [decisoes.md](./decisoes.md), os demais documentos vivos em `docs/` e o [README.md](../README.md).

Objetivo: provar com Playwright em Chromium headless o fluxo completo pela interface web mínima: **cenário declarado → manifesto resolvido → preenchimento da tela (`GET /`) → `POST /orders` → validação visual (UI) + validação de contrato/tipos (API) + `SELECT` direto no SQLite**.

## Decisões aprovadas

- Tela única HTML/CSS/JS vanilla em `src/web/index.html`, sem framework pesado e sem etapa de build extra.
- Rotas adicionais somente leitura em `src/api/server.ts`:
  - `GET /` (ou `GET /index.html`): serve `src/web/index.html` com `content-type: text/html; charset=utf-8` (lido a partir de `resolve(process.cwd(), "src", "web", "index.html")`, pois `tsc` não copia `.html` para `dist/`).
  - `GET /catalog`: retorna apenas opções públicas do domínio (`customers`, `products`, `paymentMethods`, `defaults`, `ranges`), sem expor `placeholders` internos nem regras de cupom.
- A tela **não** conhece cenário de teste, variante, seed nem manifesto, e não envia totais calculados para a API — apenas monta `CreateOrderRequest` e exibe o retorno real de `POST /orders`.
- Campo `unitPriceCents` opcional na linha de item da UI: documentado como **placeholder sintético** (mesma premissa da Fatia 2) para espelhar `overrides`/randomização das Fatias 1–3; se vazio, é omitido do payload e a API usa `basePriceCents`.
- Projetos separados em `playwright.config.ts`:
  - `api`: `tests/playwright` (`APIRequestContext`, sem navegador) — script `test:pw`.
  - `e2e`: `tests/e2e` (Chromium headless, `screenshot: "only-on-failure"`, `trace: "retain-on-failure"`) — script `test:e2e`.
  - `test:all`: roda os 40 testes `node:test` + projeto `api` (8) + projeto `e2e` (6) = **54 testes**.
- Navegador: **somente Chromium**, instalado fora do repositório via `npx.cmd playwright install chromium` (sem outros navegadores e sem nova dependência npm).
- Isolamento e artefatos: SQLite temporário em `os.tmpdir()` e servidor em `127.0.0.1:0` por teste; screenshots, traces, manifestos e report HTML exclusivamente em `test-results/` (gitignored).
- Nenhuma alteração de comportamento nas Fatias 1, 2 e 3 (`POST /orders`, `GET /orders`, `GET /orders/:id`, `GET /health`, resolver e banco permanecem inalterados).

## Desenho da tela mínima

- Campos do formulário (`<label>` + `data-testid`):
  - Cliente (`customer-select`)
  - Forma de pagamento (`payment-select`, pré-selecionada com `defaults.paymentMethod`)
  - Itens dinâmicos (`items-list`, linhas `item-row`): produto (`item-product`), quantidade (`item-quantity`), preço unitário opcional em centavos (`item-unit-price`) e botão remover (`remove-item`, desabilitado quando houver apenas 1 item)
  - Cupom opcional em texto livre (`coupon-input`)
  - Data de referência (`reference-date-input`, pré-preenchida com `defaults.referenceDate`)
- Ações:
  - **Adicionar item** (`add-item`)
  - **Criar pedido** (`submit-order`)
  - **Limpar** (`reset-form`)
- Painéis de resultado:
  - Sucesso (`role="status"`, `data-testid="order-result"`): ID, status, cliente, pagamento, cupom (`Sem cupom` quando `null` real), subtotal, desconto, total (em centavos e `R$ X,XX`), política de arredondamento (`Math.round — placeholder`), teto aplicado (`Sim` / `Não` / `Não aplicável`) e itens criados.
  - Erro (`role="alert"`, `data-testid="order-error"`): `error.code` e `error.message`.

## Lista de testes E2E da Fatia 4 (6 testes)

1. `sem_cupom` pela tela: cupom vazio e pagamento padrão → UI exibe `Sem cupom`, desconto `0` e total igual ao subtotal; API `201` (`couponCode: null` real, `discountMeta: null`) e `GET /orders/:id` `200`; SQLite direto confirma `coupon_code IS NULL`, `discount_cents = 0` e totais iguais ao manifesto.
2. `cupom_valido` pela tela: `prod-camiseta`, `quantity: 2`, `unitPriceCents: 3333`, `DESC10`, `cartao` → UI exibe subtotal `6666` (`R$ 66,66`), desconto `667` (`R$ 6,67`), total `5999` (`R$ 59,99`), `Math.round` e teto `Não`; API `201` (`capApplied: false`) e `GET /orders/:id` `200`; SQLite direto confirma `discount_cap_applied = 0` e valores iguais ao manifesto.
3. `cupom_com_teto` pela tela (múltiplos itens): `prod-tenis` × 1 + `prod-meia` × 2, `DESC20TETO` → UI exibe 2 itens, teto `Sim`, subtotal `25000`, desconto `3000` e total `22000`; API `201` (`capApplied: true`) e `GET /orders/:id` `200`; SQLite direto confirma `discount_cap_applied = 1` e 2 linhas em `order_items`.
4. `abaixo_do_minimo` pela tela: `prod-meia` × 1 com `DESC10` → confirma `ResolverError` (`COUPON_MIN_SUBTOTAL_NOT_MET`); UI exibe alerta com código e oculta sucesso; API `422`; SQLite direto confirma `0` pedidos e `0` itens.
5. `cupom_invalido` pela tela (`NAOEXISTE` e `EXPIRADO10`): confirma `ResolverError` no resolver; UI exibe alerta com `COUPON_NOT_FOUND` e `COUPON_EXPIRED` e oculta sucesso; API `404` e `422`; SQLite direto confirma `0` pedidos e `0` itens.
6. Limpar formulário e isolamento visual: após submissão com erro e adição de 2º item, clicar em **Limpar** restaura 1 item, limpa cupom e `unitPriceCents`, restaura pagamento padrão (`pix`) e oculta painéis de erro/sucesso sem gravar registros no SQLite.

## Não entra na Fatia 4

- Outros navegadores além do Chromium
- Autenticação, edição ou cancelamento de pedidos
- Framework frontend pesado, responsividade avançada ou CSS complexo
- `README.md` público (entra na Fatia 5), remote, push ou publicação
