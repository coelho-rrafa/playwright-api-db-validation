# Persistência SQLite

Este documento descreve o schema, as constraints, o repositório transacional e o padrão de conferência direta no SQLite implementados em `src/db/` e usados pelos testes.

## Inicialização

`openDatabase(dbPath)` em `src/db/database.ts` usa `DatabaseSync` de `node:sqlite` (Node `22.13+`, recurso experimental que emite `ExperimentalWarning` no console).

Ao abrir o banco:

1. Executa `PRAGMA foreign_keys = ON;` para ativar integridade referencial.
2. Executa `SCHEMA_SQL` idempotente (`CREATE TABLE IF NOT EXISTS` e `CREATE INDEX IF NOT EXISTS`).

## Schema

### Tabela `orders` (16 colunas)

| Coluna | Tipo e nulabilidade | Constraint / observação |
| --- | --- | --- |
| `id` | `TEXT PRIMARY KEY` | Identificador do pedido (`ord_<uuid>` via API). |
| `customer_id` | `TEXT NOT NULL` | ID do cliente sintético. |
| `payment_method` | `TEXT NOT NULL` | Forma de pagamento aplicada. |
| `coupon_code` | `TEXT NULL` | `NULL` real quando não há cupom. |
| `status` | `TEXT NOT NULL` | `CHECK (status IN ('CREATED'))`. |
| `subtotal_cents` | `INTEGER NOT NULL` | `CHECK (subtotal_cents >= 0)`. |
| `discount_cents` | `INTEGER NOT NULL` | `CHECK (discount_cents >= 0 AND discount_cents <= subtotal_cents)`. |
| `total_cents` | `INTEGER NOT NULL` | `CHECK (total_cents = subtotal_cents - discount_cents)`. |
| `discount_percent` | `INTEGER NULL` | Percentual aplicado do cupom (`NULL` sem cupom). |
| `discount_cap_cents` | `INTEGER NULL` | Teto do cupom em centavos (`NULL` sem cupom). |
| `discount_min_subtotal_cents` | `INTEGER NULL` | Subtotal mínimo do cupom em centavos (`NULL` sem cupom). |
| `discount_raw_cents` | `INTEGER NULL` | Desconto bruto antes do teto (`NULL` sem cupom). |
| `discount_cap_applied` | `INTEGER NULL` | `CHECK (discount_cap_applied IN (0, 1))`; `0` = não, `1` = sim, `NULL` sem cupom. |
| `rounding_policy` | `TEXT NOT NULL` | Política aplicada (`"Math.round"`). |
| `reference_date` | `TEXT NOT NULL` | Data ISO de referência usada na validação. |
| `created_at` | `TEXT NOT NULL` | Timestamp ISO de criação. |

### Tabela `order_items` (7 colunas)

| Coluna | Tipo e nulabilidade | Constraint / observação |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY AUTOINCREMENT` | Chave sequencial usada na ordenação dos itens. |
| `order_id` | `TEXT NOT NULL` | `REFERENCES orders(id) ON DELETE CASCADE`. |
| `product_id` | `TEXT NOT NULL` | ID do produto sintético. |
| `product_name` | `TEXT NOT NULL` | Nome do produto no momento da gravação. |
| `quantity` | `INTEGER NOT NULL` | `CHECK (quantity > 0)`. |
| `unit_price_cents` | `INTEGER NOT NULL` | `CHECK (unit_price_cents >= 0)`. |
| `line_total_cents` | `INTEGER NOT NULL` | `CHECK (line_total_cents = quantity * unit_price_cents)`. |

Índice: `idx_order_items_order_id` em `order_items(order_id)`.

### Pedido sem cupom vs com cupom

- **Sem cupom:** `coupon_code`, `discount_percent`, `discount_cap_cents`, `discount_min_subtotal_cents`, `discount_raw_cents` e `discount_cap_applied` são gravados como `NULL` real; `discount_cents = 0` e `total_cents = subtotal_cents`.
- **Com cupom:** todas as 6 colunas acima vêm preenchidas; `discount_cap_applied` recebe `1` quando o teto foi aplicado e `0` quando não foi. Na leitura (`rowToOrder`), o repositório só reconstrói `discountMeta` quando todas as 6 colunas são não nulas.

## Repositório transacional (`createOrderRepository`)

Implementado em `src/db/order-repository.ts`, expõe 5 operações com statements preparados:

- `saveOrder(order)`: envolve a inserção em `orders` e o loop de `order_items` em `BEGIN IMMEDIATE` ... `COMMIT`. Se qualquer inserção falhar (ex.: violação de `CHECK` em um item), executa `ROLLBACK` e relança o erro, impedindo gravação parcial.
- `findOrderById(id)`: busca um pedido por `id` e seus itens ordenados; retorna `null` se não existir.
- `listOrders()`: retorna todos os pedidos com seus respectivos itens.
- `countOrders()`: `SELECT COUNT(*) as total FROM orders`.
- `countOrderItems(orderId)`: `SELECT COUNT(*) as total FROM order_items WHERE order_id = ?`.

### Ordenação determinística

- `orders`: `ORDER BY rowid ASC` (preserva a ordem de inserção).
- `order_items`: `ORDER BY id ASC` (preserva a ordem em que os itens foram inseridos).

## `SELECT` direto nos testes

Nos testes Playwright (`api` e `e2e`), a verificação de banco não depende apenas do repositório nem da resposta da API. Os helpers em [helpers.ts](../tests/playwright/helpers.ts) consultam o SQLite diretamente:

- `queryOrderDirectSqlite(db, orderId)`: executa `SELECT` explícito das 16 colunas de `orders` e das 5 colunas de dados de `order_items` (com `ORDER BY id ASC`), validando `NULL` real, `discount_cap_applied` (`0`/`1`), `rounding_policy`, totais e itens.
- `countDirectSqlite(db)`: executa `SELECT COUNT(*) AS total` em `orders` e em `order_items` para provar que recusas (`400`/`404`/`422`) não deixaram nenhum registro gravado.

Além disso, [db.test.ts](../tests/api/db.test.ts) testa diretamente no SQLite as constraints `CHECK`, a `FOREIGN KEY` (item órfão) e o rollback transacional quando um item falha.

## Onde o arquivo SQLite é criado

- **Testes (`node:test` e Playwright):** diretório temporário único em `os.tmpdir()`, removido ao final de cada teste.
- **Execução local manual (`npm.cmd start`):** `test-results/local-orders.sqlite`, criado por `scripts/start.ts` e ignorado pelo Git (`.gitignore` ignora `test-results/` e `*.sqlite*`).

## Limites locais

- Sem migrações versionadas (apenas `CREATE TABLE IF NOT EXISTS`).
- Não há camada de pool nem ajuste para alta concorrência.
- `node:sqlite` é módulo experimental no Node `22.13+`.

## Referências relacionadas

- [arquitetura.md](./arquitetura.md) — camadas e fronteiras do projeto.
- [api.md](./api.md) — contrato HTTP que persiste e lê os pedidos.
- [decisoes.md](./decisoes.md) — decisões sobre centavos inteiros, `node:sqlite` e `status`.
- [tests/api/db.test.ts](../tests/api/db.test.ts) — testes das constraints e rollback.
- [tests/playwright/helpers.ts](../tests/playwright/helpers.ts) — helpers de `SELECT` direto.
