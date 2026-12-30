# Tela mínima (`src/web/index.html`)

Este documento descreve a interface web mínima em HTML/CSS/JS vanilla servida em `GET /` (ou `GET /index.html`). Ela não usa framework frontend nem etapa extra de build.

## Isolamento

A tela apenas coleta dados de entrada, envia `POST /orders` e exibe o retorno real da API:

- Não conhece cenário de teste, variante, `seed` nem manifesto.
- Não calcula subtotal, desconto nem total no navegador.
- Não envia campos de cenário ou totais calculados para a API.

## Inicialização e `data-ready`

Ao carregar a página, o script executa `init()`:

1. Chama `fetch("/catalog")` para obter `customers`, `products`, `paymentMethods`, `defaults` e `ranges`.
2. Preenche os `<select>` de cliente e forma de pagamento com as opções públicas do catálogo.
3. Executa `resetForm()`, que seleciona o primeiro cliente, aplica `defaults.paymentMethod` e `defaults.referenceDate`, limpa o cupom, cria 1 linha de item e oculta os painéis de sucesso/erro.
4. Define `form.dataset.ready = "true"` (`form[data-ready="true"]`), sinalizando que o formulário terminou de carregar.

Falhas na carga inicial exibem o painel de erro com `CATALOG_ERROR` (resposta HTTP não OK em `/catalog`) ou `INIT_ERROR` (exceção durante a inicialização).

## Elementos e `data-testid`

### Formulário (`#order-form`, `novalidate`)

| Elemento | `data-testid` | Papel / comportamento |
| --- | --- | --- |
| `<select>` cliente | `customer-select` | Lista opções de `catalog.customers` (`nome (id)`). |
| `<select>` pagamento | `payment-select` | Lista `catalog.paymentMethods`; inicia em `catalog.defaults.paymentMethod`. |
| Contêiner de itens | `items-list` | Agrupa as linhas dinâmicas de item. |
| Linha de item | `item-row` | Uma linha por item do pedido. |
| `<select>` produto | `item-product` | Lista `catalog.products` (`nome (id)`). |
| `<input type="number">` quantidade | `item-quantity` | Inicia em `"1"`, `step="1"`. Se vazio no submit, envia `NaN` (serializado como `null` no JSON e recusado pela API com `400`). |
| `<input type="number">` preço unitário | `item-unit-price` | **Opcional (placeholder sintético):** `placeholder="Placeholder sintético"`. Quando vazio, a chave `unitPriceCents` é omitida do payload e a API usa `basePriceCents`. |
| `<button>` remover item | `remove-item` | Remove a linha; fica `disabled` quando resta apenas 1 item. |
| `<button>` adicionar item | `add-item` | Cria nova linha em `items-list`. |
| `<input type="text">` cupom | `coupon-input` | Opcional, texto livre. Quando vazio (após `trim()`), envia `couponCode: null`. |
| `<input type="date">` data de referência | `reference-date-input` | Inicia em `catalog.defaults.referenceDate`. |
| `<button type="submit">` criar pedido | `submit-order` | Dispara `POST /orders`. |
| `<button type="button">` limpar | `reset-form` | Executa `resetForm()` sem chamar a API nem gravar no SQLite. |

### Painel de sucesso (`role="status"`)

Inicia oculto (`hidden`). Ao receber resposta `2xx` de `POST /orders`, exibe `order-result` e oculta `order-error`:

| Campo exibido | `data-testid` | Valor renderizado |
| --- | --- | --- |
| Painel | `order-result` | Contêiner de status (`role="status"`). |
| ID do pedido | `result-id` | `order.id` |
| Status | `result-status` | `order.status` (`CREATED`) |
| Cliente | `result-customer` | `order.customerId` |
| Pagamento | `result-payment` | `order.paymentMethod` |
| Cupom | `result-coupon` | `"Sem cupom"` quando `order.couponCode === null`, senão o código retornado. |
| Subtotal | `result-subtotal` | `<N> centavos (R$ X,XX)` |
| Desconto | `result-discount` | `<N> centavos (R$ X,XX)` |
| Total | `result-total` | `<N> centavos (R$ X,XX)` |
| Política de arredondamento | `result-rounding` | `<formula> — <status>` (`Math.round — placeholder`) |
| Teto aplicado | `result-cap-applied` | `"Não aplicável"` se `discountMeta === null`, `"Sim"` se `capApplied === true`, senão `"Não"`. |
| Itens criados | `result-items` | Lista `<ul>` com `<productId> — <productName> × <quantity> (<unit> cada = <lineTotal>)`. |

### Painel de erro (`role="alert"`)

Inicia oculto (`hidden`). Em erro HTTP da API ou falha de rede, exibe `order-error` e oculta `order-result`:

| Campo exibido | `data-testid` | Valor renderizado |
| --- | --- | --- |
| Painel | `order-error` | Contêiner de alerta (`role="alert"`). |
| Código | `error-code` | `body.error.code`, ou fallback (`HTTP_ERROR`, `NETWORK_ERROR`, `CATALOG_ERROR`, `INIT_ERROR`). |
| Mensagem | `error-message` | `body.error.message` ou mensagem do erro. |

## Envio e limpeza

- No `submit`, o formulário monta apenas `customerId`, `items`, `couponCode`, `paymentMethod` e `referenceDate`, oculta feedbacks anteriores e chama `fetch("/orders", { method: "POST", ... })`.
- `novalidate` desliga a validação nativa do navegador para que erros de entrada cheguem à API e sejam exibidos no painel padronizado de erro.
- O botão **Limpar** restaura o cliente inicial, o pagamento padrão (`pix`), a `referenceDate` padrão, esvazia cupom e preço opcional, deixa exatamente 1 item com quantidade `"1"` e oculta ambos os painéis de feedback.

## Limites locais

- Interface mínima para prova sintética: sem responsividade avançada, autenticação, listagem, edição ou cancelamento de pedidos.
- Não exibe os cupons válidos do catálogo (pois `GET /catalog` não os expõe).
- O campo `unitPriceCents` existe apenas como placeholder sintético alinhado às Fatias 1–3.

## Referências relacionadas

- [arquitetura.md](./arquitetura.md) — camadas e fronteiras do projeto.
- [api.md](./api.md) — contrato de `GET /`, `GET /catalog` e `POST /orders`.
- [src/web/index.html](../src/web/index.html) — implementação da tela.
- [tests/e2e/orders-ui.spec.ts](../tests/e2e/orders-ui.spec.ts) — testes E2E Playwright sobre a tela.
