import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { ApiErrorResponse, OrderResponse } from "../../src/api/index.js";
import { createApiTestContext, loadCatalog, type ApiTestContext } from "./helpers.js";

const catalog = loadCatalog();

describe("API local (testes 6–15)", () => {
  let ctx: ApiTestContext;

  beforeEach(async () => {
    ctx = await createApiTestContext(catalog);
  });

  afterEach(async () => {
    await ctx.close();
  });

  it("6. GET /health responde 200 com { status: 'ok' }", async () => {
    const res = await fetch(`${ctx.baseUrl}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok" });
  });

  it("7. POST /orders cria pedido sem cupom (201), usa pagamento padrão e total igual ao subtotal", async () => {
    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 2 }],
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as OrderResponse;
    assert.match(body.id, /^ord_/);
    assert.equal(body.status, "CREATED");
    assert.equal(body.paymentMethod, catalog.defaults.paymentMethod);
    assert.equal(body.couponCode, null);
    assert.equal(body.subtotalCents, 10000);
    assert.equal(body.discountCents, 0);
    assert.equal(body.discountMeta, null);
    assert.equal(body.totalCents, 10000);
    assert.equal(ctx.repository.countOrders(), 1);
  });

  it("8. POST /orders aplica cupom percentual (DESC10) com Math.round e capApplied false", async () => {
    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 2, unitPriceCents: 3333 }],
        couponCode: "DESC10",
        paymentMethod: "cartao",
        referenceDate: "2026-12-30",
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as OrderResponse;
    assert.equal(body.subtotalCents, 6666);
    assert.equal(body.discountCents, 667);
    assert.equal(body.totalCents, 5999);
    assert.deepEqual(body.roundingPolicy, {
      formula: "Math.round",
      status: "placeholder",
    });
    assert.equal(body.discountMeta?.capApplied, false);
  });

  it("9. POST /orders limita desconto ao teto (DESC20TETO) com capApplied true", async () => {
    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-vip",
        items: [{ productId: "prod-tenis", quantity: 1 }],
        couponCode: "DESC20TETO",
        paymentMethod: "pix",
        referenceDate: "2026-12-30",
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as OrderResponse;
    assert.equal(body.subtotalCents, 20000);
    assert.equal(body.discountMeta?.rawDiscountCents, 4000);
    assert.equal(body.discountMeta?.capCents, 3000);
    assert.equal(body.discountMeta?.capApplied, true);
    assert.equal(body.discountCents, 3000);
    assert.equal(body.totalCents, 17000);
  });

  it("10. POST /orders recusa cupom abaixo do mínimo (422) sem gravar no banco", async () => {
    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-meia", quantity: 1 }],
        couponCode: "DESC10",
      }),
    });

    assert.equal(res.status, 422);
    const body = (await res.json()) as ApiErrorResponse;
    assert.equal(body.error.code, "COUPON_MIN_SUBTOTAL_NOT_MET");
    assert.equal(ctx.repository.countOrders(), 0);
  });

  it("11. POST /orders recusa cupom inexistente (404) e expirado (422) sem gravar no banco", async () => {
    const missing = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-tenis", quantity: 1 }],
        couponCode: "NAOEXISTE",
        referenceDate: "2026-12-30",
      }),
    });
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as ApiErrorResponse).error.code, "COUPON_NOT_FOUND");

    const expired = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-tenis", quantity: 1 }],
        couponCode: "EXPIRADO10",
        referenceDate: "2026-12-30",
      }),
    });
    assert.equal(expired.status, 422);
    assert.equal(((await expired.json()) as ApiErrorResponse).error.code, "COUPON_EXPIRED");
    assert.equal(ctx.repository.countOrders(), 0);
  });

  it("12. POST /orders recusa referências inexistentes (404) e payloads/faixas inválidos (400)", async () => {
    const notFoundCases = [
      {
        payload: { customerId: "cust-x", items: [{ productId: "prod-camiseta", quantity: 1 }] },
        expectedCode: "CUSTOMER_NOT_FOUND",
      },
      {
        payload: { customerId: "cust-padrao", items: [{ productId: "prod-x", quantity: 1 }] },
        expectedCode: "PRODUCT_NOT_FOUND",
      },
      {
        payload: {
          customerId: "cust-padrao",
          items: [{ productId: "prod-camiseta", quantity: 1 }],
          paymentMethod: "dinheiro",
        },
        expectedCode: "PAYMENT_METHOD_NOT_FOUND",
      },
    ];

    for (const c of notFoundCases) {
      const res = await fetch(`${ctx.baseUrl}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(c.payload),
      });
      assert.equal(res.status, 404);
      assert.equal(((await res.json()) as ApiErrorResponse).error.code, c.expectedCode);
    }

    const malformed = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{json-invalido",
    });
    assert.equal(malformed.status, 400);

    const emptyItems = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ customerId: "cust-padrao", items: [] }),
    });
    assert.equal(emptyItems.status, 400);
    assert.equal(((await emptyItems.json()) as ApiErrorResponse).error.code, "INVALID_ITEMS");

    const outOfRange = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 99 }],
      }),
    });
    assert.equal(outOfRange.status, 400);
    assert.equal(
      ((await outOfRange.json()) as ApiErrorResponse).error.code,
      "OVERRIDE_OUT_OF_RANGE",
    );

    assert.equal(ctx.repository.countOrders(), 0);
  });

  it("13. POST /orders recusa campos de cenário ou totais enviados pelo cliente (400 UNKNOWN_FIELD)", async () => {
    const forbiddenFields: Array<Record<string, unknown>> = [
      { variant: "cupom_valido" },
      { seed: 42 },
      { scenarioName: "cenario-teste" },
      { placeholders: { observacaoPlaceholder: "x" } },
      { subtotalCents: 100 },
      { discountCents: 50 },
      { totalCents: 50 },
    ];

    for (const extra of forbiddenFields) {
      const res = await fetch(`${ctx.baseUrl}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId: "cust-padrao",
          items: [{ productId: "prod-camiseta", quantity: 1 }],
          ...extra,
        }),
      });
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as ApiErrorResponse).error.code, "UNKNOWN_FIELD");
    }

    assert.equal(ctx.repository.countOrders(), 0);
  });

  it("14. GET /orders/:id retorna 200 com o pedido salvo e 404 para id inexistente", async () => {
    const createdRes = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 2 }],
        couponCode: "DESC10",
      }),
    });
    const created = (await createdRes.json()) as OrderResponse;

    const getRes = await fetch(`${ctx.baseUrl}/orders/${created.id}`);
    assert.equal(getRes.status, 200);
    assert.deepEqual(await getRes.json(), created);

    const notFoundRes = await fetch(`${ctx.baseUrl}/orders/ord-nao-existe`);
    assert.equal(notFoundRes.status, 404);
    assert.equal(
      ((await notFoundRes.json()) as ApiErrorResponse).error.code,
      "ORDER_NOT_FOUND",
    );
  });

  it("15. GET /orders retorna 200 com a lista dos pedidos gravados", async () => {
    for (const customerId of ["cust-padrao", "cust-vip"]) {
      const res = await fetch(`${ctx.baseUrl}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId,
          items: [{ productId: "prod-camiseta", quantity: 1 }],
        }),
      });
      assert.equal(res.status, 201);
    }

    const listRes = await fetch(`${ctx.baseUrl}/orders`);
    assert.equal(listRes.status, 200);
    const body = (await listRes.json()) as { orders: OrderResponse[] };
    assert.equal(body.orders.length, 2);
    assert.deepEqual(
      body.orders.map((order) => order.customerId),
      ["cust-padrao", "cust-vip"],
    );
  });

  it("A1. GET /orders/% retorna erro de cliente padronizado (400), nunca 500", async () => {
    const res = await fetch(`${ctx.baseUrl}/orders/%`);
    assert.equal(res.status, 400);
    const body = (await res.json()) as ApiErrorResponse;
    assert.equal(body.error.code, "INVALID_ORDER_ID");
    assert.ok(body.error.message.trim().length > 0);
  });

  it("M6. POST /orders recusa tipos inválidos (400) sem gravar no banco", async () => {
    const invalidPayloads: unknown[] = [
      null,
      [],
      { customerId: 123, items: [{ productId: "prod-camiseta", quantity: 1 }] },
      { customerId: "cust-padrao", items: [{ productId: "prod-camiseta", quantity: "1" }] },
      { customerId: "cust-padrao", items: [{ productId: "prod-camiseta", quantity: 1.5 }] },
      {
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 1, unitPriceCents: "5000" }],
      },
      {
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 1 }],
        couponCode: 10,
      },
      {
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 1 }],
        paymentMethod: 99,
      },
      {
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 1 }],
        referenceDate: 20261230,
      },
    ];

    for (const payload of invalidPayloads) {
      const res = await fetch(`${ctx.baseUrl}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      assert.equal(res.status, 400, `esperava 400 para ${JSON.stringify(payload)}`);
      const body = (await res.json()) as ApiErrorResponse;
      assert.equal(typeof body.error.code, "string");
      assert.ok(body.error.message.trim().length > 0);
    }

    assert.equal(ctx.repository.countOrders(), 0);
  });
});
