# Fluxo de massa e resolver

Este documento descreve como uma massa sintética é declarada, validada e transformada em manifesto determinístico por `config/catalog.json` e `src/resolver/`. Não cobre contrato HTTP (`src/api/`) nem schema SQLite (`src/db/`).

## Fluxo de massa

```text
ScenarioDeclaration (intenção + variante + seed)
        +
config/catalog.json (catálogo, padrões, faixas e placeholders)
        ↓
resolveScenario(scenario, catalog)
        ↓
ResolvedManifest (escolhas, itens resolvidos, totais, metadados e seed)
```

- A entrada de teste declara apenas a intenção e a `seed`.
- `resolveScenario` (`src/resolver/resolve-scenario.ts`) valida chaves, referências do catálogo, `placeholders`, `overrides`, `seed`, datas e regra da variante.
- A conversão de `ResolvedManifest` para entrada da API fica nos helpers de teste, fora de `src/api/`. Assim a aplicação não conhece cenário, variante, `seed` nem manifesto.

## Estrutura de `config/catalog.json`

O arquivo [catalog.json](../config/catalog.json) concentra todas as opções sintéticas permitidas pelo resolver:

- **`_meta`:** metadados do domínio (`domain: "pedidos-com-desconto-sintetico"`, `currency: "BRL"`, `monetaryUnit: "cents"`, `roundingPolicy: "Math.round"`, `roundingPolicyStatus: "placeholder"`, `note`).
- **`defaults`:**
  - `paymentMethod`: `"pix"`;
  - `referenceDate`: `"2026-12-30"` (`referenceDateStatus: "placeholder"`).
- **`allowedOverrides`** (`allowedOverridesStatus: "placeholder"`): `["quantity", "unitPriceCents"]`.
- **`ranges`** (ambas com `status: "placeholder"`):
  - `quantity`: inteiro de `1` a `5`;
  - `unitPriceCents`: inteiro de `1000` a `30000`.
- **`customers`:**
  - `cust-padrao` — Cliente Sintético Padrão (`tier: "standard"`);
  - `cust-vip` — Cliente Sintético VIP (`tier: "vip"`).
- **`products`:**
  - `prod-camiseta` — Camiseta Sintética (`basePriceCents: 5000`);
  - `prod-tenis` — Tênis Sintético (`basePriceCents: 20000`);
  - `prod-meia` — Meia Sintética (`basePriceCents: 2500`).
- **`paymentMethods`:**
  - `pix` — PIX Sintético;
  - `cartao` — Cartão Sintético;
  - `boleto` — Boleto Sintético.
- **`coupons`:**

| Código | `percent` | `capCents` | `minSubtotalCents` | `expiresAt` |
| --- | --- | --- | --- | --- |
| `DESC10` | `10` | `5000` | `5000` | `2027-01-31` |
| `DESC20TETO` | `20` | `3000` | `10000` | `2027-01-31` |
| `EXPIRADO10` | `10` | `2000` | `1000` | `2026-01-01` |

- **`placeholders`:** `["observacaoPlaceholder"]`. Apenas chaves listadas aqui são aceitas em `scenario.placeholders` e entram no manifesto com `status: "placeholder"` e `effect: "none"`.

Qualquer chave desconhecida no cenário, em um item ou em `placeholders` é recusada com `UNKNOWN_FIELD`.

## Declaração de cenário (`ScenarioDeclaration`)

Definida em `src/resolver/types.ts`:

- **Chaves permitidas no cenário:** `name`, `variant`, `customerId`, `items`, `couponCode`, `paymentMethod`, `seed`, `referenceDate`, `placeholders`.
- **Chaves permitidas em cada item (`items[i]`):** `productId`, `quantity`, `unitPriceCents`, `randomize` (`{ quantity?: boolean, unitPriceCents?: boolean }`), `overrides`.
- **Padrões aplicados na ausência:**
  - `paymentMethod` omitido usa `catalog.defaults.paymentMethod` (`"pix"`) e grava `choices.paymentMethodSource = "default"` (quando informado, `"declared"`).
  - `referenceDate` omitida usa `catalog.defaults.referenceDate` (`"2026-12-30"`).
  - `placeholders` omitido resulta em lista vazia `[]` no manifesto.

