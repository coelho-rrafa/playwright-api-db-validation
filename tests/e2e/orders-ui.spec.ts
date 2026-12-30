import type { Page, Response } from "@playwright/test";
import { expect, test } from "./fixtures.js";
import {
  assertErrorContract,
  assertOrderContract,
  countDirectSqlite,
  queryOrderDirectSqlite,
} from "../playwright/helpers.js";
import { scenarios } from "../playwright/scenarios.js";
import { resolveScenario, ResolverError } from "../../src/resolver/index.js";

interface UiOrderItemInput {
  productId: string;
  quantity: number;
  unitPriceCents?: number;
}

interface UiOrderInput {
  customerId: string;
  paymentMethod?: string;
  couponCode?: string | null;
  referenceDate?: string;
  items: UiOrderItemInput[];
}

async function openOrderForm(page: Page, baseUrl: string): Promise<void> {
  await page.goto(baseUrl);
  await expect(page.locator('form[data-ready="true"]')).toBeVisible();
}

async function fillOrderForm(page: Page, input: UiOrderInput): Promise<void> {
  await page.getByTestId("customer-select").selectOption(input.customerId);

  if (input.paymentMethod !== undefined) {
    await page.getByTestId("payment-select").selectOption(input.paymentMethod);
  }

  await page.getByTestId("coupon-input").fill(input.couponCode ?? "");

  if (input.referenceDate !== undefined) {
    await page.getByTestId("reference-date-input").fill(input.referenceDate);
  }

  const rows = page.getByTestId("item-row");
  while ((await rows.count()) < input.items.length) {
    await page.getByTestId("add-item").click();
  }

  for (let i = 0; i < input.items.length; i++) {
    const item = input.items[i]!;
    const row = rows.nth(i);
    await row.getByTestId("item-product").selectOption(item.productId);
    await row.getByTestId("item-quantity").fill(String(item.quantity));
    await row
      .getByTestId("item-unit-price")
      .fill(item.unitPriceCents === undefined ? "" : String(item.unitPriceCents));
  }
}

async function submitAndCapturePostOrders(page: Page): Promise<Response> {
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) => new URL(res.url()).pathname === "/orders" && res.request().method() === "POST",
    ),
    page.getByTestId("submit-order").click(),
  ]);
  return response;
}

