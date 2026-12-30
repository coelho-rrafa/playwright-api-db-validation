# Fatia 3 — Playwright validando API e banco

> **Registro histórico:** este documento registra o escopo e a lista de testes aprovados na entrega da Fatia 3. Para a referência atual do projeto, consulte [arquitetura.md](./arquitetura.md), [decisoes.md](./decisoes.md), os demais documentos vivos em `docs/` e o [README.md](../README.md).

Objetivo: provar com Playwright (`APIRequestContext`, sem navegador/UI) o fluxo completo a partir do cenário declarado: **cenário declarado → manifesto resolvido → APIRequestContext → validação completa de status, contrato, tipos e erro → `SELECT` direto no SQLite**.

## Decisões aprovadas

- Runner: `@playwright/test` como única nova `devDependency`, **sem** instalar navegadores (`playwright install` não executado).
- Somente `APIRequestContext` nos specs Playwright (sem `fetch` direto).
- Validação completa além do status: status HTTP, método/rota, conteúdo, schema e tipos estritos (ex.: número vs string, `null` real vs `""`/`"null"`/ausente, `boolean`), estrutura de erro `{ error: { code, message } }` e `SELECT` SQL explícito direto no SQLite.
- Isolamento por teste: diretório temporário único em `os.tmpdir()` com SQLite próprio + `createApiServer` em `127.0.0.1:0` (porta efêmera), encerrados e removidos no teardown.
- Artefatos e anexos (manifestos, report HTML) exclusivamente em `test-results/` (gitignored).
- Nenhuma alteração de comportamento nas Fatias 1 e 2.
- Scripts: `test:pw` e `test:all`, preservando `test`, `test:unit` e `test:api`.

## Lista de testes da Fatia 3 (8 testes)

1. `sem_cupom`: cenário com `paymentMethod` omitido → manifesto → `POST /orders` (`201`, `couponCode: null` real, `discountCents: 0`, `discountMeta: null`, `paymentMethod` padrão) → `GET /orders/:id` (`200`) → `SELECT` direto confirma `coupon_code IS NULL` e totais iguais ao manifesto.
2. `cupom_valido`: cenário com `seed` fixa, `DESC10` e `unitPriceCents: 3333` (`Math.round`) → `POST /orders` (`201`, tipos, `capApplied: false`) → `SELECT` direto confirma subtotal, desconto, total, metadados e itens iguais ao manifesto.
3. `cupom_com_teto`: cenário com `DESC20TETO` e 2 itens (`prod-tenis` + `prod-meia`) → `POST /orders` (`201`, `rawDiscountCents > capCents`, `discountCents === capCents`, `capApplied: true`) → `SELECT` direto confirma `discount_cap_applied === 1`, 2 linhas em `order_items` e `total_cents`.
4. `abaixo_do_minimo`: confirma recusa no resolver (`COUPON_MIN_SUBTOTAL_NOT_MET`) → envia payload equivalente direto em `POST /orders` (`422`, contrato `{ error: { code, message } }`) → `SELECT COUNT(*)` confirma `0` pedidos e `0` itens.
5. `cupom_invalido`: `NAOEXISTE` e `EXPIRADO10` (com `referenceDate` fixa) → confirma recusa no resolver → envia payloads equivalentes em `POST /orders` (`404` `COUPON_NOT_FOUND` e `422` `COUPON_EXPIRED`) → `SELECT COUNT(*)` confirma `0` registros gravados.
6. Determinismo com `seed` fixa: resolve o mesmo cenário duas vezes com a mesma `seed`, confirma manifestos idênticos e prova que o pedido criado pela API e lido no SQLite mantém os mesmos valores financeiros e itens.
7. Fronteira API sem cenário: envia `POST /orders` com campos proibidos (`variant`, `seed`, `scenarioName`, `totalCents`) → `400` (`UNKNOWN_FIELD`) → `SELECT COUNT(*)` igual a `0`.
8. Listagem e consulta inexistente: cria pedido via `POST /orders` → `GET /orders` (`200`, contagem e tipos coerentes ao `SELECT COUNT(*)`) e `GET /orders/ord-inexistente` (`404`, `ORDER_NOT_FOUND`).

## Não entra na Fatia 3

- Tela / UI e download de navegadores (entram na Fatia 4)
- Autenticação, CI/remote/push e publicação
- Dados reais ou contexto corporativo