Ordem de validação em `resolveScenario`: chaves desconhecidas → `name` não vazio → `items` como array não vazio → existência de `customerId` → existência de `paymentMethod` (ou padrão) → `placeholders` permitidos → inicialização do PRNG com `seed` → resolução de cada item → soma de `subtotalCents` → `calculateDiscount` → `totalCents = subtotalCents - discountCents`.

## Precedência de resolução por item (`resolveItem`)

Antes de escolher os valores finais de um item, `validateOverrides` valida todas as chaves de `item.overrides`: chave fora de `catalog.allowedOverrides` gera `OVERRIDE_NOT_ALLOWED`, valor não inteiro gera `OVERRIDE_INVALID_VALUE` e valor fora de `catalog.ranges` gera `OVERRIDE_OUT_OF_RANGE`.

Ordem de precedência para cada campo numérico:

- **`quantity`:**
  1. `item.overrides.quantity` (registra `"quantity"` em `appliedOverrides`);
  2. `item.randomize.quantity === true` (sorteia inteiro em `catalog.ranges.quantity` e registra `"quantity"` em `randomizedFields`);
  3. `item.quantity` declarado (validado como inteiro na faixa `catalog.ranges.quantity`);
  4. padrão fixo `1`.
- **`unitPriceCents`:**
  1. `item.overrides.unitPriceCents` (registra `"unitPriceCents"` em `appliedOverrides`);
  2. `item.randomize.unitPriceCents === true` (sorteia inteiro em `catalog.ranges.unitPriceCents` e registra `"unitPriceCents"` em `randomizedFields`);
  3. `item.unitPriceCents` declarado (validado como inteiro na faixa `catalog.ranges.unitPriceCents`);
  4. `product.basePriceCents` do catálogo.

O total da linha é calculado exatamente em centavos inteiros: `lineTotalCents = quantity * unitPriceCents`.

## PRNG determinístico com `seed`

Implementado em `src/resolver/seeded-random.ts`, sem dependências externas:

- **Normalização da `seed`:**
  - `number`: exige `Number.isFinite(seed)` (senão `INVALID_SCENARIO`) e aplica `seed >>> 0`.
  - `string`: exige `seed.trim().length > 0` (senão `INVALID_SCENARIO`) e converte para inteiro de 32 bits via **FNV-1a** (offset `2166136261`, primo `16777619`, saída `>>> 0`).
- **Gerador:** **Mulberry32** sobre o estado de 32 bits.
  - `next()` devolve ponto flutuante determinístico em `[0, 1)`.
  - `nextInt(min, max)` aplica `Math.ceil(min)` e `Math.floor(max)`, recusa faixa inválida (`INVALID_SCENARIO`) e retorna inteiro inclusivo em `[low, high]`.
- **Determinismo:** mesma entrada com a mesma `seed` gera sempre o mesmo `ResolvedManifest`.

## Fonte única de desconto (`applyCouponDiscount`) e validação de data

Implementados em `src/resolver/discount.ts` e exportados em `src/resolver/index.ts`.

### `validateReferenceDate(referenceDate)`

1. Exige formato `YYYY-MM-DD` (regex `/^\d{4}-\d{2}-\d{2}$/`).
2. Exige `month` em `1..12`, `day` em `1..31` e `year >= 1970`.
3. Reconstrói a data em `Date.UTC(year, month - 1, day)` e compara ano, mês e dia para barrar datas inexistentes no calendário (como `2026-02-31`, `2026-02-29` e `2026-04-31`), mantendo anos bissextos válidos (como `2024-02-29`).

