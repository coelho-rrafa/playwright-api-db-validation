import { expect, test } from "./fixtures.js";
import { resolveScenario, ResolverError } from "../../src/resolver/index.js";
import {
  assertErrorContract,
  assertOrderContract,
  countDirectSqlite,
  manifestToCreateOrderRequest,
  queryOrderDirectSqlite,
} from "./helpers.js";
import { scenarios } from "./scenarios.js";

test.describe("Fatia 3 — Playwright validando API e SQLite a partir do cenário declarado", () => {
  test("1. sem_cupom: valida 201, tipos estritos (null real), GET e SELECT direto", async ({
    catalog,
    app,
    api,
    attachManifest,
  }) => {
    const manifest = resolveScenario(scenarios.semCupom, catalog);
    await attachManifest(manifest);

    // Envia sem paymentMethod para provar padrão configurado
    const payload = manifestToCreateOrderRequest(manifest);
    delete payload.paymentMethod;

    const createRes = await api.post("/orders", { data: payload });
    expect(createRes.status()).toBe(201);

    const created = (await createRes.json()) as unknown;
    const order = assertOrderContract(created);

    expect(order.status).toBe("CREATED");
    expect(order.customerId).toBe(manifest.choices.customerId);
    expect(order.paymentMethod).toBe(catalog.defaults.paymentMethod);
    expect(order.couponCode).toBeNull();
    expect(order.discountCents).toBe(0);
    expect(order.discountMeta).toBeNull();
    expect(order.subtotalCents).toBe(manifest.subtotalCents);
    expect(order.totalCents).toBe(manifest.totalCents);

    const getRes = await api.get(`/orders/${order.id}`);
    expect(getRes.status()).toBe(200);
    expect(assertOrderContract(await getRes.json())).toEqual(order);

    // Double check direto no SQLite (sem depender só da API)
    const dbState = queryOrderDirectSqlite(app.db, order.id);
    expect(dbState).not.toBeNull();
    expect(dbState?.order.coupon_code).toBeNull();
    expect(dbState?.order.discount_percent).toBeNull();
    expect(dbState?.order.discount_cap_cents).toBeNull();
    expect(dbState?.order.discount_min_subtotal_cents).toBeNull();
    expect(dbState?.order.discount_raw_cents).toBeNull();
    expect(dbState?.order.discount_cap_applied).toBeNull();
    expect(dbState?.order.status).toBe("CREATED");
    expect(dbState?.order.payment_method).toBe(catalog.defaults.paymentMethod);
    expect(dbState?.order.subtotal_cents).toBe(manifest.subtotalCents);
    expect(dbState?.order.discount_cents).toBe(0);
    expect(dbState?.order.total_cents).toBe(manifest.totalCents);
    expect(dbState?.items).toHaveLength(1);
    expect(dbState?.items[0]?.line_total_cents).toBe(manifest.subtotalCents);
  });

  test("2. cupom_valido: valida DESC10, Math.round, capApplied false e SELECT direto", async ({
    catalog,
    app,
    api,
    attachManifest,
  }) => {
    const manifest = resolveScenario(scenarios.cupomValido, catalog);
    await attachManifest(manifest);

    const createRes = await api.post("/orders", {
      data: manifestToCreateOrderRequest(manifest),
    });
    expect(createRes.status()).toBe(201);

    const order = assertOrderContract(await createRes.json());
    expect(order.couponCode).toBe("DESC10");
    expect(order.subtotalCents).toBe(6666);
    expect(order.discountCents).toBe(667);
    expect(order.totalCents).toBe(5999);
    expect(order.roundingPolicy).toEqual({
      formula: "Math.round",
      status: "placeholder",
    });
    expect(order.discountMeta).toEqual(manifest.discountMeta);
    expect(order.discountMeta?.capApplied).toBe(false);

    const dbState = queryOrderDirectSqlite(app.db, order.id);
    expect(dbState).not.toBeNull();
    expect(dbState?.order.coupon_code).toBe("DESC10");
    expect(dbState?.order.subtotal_cents).toBe(manifest.subtotalCents);
    expect(dbState?.order.discount_cents).toBe(manifest.discountCents);
    expect(dbState?.order.total_cents).toBe(manifest.totalCents);
    expect(dbState?.order.discount_cap_applied).toBe(0);
    expect(dbState?.order.rounding_policy).toBe("Math.round");
    expect(dbState?.items[0]?.unit_price_cents).toBe(3333);
    expect(dbState?.items[0]?.quantity).toBe(2);
  });

  test("3. cupom_com_teto: valida DESC20TETO, múltiplos itens, teto e SELECT direto", async ({
    catalog,
    app,
    api,
    attachManifest,
  }) => {
    const manifest = resolveScenario(scenarios.cupomComTeto, catalog);
    await attachManifest(manifest);

    const createRes = await api.post("/orders", {
      data: manifestToCreateOrderRequest(manifest),
    });
    expect(createRes.status()).toBe(201);

    const order = assertOrderContract(await createRes.json());
    expect(order.discountMeta).not.toBeNull();
    expect(order.discountMeta!.rawDiscountCents).toBeGreaterThan(order.discountMeta!.capCents);
    expect(order.discountCents).toBe(order.discountMeta!.capCents);
    expect(order.discountMeta!.capApplied).toBe(true);
    expect(order.totalCents).toBe(manifest.totalCents);
    expect(order.items).toHaveLength(2);

    const dbState = queryOrderDirectSqlite(app.db, order.id);
    expect(dbState).not.toBeNull();
    expect(dbState?.order.discount_cap_applied).toBe(1);
    expect(dbState?.order.discount_cents).toBe(manifest.discountMeta?.capCents);
    expect(dbState?.order.total_cents).toBe(manifest.totalCents);
    expect(dbState?.items).toHaveLength(2);
    expect(dbState?.items.map((item) => item.product_id)).toEqual(["prod-tenis", "prod-meia"]);
  });

  test("4. abaixo_do_minimo: recusa no resolver e na API (422) com zero gravação no SQLite", async ({
    catalog,
    app,
    api,
    evidence,
  }) => {
    let resolverCode = "";
    try {
      resolveScenario(scenarios.abaixoDoMinimo, catalog);
    } catch (err) {
      expect(err).toBeInstanceOf(ResolverError);
      const resolverErr = err as ResolverError;
      resolverCode = resolverErr.code;
      evidence.recordResolverRejection(scenarios.abaixoDoMinimo, resolverErr);
    }
    expect(resolverCode).toBe("COUPON_MIN_SUBTOTAL_NOT_MET");

    const res = await api.post("/orders", {
      data: {
        customerId: scenarios.abaixoDoMinimo.customerId,
        items: [{ productId: "prod-meia", quantity: 1 }],
        couponCode: scenarios.abaixoDoMinimo.couponCode,
        paymentMethod: scenarios.abaixoDoMinimo.paymentMethod,
        referenceDate: scenarios.abaixoDoMinimo.referenceDate,
      },
    });
    expect(res.status()).toBe(422);
    assertErrorContract(await res.json(), "COUPON_MIN_SUBTOTAL_NOT_MET");

    expect(countDirectSqlite(app.db)).toEqual({ orders: 0, orderItems: 0 });
  });

  test("5. cupom_invalido: recusa inexistente (404) e expirado (422) com zero gravação no SQLite", async ({
    catalog,
    app,
    api,
    evidence,
  }) => {
    const cases = [
      {
        scenario: scenarios.cupomInexistente,
        expectedStatus: 404,
        expectedCode: "COUPON_NOT_FOUND",
      },
      {
        scenario: scenarios.cupomExpirado,
        expectedStatus: 422,
        expectedCode: "COUPON_EXPIRED",
      },
    ];

    for (const c of cases) {
      let resolverCode = "";
      try {
        resolveScenario(c.scenario, catalog);
      } catch (err) {
        expect(err).toBeInstanceOf(ResolverError);
        const resolverErr = err as ResolverError;
        resolverCode = resolverErr.code;
        evidence.recordResolverRejection(c.scenario, resolverErr);
      }
      expect(resolverCode).toBe(c.expectedCode);

      const res = await api.post("/orders", {
        data: {
          customerId: c.scenario.customerId,
          items: [{ productId: "prod-tenis", quantity: 1 }],
          couponCode: c.scenario.couponCode,
          paymentMethod: c.scenario.paymentMethod,
          referenceDate: c.scenario.referenceDate,
        },
      });
      expect(res.status()).toBe(c.expectedStatus);
      assertErrorContract(await res.json(), c.expectedCode);
    }

    expect(countDirectSqlite(app.db)).toEqual({ orders: 0, orderItems: 0 });
  });

  test("6. determinismo com seed fixa: manifesto, API e SQLite repetem valores idênticos", async ({
    catalog,
    app,
    api,
    attachManifest,
  }) => {
    const manifestA = resolveScenario(scenarios.determinismoSeed, catalog);
    const manifestB = resolveScenario(scenarios.determinismoSeed, catalog);
    expect(manifestA).toEqual(manifestB);
    await attachManifest(manifestA);

    const resA = await api.post("/orders", {
      data: manifestToCreateOrderRequest(manifestA),
    });
    const resB = await api.post("/orders", {
      data: manifestToCreateOrderRequest(manifestB),
    });
    expect(resA.status()).toBe(201);
    expect(resB.status()).toBe(201);

    const orderA = assertOrderContract(await resA.json());
    const orderB = assertOrderContract(await resB.json());
    const dbA = queryOrderDirectSqlite(app.db, orderA.id);
    const dbB = queryOrderDirectSqlite(app.db, orderB.id);

    expect(orderA.id).not.toBe(orderB.id);
    expect(orderA.subtotalCents).toBe(orderB.subtotalCents);
    expect(orderA.discountCents).toBe(orderB.discountCents);
    expect(orderA.totalCents).toBe(orderB.totalCents);
    expect(orderA.items).toEqual(orderB.items);

    expect(dbA?.order.subtotal_cents).toBe(manifestA.subtotalCents);
    expect(dbB?.order.subtotal_cents).toBe(manifestB.subtotalCents);
    expect(dbA?.items).toEqual(dbB?.items);
  });

  test("7. fronteira API sem cenário: recusa campos proibidos (400) e mantém SQLite vazio", async ({
    app,
    api,
    evidence,
  }) => {
    evidence.setNotApplicableReason(
      "Teste de fronteira HTTP sem ScenarioDeclaration (rejeicao de campos proibidos).",
    );
    const forbiddenExtras = [
      { variant: "cupom_valido" },
      { seed: 123 },
      { scenarioName: "cenario-teste" },
      { totalCents: 100 },
    ];

    for (const extra of forbiddenExtras) {
      const res = await api.post("/orders", {
        data: {
          customerId: "cust-padrao",
          items: [{ productId: "prod-camiseta", quantity: 1 }],
          ...extra,
        },
      });
      expect(res.status()).toBe(400);
      assertErrorContract(await res.json(), "UNKNOWN_FIELD");
    }

    expect(countDirectSqlite(app.db)).toEqual({ orders: 0, orderItems: 0 });
  });

  test("8. listagem GET /orders e consulta inexistente GET /orders/:id (404)", async ({
    catalog,
    app,
    api,
    attachManifest,
  }) => {
    const manifest = resolveScenario(scenarios.semCupom, catalog);
    await attachManifest(manifest);
    const createRes = await api.post("/orders", {
      data: manifestToCreateOrderRequest(manifest),
    });
    expect(createRes.status()).toBe(201);
    const created = assertOrderContract(await createRes.json());

    const listRes = await api.get("/orders");
    expect(listRes.status()).toBe(200);
    const listBody = (await listRes.json()) as { orders: unknown[] };
    expect(Array.isArray(listBody.orders)).toBe(true);
    expect(listBody.orders).toHaveLength(1);
    expect(assertOrderContract(listBody.orders[0])).toEqual(created);

    expect(countDirectSqlite(app.db).orders).toBe(1);

    const notFoundRes = await api.get("/orders/ord-inexistente");
    expect(notFoundRes.status()).toBe(404);
    assertErrorContract(await notFoundRes.json(), "ORDER_NOT_FOUND");
  });
});