test.describe("Fatia 4 — Playwright E2E (UI + API + SQLite)", () => {
  test("1. sem_cupom pela tela: valida UI, POST/GET API e SELECT direto", async ({
    catalog,
    app,
    api,
    page,
    attachManifest,
  }) => {
    const manifest = resolveScenario(scenarios.semCupom, catalog);
    await attachManifest(manifest);

    await openOrderForm(page, app.baseUrl);
    await fillOrderForm(page, {
      customerId: scenarios.semCupom.customerId,
      couponCode: "",
      referenceDate: scenarios.semCupom.referenceDate,
      items: [{ productId: "prod-camiseta", quantity: 2 }],
    });

    const postRes = await submitAndCapturePostOrders(page);
    expect(postRes.status()).toBe(201);
    const order = assertOrderContract(await postRes.json());

    // Camada UI
    await expect(page.getByTestId("order-error")).toBeHidden();
    await expect(page.getByTestId("order-result")).toBeVisible();
    await expect(page.getByTestId("result-id")).toHaveText(order.id);
    await expect(page.getByTestId("result-status")).toHaveText("CREATED");
    await expect(page.getByTestId("result-payment")).toHaveText(catalog.defaults.paymentMethod);
    await expect(page.getByTestId("result-coupon")).toHaveText("Sem cupom");
    await expect(page.getByTestId("result-subtotal")).toContainText("10000");
    await expect(page.getByTestId("result-subtotal")).toContainText("R$ 100,00");
    await expect(page.getByTestId("result-discount")).toContainText("0");
    await expect(page.getByTestId("result-discount")).toContainText("R$ 0,00");
    await expect(page.getByTestId("result-total")).toContainText("10000");
    await expect(page.getByTestId("result-total")).toContainText("R$ 100,00");

    // Camada API (double check GET)
    expect(order.couponCode).toBeNull();
    expect(order.discountCents).toBe(0);
    expect(order.discountMeta).toBeNull();
    const getRes = await api.get(`/orders/${order.id}`);
    expect(getRes.status()).toBe(200);
    expect(assertOrderContract(await getRes.json())).toEqual(order);

    // Camada SQLite (SELECT direto)
    const dbState = queryOrderDirectSqlite(app.db, order.id);
    expect(dbState).not.toBeNull();
    expect(dbState?.order.coupon_code).toBeNull();
    expect(dbState?.order.discount_cents).toBe(0);
    expect(dbState?.order.subtotal_cents).toBe(manifest.subtotalCents);
    expect(dbState?.order.total_cents).toBe(manifest.totalCents);
    expect(dbState?.order.status).toBe("CREATED");
    expect(dbState?.order.payment_method).toBe(catalog.defaults.paymentMethod);
    expect(dbState?.items).toHaveLength(1);
    expect(dbState?.items[0]?.product_id).toBe("prod-camiseta");
    // Prova vermelha controlada temporária (não mergear)
    expect(order.status, "Falha controlada temporária para prova vermelha do relatório no CI").toBe("PROVA_VERMELHA_CONTROLADA");
  });

  test("2. cupom_valido pela tela: DESC10, Math.round, teto não aplicado", async ({
    catalog,
    app,
    api,
    page,
    attachManifest,
  }) => {
    const manifest = resolveScenario(scenarios.cupomValido, catalog);
    await attachManifest(manifest);

    await openOrderForm(page, app.baseUrl);
    await fillOrderForm(page, {
      customerId: scenarios.cupomValido.customerId,
      paymentMethod: scenarios.cupomValido.paymentMethod,
      couponCode: scenarios.cupomValido.couponCode,
      referenceDate: scenarios.cupomValido.referenceDate,
      items: [{ productId: "prod-camiseta", quantity: 2, unitPriceCents: 3333 }],
    });

    const postRes = await submitAndCapturePostOrders(page);
    expect(postRes.status()).toBe(201);
    const order = assertOrderContract(await postRes.json());

    // Camada UI
    await expect(page.getByTestId("order-error")).toBeHidden();
    await expect(page.getByTestId("order-result")).toBeVisible();
    await expect(page.getByTestId("result-coupon")).toHaveText("DESC10");
    await expect(page.getByTestId("result-subtotal")).toContainText("6666");
    await expect(page.getByTestId("result-subtotal")).toContainText("R$ 66,66");
    await expect(page.getByTestId("result-discount")).toContainText("667");
    await expect(page.getByTestId("result-discount")).toContainText("R$ 6,67");
    await expect(page.getByTestId("result-total")).toContainText("5999");
    await expect(page.getByTestId("result-total")).toContainText("R$ 59,99");
    await expect(page.getByTestId("result-rounding")).toContainText("Math.round");
    await expect(page.getByTestId("result-cap-applied")).toHaveText("Não");

    // Camada API
    expect(order.subtotalCents).toBe(6666);
    expect(order.discountCents).toBe(667);
    expect(order.totalCents).toBe(5999);
    expect(order.discountMeta?.capApplied).toBe(false);
    const getRes = await api.get(`/orders/${order.id}`);
    expect(getRes.status()).toBe(200);
    expect(assertOrderContract(await getRes.json())).toEqual(order);

    // Camada SQLite
    const dbState = queryOrderDirectSqlite(app.db, order.id);
    expect(dbState).not.toBeNull();
    expect(dbState?.order.coupon_code).toBe("DESC10");
    expect(dbState?.order.subtotal_cents).toBe(manifest.subtotalCents);
    expect(dbState?.order.discount_cents).toBe(manifest.discountCents);
    expect(dbState?.order.total_cents).toBe(manifest.totalCents);
    expect(dbState?.order.discount_cap_applied).toBe(0);
    expect(dbState?.items[0]?.unit_price_cents).toBe(3333);
    expect(dbState?.items[0]?.quantity).toBe(2);
  });

  test("3. cupom_com_teto pela tela: múltiplos itens e teto aplicado", async ({
    catalog,
    app,
    api,
    page,
    attachManifest,
  }) => {
    const manifest = resolveScenario(scenarios.cupomComTeto, catalog);
    await attachManifest(manifest);

    await openOrderForm(page, app.baseUrl);
    await fillOrderForm(page, {
      customerId: scenarios.cupomComTeto.customerId,
      paymentMethod: scenarios.cupomComTeto.paymentMethod,
      couponCode: scenarios.cupomComTeto.couponCode,
      referenceDate: scenarios.cupomComTeto.referenceDate,
      items: [
        { productId: "prod-tenis", quantity: 1 },
        { productId: "prod-meia", quantity: 2 },
      ],
    });

    const postRes = await submitAndCapturePostOrders(page);
    expect(postRes.status()).toBe(201);
    const order = assertOrderContract(await postRes.json());

    // Camada UI
    await expect(page.getByTestId("order-error")).toBeHidden();
    await expect(page.getByTestId("order-result")).toBeVisible();
    await expect(page.getByTestId("result-coupon")).toHaveText("DESC20TETO");
    await expect(page.getByTestId("result-subtotal")).toContainText("25000");
    await expect(page.getByTestId("result-discount")).toContainText("3000");
    await expect(page.getByTestId("result-total")).toContainText("22000");
    await expect(page.getByTestId("result-cap-applied")).toHaveText("Sim");
    const resultItems = page.getByTestId("result-items").locator("li");
    await expect(resultItems).toHaveCount(2);
    await expect(resultItems.nth(0)).toContainText("prod-tenis");
    await expect(resultItems.nth(1)).toContainText("prod-meia");

    // Camada API
    expect(order.discountMeta?.capApplied).toBe(true);
    expect(order.discountCents).toBe(3000);
    expect(order.totalCents).toBe(22000);
    const getRes = await api.get(`/orders/${order.id}`);
    expect(getRes.status()).toBe(200);
    expect(assertOrderContract(await getRes.json())).toEqual(order);

    // Camada SQLite
    const dbState = queryOrderDirectSqlite(app.db, order.id);
    expect(dbState).not.toBeNull();
    expect(dbState?.order.discount_cap_applied).toBe(1);
    expect(dbState?.order.discount_cents).toBe(manifest.discountMeta?.capCents);
    expect(dbState?.order.total_cents).toBe(manifest.totalCents);
    expect(dbState?.items.map((item) => item.product_id)).toEqual(["prod-tenis", "prod-meia"]);
  });

  test("4. abaixo_do_minimo pela tela: exibe erro 422 e mantém SQLite vazio", async ({
    catalog,
    app,
    page,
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

    await openOrderForm(page, app.baseUrl);
    await fillOrderForm(page, {
      customerId: scenarios.abaixoDoMinimo.customerId,
      paymentMethod: scenarios.abaixoDoMinimo.paymentMethod,
      couponCode: scenarios.abaixoDoMinimo.couponCode,
      referenceDate: scenarios.abaixoDoMinimo.referenceDate,
      items: [{ productId: "prod-meia", quantity: 1 }],
    });

    const postRes = await submitAndCapturePostOrders(page);
    expect(postRes.status()).toBe(422);
    assertErrorContract(await postRes.json(), "COUPON_MIN_SUBTOTAL_NOT_MET");

    await expect(page.getByTestId("order-result")).toBeHidden();
    await expect(page.getByTestId("order-error")).toBeVisible();
    await expect(page.getByTestId("error-code")).toHaveText("COUPON_MIN_SUBTOTAL_NOT_MET");
    await expect(page.getByTestId("error-message")).not.toBeEmpty();

    expect(countDirectSqlite(app.db)).toEqual({ orders: 0, orderItems: 0 });
  });

  test("5. cupom_invalido pela tela: inexistente (404) e expirado (422) sem gravar", async ({
    catalog,
    app,
    page,
    evidence,
    captureUiScreenshot,
  }) => {
    const cases = [
      {
        scenario: scenarios.cupomInexistente,
        expectedStatus: 404,
        expectedCode: "COUPON_NOT_FOUND",
        screenshotLabel: "01-cupom-inexistente",
      },
      {
        scenario: scenarios.cupomExpirado,
        expectedStatus: 422,
        expectedCode: "COUPON_EXPIRED",
        screenshotLabel: "02-cupom-expirado",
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

      await openOrderForm(page, app.baseUrl);
      await fillOrderForm(page, {
        customerId: c.scenario.customerId,
        paymentMethod: c.scenario.paymentMethod,
        couponCode: c.scenario.couponCode,
        referenceDate: c.scenario.referenceDate,
        items: [{ productId: "prod-tenis", quantity: 1 }],
      });

      const postRes = await submitAndCapturePostOrders(page);
      expect(postRes.status()).toBe(c.expectedStatus);
      assertErrorContract(await postRes.json(), c.expectedCode);

      await expect(page.getByTestId("order-result")).toBeHidden();
      await expect(page.getByTestId("order-error")).toBeVisible();
      await expect(page.getByTestId("error-code")).toHaveText(c.expectedCode);
      await expect(page.getByTestId("error-message")).not.toBeEmpty();

      await captureUiScreenshot(c.screenshotLabel);
    }

    expect(countDirectSqlite(app.db)).toEqual({ orders: 0, orderItems: 0 });
  });

  test("6. limpar formulário e isolamento visual sem gravar no SQLite", async ({
    catalog,
    app,
    page,
    evidence,
  }) => {
    evidence.setNotApplicableReason(
      "Teste de reset e isolamento visual da UI sem ScenarioDeclaration.",
    );
    await openOrderForm(page, app.baseUrl);
    await fillOrderForm(page, {
      customerId: "cust-vip",
      paymentMethod: "cartao",
      couponCode: "DESC10",
      referenceDate: "2026-12-30",
      items: [
        { productId: "prod-meia", quantity: 1, unitPriceCents: 2500 },
        { productId: "prod-camiseta", quantity: 1 },
      ],
    });

    // Gera erro primeiro (2500 + 5000 >= 5000; usar abaixo do mínimo em 1 item)
    await page.getByTestId("item-row").nth(1).getByTestId("remove-item").click();
    const postRes = await submitAndCapturePostOrders(page);
    expect(postRes.status()).toBe(422);
    await expect(page.getByTestId("order-error")).toBeVisible();

    // Adiciona 2º item e clica em Limpar
    await page.getByTestId("add-item").click();
    await expect(page.getByTestId("item-row")).toHaveCount(2);
    await page.getByTestId("reset-form").click();

    await expect(page.getByTestId("item-row")).toHaveCount(1);
    await expect(page.getByTestId("coupon-input")).toHaveValue("");
    await expect(page.getByTestId("payment-select")).toHaveValue(catalog.defaults.paymentMethod);
    await expect(page.getByTestId("reference-date-input")).toHaveValue(
      catalog.defaults.referenceDate,
    );
    await expect(page.getByTestId("item-row").first().getByTestId("item-quantity")).toHaveValue(
      "1",
    );
    await expect(page.getByTestId("item-row").first().getByTestId("item-unit-price")).toHaveValue(
      "",
    );
    await expect(page.getByTestId("order-error")).toBeHidden();
    await expect(page.getByTestId("order-result")).toBeHidden();
    expect(countDirectSqlite(app.db)).toEqual({ orders: 0, orderItems: 0 });
  });
});
