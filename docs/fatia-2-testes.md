# Fatia 2 — API local e SQLite

> **Registro histórico:** este documento registra o escopo e a lista de testes aprovados na entrega da Fatia 2. Para a referência atual do projeto, consulte [arquitetura.md](./arquitetura.md), [decisoes.md](./decisoes.md), os demais documentos vivos em `docs/` e o [README.md](../README.md).

Objetivo: provar que a API local recebe um pedido já resolvido (sem conhecer cenário de teste, variante ou seed), aplica a regra de desconto reutilizando a fonte única `applyCouponDiscount`, persiste no SQLite com integridade referencial e constraints `CHECK`, e permite validar ponta a ponta **resolver → API → banco**.

## Decisões aprovadas

- Endpoints: `GET /health`, `POST /orders`, `GET /orders/:id` e `GET /orders`.
- Mapeamento de erros `{ error: { code, message } }`:
  - `400`: payload/JSON inválido, faixa inválida ou campo desconhecido/de cenário (`UNKNOWN_FIELD`, `INVALID_SCENARIO`, `INVALID_ITEMS`, `INVALID_REFERENCE_DATE`, `OVERRIDE_INVALID_VALUE`, `OVERRIDE_OUT_OF_RANGE`);
  - `404`: referência inexistente no catálogo (`CUSTOMER_NOT_FOUND`, `PRODUCT_NOT_FOUND`, `PAYMENT_METHOD_NOT_FOUND`, `COUPON_NOT_FOUND`) e pedido inexistente (`ORDER_NOT_FOUND`);
  - `422`: regra de negócio de cupom (`COUPON_EXPIRED`, `COUPON_MIN_SUBTOTAL_NOT_MET`).
- Zero dependência nova: `node:http`, `node:sqlite`, `node:crypto` e `node:test`.
- Regra única de desconto: extração de `applyCouponDiscount` em `src/resolver/discount.ts` sem alterar o comportamento externo da Fatia 1.
- `status` fixado em `CREATED` (placeholder de ciclo de vida inicial).
- `unitPriceCents` opcional na entrada do `POST /orders` validado na faixa `catalog.ranges.unitPriceCents` (placeholder sintético para espelhar randomização/override da Fatia 1; em produção, preço viria da tabela do servidor).
- `referenceDate` opcional na entrada (padrão `catalog.defaults.referenceDate`), sem depender do relógio do sistema para expiração.
- Banco temporário isolado por execução (`os.tmpdir()`), removido no `after()`. Nenhum `.db` ou `.sqlite` versionado.

## Schema SQLite mínimo

- `orders`: `id`, `customer_id`, `payment_method`, `coupon_code`, `status` (`CHECK IN ('CREATED')`), `subtotal_cents`, `discount_cents`, `total_cents` (`CHECK total_cents = subtotal_cents - discount_cents`), `discount_percent`, `discount_cap_cents`, `discount_raw_cents`, `discount_cap_applied` (`CHECK IN (0, 1)`), `rounding_policy`, `reference_date`, `created_at`.
- `order_items`: `id`, `order_id` (`REFERENCES orders(id) ON DELETE CASCADE`), `product_id`, `product_name`, `quantity` (`CHECK > 0`), `unit_price_cents` (`CHECK >= 0`), `line_total_cents` (`CHECK line_total_cents = quantity * unit_price_cents`).
- Índice `idx_order_items_order_id` e `PRAGMA foreign_keys = ON`.
- Gravação de `orders` + `order_items` em transação atômica (`BEGIN ... COMMIT` / `ROLLBACK`).

## Lista de testes da Fatia 2 (20 testes)

### Banco (`tests/api/db.test.ts`)

1. Persiste e recupera pedido com múltiplos itens, subtotal, desconto, total, status `CREATED`, cupom e pagamento.
2. Persiste pedido sem cupom com `coupon_code = NULL`, `discount_cents = 0` e metadados de desconto `NULL`.
3. Recusa no SQLite (`CHECK`) total inconsistente (`total_cents != subtotal_cents - discount_cents`) e desconto inválido (negativo ou maior que subtotal).
4. Recusa item órfão (`FOREIGN KEY`) e faz rollback da transação se a inserção de item falhar.
5. Retorna `null` para pedido inexistente e lista pedidos persistidos em ordem determinística.

### API (`tests/api/api.test.ts`)

6. `GET /health` responde `200` com `{ status: "ok" }`.
7. `POST /orders` cria pedido sem cupom (`201`), aplica `paymentMethod` padrão quando omitido e grava `totalCents === subtotalCents`.
8. `POST /orders` aplica cupom percentual (`DESC10`) com `Math.round` e `capApplied: false`.
9. `POST /orders` limita desconto ao teto (`DESC20TETO`) com `capApplied: true` e `totalCents` correto.
10. `POST /orders` recusa cupom abaixo do mínimo (`422`, `COUPON_MIN_SUBTOTAL_NOT_MET`) sem gravar no banco.
11. `POST /orders` recusa cupom inexistente (`404`, `COUPON_NOT_FOUND`) e expirado (`422`, `COUPON_EXPIRED`) usando `referenceDate` fixa, sem gravar no banco.
12. `POST /orders` recusa cliente/produto/pagamento inexistente (`404`), JSON malformado, `items` vazio e quantidade/preço fora da faixa (`400`), sem gravar no banco.
13. `POST /orders` recusa campos de cenário/totais enviados pelo cliente (`variant`, `seed`, `scenarioName`, `placeholders`, `subtotalCents`, `discountCents`, `totalCents`) com `400` (`UNKNOWN_FIELD`).
14. `GET /orders/:id` retorna `200` com pedido e itens gravados, e `404` (`ORDER_NOT_FOUND`) para id inexistente.
15. `GET /orders` retorna `200` com a lista de pedidos persistidos.

### Integração resolver → API → banco (`tests/api/integration-resolver-api-db.test.ts`)

16. Fluxo `sem_cupom`: manifesto resolvido → `POST /orders` → registro SQLite coincidem em subtotal, desconto (`0`), total, pagamento, cupom (`null`) e itens.
17. Fluxo `cupom_valido` com `seed` fixa: manifesto → API → SQLite coincidem campo a campo (incluindo `Math.round` e `capApplied: false`).
18. Fluxo `cupom_com_teto`: manifesto → API → SQLite comprovam teto aplicado (`discountCents = capCents`, `capApplied = true`, `totalCents = subtotal - cap`).
19. Fluxo `abaixo_do_minimo`: recusa no resolver não cria pedido; envio equivalente direto à API retorna `422` e `countOrders()` permanece `0`.
20. Fluxo `cupom_invalido`: recusa no resolver (inexistente/expirado) não cria pedido; envio equivalente direto à API retorna `404`/`422` e `countOrders()` permanece `0`.

## Não entra na Fatia 2

- Tela / UI
- Playwright E2E (entra na Fatia 3)
- Autenticação, idempotência, concorrência pesada
- Dados reais, contexto corporativo ou publicação no GitHub
