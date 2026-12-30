import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { ApiErrorResponse, OrderResponse } from "../../src/api/index.js";
import { resolveScenario, ResolverError } from "../../src/resolver/index.js";
import {
  createApiTestContext,
  loadCatalog,
  manifestToCreateOrderRequest,
  type ApiTestContext,
} from "./helpers.js";

const catalog = loadCatalog();

describe("Integração resolver → API → banco (testes 16–20)", () => {
  let ctx: ApiTestContext;

  beforeEach(async () => {
    ctx = await createApiTestContext(catalog);
  });

  afterEach(async () => {
    await ctx.close();
  });

  it("16. fluxo sem_cupom: manifesto, resposta da API e SQLite coincidem", async () => {
    const manifest = resolveScenario(
      {
        name: "int-sem-cupom",
        variant: "sem_cupom",
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", randomize: { quantity: true, unitPriceCents: true } }],
        seed: "int-seed-1",
        referenceDate: "2026-12-30",
      },
      catalog,
    );

    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(manifestToCreateOrderRequest(manifest)),
    });
    assert.equal(res.status, 201);

    const apiOrder = (await res.json()) as OrderResponse;
    const dbOrder = ctx.repository.findOrderById(apiOrder.id);
    assert.ok(dbOrder);

    assert.equal(apiOrder.subtotalCents, manifest.subtotalCents);
    assert.equal(apiOrder.discountCents, 0);
    assert.equal(apiOrder.totalCents, manifest.totalCents);
    assert.equal(apiOrder.couponCode, null);
    assert.equal(apiOrder.paymentMethod, manifest.choices.paymentMethod);

    assert.equal(dbOrder.status, "CREATED");
    assert.equal(dbOrder.subtotalCents, manifest.subtotalCents);
    assert.equal(dbOrder.discountCents, 0);
    assert.equal(dbOrder.totalCents, manifest.totalCents);
    assert.equal(dbOrder.couponCode, null);
    assert.equal(dbOrder.paymentMethod, manifest.choices.paymentMethod);
    assert.equal(dbOrder.items.length, manifest.resolvedItems.length);
  });

  it("17. fluxo cupom_valido com seed fixa: manifesto, API e SQLite coincidem campo a campo", async () => {
    const manifest = resolveScenario(
      {
        name: "int-cupom-valido",
        variant: "cupom_valido",
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 2, overrides: { unitPriceCents: 3333 } }],
        couponCode: "DESC10",
        paymentMethod: "boleto",
        seed: "int-seed-2",
        referenceDate: "2026-12-30",
      },
      catalog,
    );

    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(manifestToCreateOrderRequest(manifest)),
    });
    assert.equal(res.status, 201);

    const apiOrder = (await res.json()) as OrderResponse;
    const dbOrder = ctx.repository.findOrderById(apiOrder.id);
    assert.ok(dbOrder);

    assert.equal(apiOrder.subtotalCents, manifest.subtotalCents);
    assert.equal(apiOrder.discountCents, manifest.discountCents);
    assert.equal(apiOrder.totalCents, manifest.totalCents);
    assert.deepEqual(apiOrder.discountMeta, manifest.discountMeta);
    assert.equal(apiOrder.discountMeta?.capApplied, false);

    assert.equal(dbOrder.subtotalCents, manifest.subtotalCents);
    assert.equal(dbOrder.discountCents, manifest.discountCents);
    assert.equal(dbOrder.totalCents, manifest.totalCents);
    assert.deepEqual(dbOrder.discountMeta, manifest.discountMeta);
    assert.equal(dbOrder.paymentMethod, "boleto");
    assert.equal(dbOrder.couponCode, "DESC10");
  });

  it("18. fluxo cupom_com_teto: manifesto, API e SQLite comprovam teto aplicado", async () => {
    const manifest = resolveScenario(
      {
        name: "int-cupom-teto",
        variant: "cupom_com_teto",
        customerId: "cust-vip",
        items: [
          { productId: "prod-tenis", quantity: 1 },
          { productId: "prod-meia", quantity: 2 },
        ],
        couponCode: "DESC20TETO",
        seed: "int-seed-3",
        referenceDate: "2026-12-30",
      },
      catalog,
    );

    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(manifestToCreateOrderRequest(manifest)),
    });
    assert.equal(res.status, 201);

    const apiOrder = (await res.json()) as OrderResponse;
    const dbOrder = ctx.repository.findOrderById(apiOrder.id);
    assert.ok(dbOrder);

    assert.equal(manifest.discountMeta?.capApplied, true);
    assert.equal(apiOrder.discountCents, manifest.discountMeta?.capCents);
    assert.equal(apiOrder.totalCents, manifest.subtotalCents - manifest.discountCents);
    assert.equal(dbOrder.discountCents, manifest.discountMeta?.capCents);
    assert.equal(dbOrder.discountMeta?.capApplied, true);
    assert.equal(dbOrder.totalCents, manifest.totalCents);
    assert.equal(dbOrder.items.length, 2);
  });

  it("19. fluxo abaixo_do_minimo: recusa no resolver e na API sem gravar no banco", async () => {
    assert.throws(
      () =>
        resolveScenario(
          {
            name: "int-abaixo-minimo",
            variant: "abaixo_do_minimo",
            customerId: "cust-padrao",
            items: [{ productId: "prod-meia", quantity: 1 }],
            couponCode: "DESC10",
            seed: "int-seed-4",
            referenceDate: "2026-12-30",
          },
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "COUPON_MIN_SUBTOTAL_NOT_MET");
        return true;
      },
    );

    const res = await fetch(`${ctx.baseUrl}/orders`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        customerId: "cust-padrao",
        items: [{ productId: "prod-meia", quantity: 1 }],
        couponCode: "DESC10",
        referenceDate: "2026-12-30",
      }),
    });

    assert.equal(res.status, 422);
    assert.equal(
      ((await res.json()) as ApiErrorResponse).error.code,
      "COUPON_MIN_SUBTOTAL_NOT_MET",
    );
    assert.equal(ctx.repository.countOrders(), 0);
  });

  it("20. fluxo cupom_invalido: recusa no resolver e na API sem gravar no banco", async () => {
    const cases = [
      { couponCode: "INEXISTENTE", expectedStatus: 404, expectedCode: "COUPON_NOT_FOUND" },
      { couponCode: "EXPIRADO10", expectedStatus: 422, expectedCode: "COUPON_EXPIRED" },
    ];

    for (const c of cases) {
      assert.throws(
        () =>
          resolveScenario(
            {
              name: "int-cupom-invalido",
              variant: "cupom_invalido",
              customerId: "cust-padrao",
              items: [{ productId: "prod-tenis", quantity: 1 }],
              couponCode: c.couponCode,
              seed: "int-seed-5",
              referenceDate: "2026-12-30",
            },
            catalog,
          ),
        (err: unknown) => {
          assert.ok(err instanceof ResolverError);
          assert.equal(err.code, c.expectedCode);
          return true;
        },
      );

      const res = await fetch(`${ctx.baseUrl}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          customerId: "cust-padrao",
          items: [{ productId: "prod-tenis", quantity: 1 }],
          couponCode: c.couponCode,
          referenceDate: "2026-12-30",
        }),
      });

      assert.equal(res.status, c.expectedStatus);
      assert.equal(((await res.json()) as ApiErrorResponse).error.code, c.expectedCode);
    }

    assert.equal(ctx.repository.countOrders(), 0);
  });
});
