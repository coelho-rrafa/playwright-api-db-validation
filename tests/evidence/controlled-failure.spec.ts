import { expect, test } from "../e2e/fixtures.js";
import { scenarios } from "../playwright/scenarios.js";
import { resolveScenario } from "../../src/resolver/index.js";

test("M4: falha controlada em E2E gera pacote de evidência completo com status failed", async ({
  catalog,
  app,
  page,
  attachManifest,
}) => {
  const manifest = resolveScenario(scenarios.semCupom, catalog);
  await attachManifest(manifest);

  await page.goto(app.baseUrl);
  await expect(page.locator('form[data-ready="true"]')).toBeVisible();

  await page.getByTestId("customer-select").selectOption(scenarios.semCupom.customerId);
  await page.getByTestId("coupon-input").fill("");
  await page.getByTestId("reference-date-input").fill(scenarios.semCupom.referenceDate ?? "2026-12-30");

  const firstRow = page.getByTestId("item-row").first();
  await firstRow.getByTestId("item-product").selectOption("prod-camiseta");
  await firstRow.getByTestId("item-quantity").fill("2");

  const [postRes] = await Promise.all([
    page.waitForResponse(
      (res) => new URL(res.url()).pathname === "/orders" && res.request().method() === "POST",
    ),
    page.getByTestId("submit-order").click(),
  ]);

  expect(postRes.status()).toBe(201);
  await expect(page.getByTestId("order-result")).toBeVisible();

  // Falha proposital e determinística para comprovar geração do pacote em status failed
  expect(postRes.status()).toBe(999);
});
