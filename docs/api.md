# API HTTP local

Este documento descreve o contrato HTTP implementado em `src/api/`. Não duplica as regras de negócio de `applyCouponDiscount` (veja [fluxo-de-massa-e-resolver.md](./fluxo-de-massa-e-resolver.md)) nem o schema SQLite (veja [sqlite.md](./sqlite.md)).

## Servidor e opções

`createApiServer(options)` em `src/api/server.ts` usa `node:http` nativo, sem framework externo. Opções aceitas (`ApiServerOptions`):

- `catalog`: catálogo sintético carregado de `config/catalog.json`.
- `repository`: instância de `OrderRepository` (veja [sqlite.md](./sqlite.md)).
- `clock?`: função que gera `createdAt` em ISO string (padrão: `() => new Date().toISOString()`).
- `idGenerator?`: função que gera o ID do pedido (padrão: `` () => `ord_${randomUUID()}` ``).
- `webIndexPath?`: caminho do HTML servido em `/` (padrão: `resolve(process.cwd(), "src", "web", "index.html")`).

## Rotas

| Método e rota | Resposta de sucesso | Comportamento |
| --- | --- | --- |
| `GET /` ou `GET /index.html` | `200` (`text/html; charset=utf-8`) | Lê e devolve `webIndexPath`. |
| `GET /catalog` | `200` (`application/json`) | Devolve apenas `customers`, `products`, `paymentMethods`, `defaults` e `ranges`. Não expõe `placeholders`, `_meta`, `allowedOverrides` nem `coupons`. |
| `GET /health` | `200` (`application/json`) | Devolve `{ "status": "ok" }`. |
| `POST /orders` | `201` (`OrderResponse`) | Valida payload, calcula totais com `applyCouponDiscount`, grava em transação no SQLite e devolve o pedido criado. |
| `GET /orders` | `200` (`{ "orders": OrderResponse[] }`) | Lista os pedidos persistidos em ordem determinística (`rowid ASC` no SQLite). |
| `GET /orders/:id` | `200` (`OrderResponse`) | Decodifica `:id` com `decodeURIComponent`. Falha de codificação (ex.: `GET /orders/%`) retorna `400 INVALID_ORDER_ID`; ID vazio, contendo `/` ou inexistente retorna `404 ORDER_NOT_FOUND`. |

Qualquer outro método ou rota retorna `404` com código `ROUTE_NOT_FOUND`.

## Entrada de `POST /orders` (`CreateOrderRequest`)

O corpo precisa ser um objeto JSON não vazio. Campos permitidos em `src/api/pricing.ts`:

- **`customerId`** (`string`, obrigatório): deve existir em `catalog.customers`.
- **`items`** (`array`, obrigatório, ao menos 1 item): cada objeto aceita apenas:
  - `productId` (`string`, obrigatório): deve existir em `catalog.products`.
  - `quantity` (`number` inteiro, obrigatório): validado na faixa `catalog.ranges.quantity`.
  - `unitPriceCents` (`number` inteiro, opcional): **placeholder sintético** para espelhar `overrides`/randomização das Fatias 1–3; quando omitido, usa `product.basePriceCents`. Quando informado, é validado na faixa `catalog.ranges.unitPriceCents`. Em produção, o preço unitário viria exclusivamente do servidor.
- **`couponCode`** (`string | null`, opcional): se omitido ou `null`, pedido sem cupom; string vazia falha com `COUPON_REQUIRED`.
- **`paymentMethod`** (`string`, opcional): se omitido, usa `catalog.defaults.paymentMethod` (`"pix"`).
- **`referenceDate`** (`string`, opcional): se omitida, usa `catalog.defaults.referenceDate` (`"2026-12-30"`).

### Rejeição de campos de cenário e totais

A API não conhece cenário de teste, variante, `seed` nem manifesto. Qualquer chave fora da lista permitida no corpo ou em `items[i]` — como `variant`, `seed`, `scenarioName`, `placeholders`, `subtotalCents`, `discountCents` ou `totalCents` — é recusada com `400 UNKNOWN_FIELD`, sem gravar nada no banco.

### Reaproveitamento de `applyCouponDiscount`

`validateAndPriceOrder` (`src/api/pricing.ts`) soma `subtotalCents` em centavos inteiros a partir dos itens validados e chama diretamente `applyCouponDiscount` (`src/resolver/discount.ts`). A regra de validação de data, existência, expiração, mínimo, arredondamento (`Math.round` como placeholder) e teto está documentada em [fluxo-de-massa-e-resolver.md](./fluxo-de-massa-e-resolver.md).

O `totalCents` final é calculado pela API como `subtotalCents - discountCents`, e `status` é sempre fixado em `"CREATED"`.