Qualquer falha lança `INVALID_REFERENCE_DATE`.

### `applyCouponDiscount(input)`

É a fonte única da regra de desconto, reutilizada tanto pelo resolver quanto pela API:

1. Chama `validateReferenceDate(input.referenceDate)`.
2. Se `couponCode` for `undefined` ou `null`, retorna `{ discountCents: 0, discountMeta: null }`.
3. Se `couponCode.trim().length === 0`, lança `COUPON_REQUIRED`.
4. Procura o código exato em `catalog.coupons`; se não existir, lança `COUPON_NOT_FOUND`.
5. Se `coupon.expiresAt < input.referenceDate`, lança `COUPON_EXPIRED`. Quando `expiresAt === referenceDate`, o cupom ainda é válido.
6. Se `input.subtotalCents < coupon.minSubtotalCents`, lança `COUPON_MIN_SUBTOTAL_NOT_MET`. Quando `subtotalCents === minSubtotalCents`, o cupom é aceito.
7. Calcula `rawDiscountCents = Math.round((input.subtotalCents * coupon.percent) / 100)` (`Math.round` marcado como placeholder no catálogo e no manifesto).
8. Define `capApplied = rawDiscountCents > coupon.capCents` e `discountCents = capApplied ? coupon.capCents : rawDiscountCents`. Quando `rawDiscountCents === capCents`, `capApplied` permanece `false`.

## As 5 variantes

`KNOWN_VARIANTS` em `src/resolver/types.ts` define exatamente 5 variantes. `calculateDiscount` (`src/resolver/discount.ts`) recusa qualquer outro valor com `UNKNOWN_VARIANT` e valida `referenceDate`.

| Variante | Regra de entrada | Comportamento esperado | Quando falha |
| --- | --- | --- | --- |
| `sem_cupom` | `couponCode` deve ser `undefined` | Chama `applyCouponDiscount` com `null`; retorna desconto `0` e `discountMeta: null` | Se `couponCode` vier definido: `COUPON_NOT_ALLOWED_FOR_VARIANT` |
| `cupom_valido` | `couponCode` obrigatório e não vazio | Aplica `applyCouponDiscount` e retorna desconto/metadados | Erros de `applyCouponDiscount` (`COUPON_REQUIRED`, `COUPON_NOT_FOUND`, `COUPON_EXPIRED`, `COUPON_MIN_SUBTOTAL_NOT_MET`); no código atual, não bloqueia `capApplied === true` |
| `cupom_com_teto` | `couponCode` obrigatório e não vazio | Aplica `applyCouponDiscount` e exige `discountMeta.capApplied === true` | Se não atingir o teto: `VARIANT_CONDITION_NOT_MET` |
| `abaixo_do_minimo` | `couponCode` obrigatório e não vazio | Deve falhar em `applyCouponDiscount` com `COUPON_MIN_SUBTOTAL_NOT_MET` | Se o cupom passar sem erro: `VARIANT_CONDITION_NOT_MET` |
| `cupom_invalido` | `couponCode` obrigatório e não vazio | Deve falhar em `applyCouponDiscount` com `COUPON_NOT_FOUND` ou `COUPON_EXPIRED` | Se o cupom passar sem erro: `VARIANT_CONDITION_NOT_MET` |

## Estrutura do manifesto (`ResolvedManifest`)

Campos retornados por `resolveScenario`:

- **Identificação:** `scenarioName`, `variant`, `seed`, `referenceDate`.
- **`roundingPolicy`:** `{ formula: "Math.round", status: "placeholder" }`.
- **`choices`:** escolhas declaradas ou padrão aplicado:
  - `customerId`, `customerName`;
  - `paymentMethod`, `paymentMethodSource` (`"declared"` | `"default"`);
  - `couponCode` (`string | null`);
  - `items[]`: `{ productId, requestedQuantity, requestedUnitPriceCents }` (`null` quando não declarado).