## Saída de sucesso (`OrderResponse`)

Campos devolvidos por `POST /orders`, `GET /orders/:id` e nos elementos de `orders` em `GET /orders`:

- `id`: `string` (`ord_<uuid>` por padrão)
- `status`: `"CREATED"`
- `customerId`: `string`
- `paymentMethod`: `string`
- `couponCode`: `string | null`
- `referenceDate`: `string` (`YYYY-MM-DD`)
- `roundingPolicy`: `{ "formula": "Math.round", "status": "placeholder" }`
- `items`: lista de `{ productId, productName, quantity, unitPriceCents, lineTotalCents }`
- `subtotalCents`, `discountCents`, `totalCents`: `number` (centavos inteiros)
- `discountMeta`: `null` (sem cupom) ou `{ couponCode, percent, capCents, minSubtotalCents, rawDiscountCents, capApplied }`
- `createdAt`: `string` (ISO 8601)

## Formato de erro e tabela de status

Toda resposta de erro devolve `application/json; charset=utf-8` no formato:

```json
{
  "error": {
    "code": "CODIGO_DO_ERRO",
    "message": "Descrição legível da falha."
  }
}
```

Mapeamento real em `src/api/server.ts` e `src/api/pricing.ts`:

| Status | Códigos | Origem |
| --- | --- | --- |
| `400` | `INVALID_SCENARIO` | Corpo vazio, JSON malformado, payload/item não é objeto, `customerId`/`paymentMethod` inválido ou `couponCode` com tipo inválido. |
| `400` | `UNKNOWN_FIELD` | Chave não permitida no corpo ou em `items[i]` (inclui campos de cenário e totais calculados). |
| `400` | `INVALID_ITEMS` | `items` ausente, não é array, está vazio ou `items[i].productId` inválido. |
| `400` | `OVERRIDE_INVALID_VALUE` | `quantity` ou `unitPriceCents` não é número inteiro. |
| `400` | `OVERRIDE_OUT_OF_RANGE` | `quantity` ou `unitPriceCents` fora de `catalog.ranges`. |
| `400` | `INVALID_REFERENCE_DATE` | `referenceDate` não é string ou é data inválida/inexistente no calendário. |
| `400` | `COUPON_REQUIRED` | `couponCode` enviado como string vazia (ou apenas espaços). |
| `400` | `INVALID_ORDER_ID` | Falha ao decodificar `:id` em `GET /orders/:id` (ex.: `GET /orders/%`). |
| `404` | `CUSTOMER_NOT_FOUND` | `customerId` inexistente em `catalog.customers`. |
| `404` | `PRODUCT_NOT_FOUND` | `productId` inexistente em `catalog.products`. |
| `404` | `PAYMENT_METHOD_NOT_FOUND` | `paymentMethod` inexistente em `catalog.paymentMethods`. |
| `404` | `COUPON_NOT_FOUND` | `couponCode` inexistente em `catalog.coupons`. |
| `404` | `ORDER_NOT_FOUND` | Pedido inexistente, ID vazio ou ID contendo `/` em `GET /orders/:id`. |
| `404` | `ROUTE_NOT_FOUND` | Método ou caminho não atendido pelo servidor. |
| `422` | `COUPON_EXPIRED` | `coupon.expiresAt < referenceDate`. |
| `422` | `COUPON_MIN_SUBTOTAL_NOT_MET` | `subtotalCents < coupon.minSubtotalCents`. |
| `500` | `INTERNAL_ERROR` | Qualquer exceção inesperada que não seja `ResolverError`. |

Como a camada de precificação reaproveita `ResolverError`, alguns códigos de validação de entrada (`INVALID_SCENARIO`, `OVERRIDE_INVALID_VALUE`, `OVERRIDE_OUT_OF_RANGE`) ainda carregam termos herdados do resolver.

## Limites locais

- Sem autenticação nem autorização.
- Sem limite de tamanho para o corpo JSON nem limite máximo de itens por pedido.
- Sem idempotência, edição ou cancelamento de pedido (`status` fixo em `CREATED`).
- Não é endurecida para tráfego externo ou uso em produção.

## Referências relacionadas

- [arquitetura.md](./arquitetura.md) — camadas e fronteiras do projeto.
- [fluxo-de-massa-e-resolver.md](./fluxo-de-massa-e-resolver.md) — regra única `applyCouponDiscount` e catálogo.
- [sqlite.md](./sqlite.md) — schema e persistência no SQLite.
- [tela.md](./tela.md) — tela mínima servida em `GET /`.
- [decisoes.md](./decisoes.md) — histórico curto das decisões técnicas.