- **`resolvedItems[]` (`ResolvedItem`):** `{ productId, productName, quantity, unitPriceCents, lineTotalCents, randomizedFields, appliedOverrides }`.
- **Totais:** `subtotalCents`, `discountCents`, `totalCents`.
- **`discountMeta` (`DiscountMetadata | null`):** `null` sem cupom, ou `{ couponCode, percent, capCents, minSubtotalCents, rawDiscountCents, capApplied }`.
- **`placeholders[]` (`PlaceholderEntry`):** `{ name, value, status: "placeholder", effect: "none" }`.

Para inspecionar uma saída real em `test-results/manifesto-exemplo.json`, use `npm.cmd run manifest:sample` (executa [generate-sample-manifest.ts](../scripts/generate-sample-manifest.ts)).

## Códigos de erro do resolver (`ResolverErrorCode`)

Os 17 códigos definidos em `src/resolver/types.ts`:

| Código | Quando ocorre |
| --- | --- |
| `INVALID_SCENARIO` | Nome do cenário vazio, `seed` inválida (não finita ou vazia) ou faixa inválida no PRNG. |
| `INVALID_ITEMS` | `items` ausente, não é array ou está vazio. |
| `CUSTOMER_NOT_FOUND` | `customerId` não encontrado em `catalog.customers`. |
| `PRODUCT_NOT_FOUND` | `productId` não encontrado em `catalog.products`. |
| `PAYMENT_METHOD_NOT_FOUND` | `paymentMethod` não encontrado em `catalog.paymentMethods`. |
| `OVERRIDE_NOT_ALLOWED` | Chave em `item.overrides` fora de `catalog.allowedOverrides`. |
| `OVERRIDE_OUT_OF_RANGE` | `quantity` ou `unitPriceCents` (declarado ou via override) fora de `catalog.ranges`. |
| `OVERRIDE_INVALID_VALUE` | `quantity` ou `unitPriceCents` (declarado ou via override) não é número inteiro. |
| `UNKNOWN_VARIANT` | `variant` não está em `KNOWN_VARIANTS`. |
| `VARIANT_CONDITION_NOT_MET` | Resultado de `applyCouponDiscount` contradiz a condição exigida pela variante (`cupom_com_teto`, `abaixo_do_minimo` ou `cupom_invalido`). |
| `COUPON_REQUIRED` | `couponCode` vazio em `applyCouponDiscount`, ou ausente/vazio em variante que exige cupom. |
| `COUPON_NOT_ALLOWED_FOR_VARIANT` | `couponCode` informado na variante `sem_cupom`. |
| `COUPON_NOT_FOUND` | `couponCode` não encontrado em `catalog.coupons`. |
| `COUPON_EXPIRED` | `coupon.expiresAt < referenceDate`. |
| `COUPON_MIN_SUBTOTAL_NOT_MET` | `subtotalCents < coupon.minSubtotalCents`. |
| `INVALID_REFERENCE_DATE` | Data fora do formato `YYYY-MM-DD`, fora do intervalo ou inexistente no calendário. |
| `UNKNOWN_FIELD` | Chave desconhecida no cenário, em `items[i]` ou em `placeholders`. |

*(Nota: a API também reutiliza `ResolverError` na camada de precificação; os códigos próprios de HTTP e o mapeamento de status ficam fora deste documento.)*

## Referências relacionadas

- [arquitetura.md](./arquitetura.md) — visão geral das camadas e fronteiras.
- [decisoes.md](./decisoes.md) — decisões técnicas registradas por fatia.
- [config/catalog.json](../config/catalog.json) — fonte única dos dados sintéticos do catálogo.
- [scripts/generate-sample-manifest.ts](../scripts/generate-sample-manifest.ts) — geração de manifesto de exemplo.
- [README.md](../README.md) — visão geral e comandos rápidos.
