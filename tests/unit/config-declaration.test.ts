import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolveScenario, ResolverError } from "../../src/resolver/index.js";
import type { Catalog, ScenarioDeclaration } from "../../src/resolver/types.js";

const catalog: Catalog = JSON.parse(
  readFileSync(new URL("../../../config/catalog.json", import.meta.url), "utf8"),
);

function baseScenario(overrides: Partial<ScenarioDeclaration> = {}): ScenarioDeclaration {
  return {
    name: "cenario-base",
    variant: "cupom_valido",
    customerId: "cust-padrao",
    items: [{ productId: "prod-camiseta", quantity: 2 }],
    couponCode: "DESC10",
    paymentMethod: "cartao",
    seed: 42,
    referenceDate: "2026-12-30",
    ...overrides,
  };
}

describe("Configuração e declaração (testes 1–7)", () => {
  it("1. aceita cenário com cliente, itens, cupom e pagamento existentes no catálogo", () => {
    const manifest = resolveScenario(baseScenario(), catalog);

    assert.equal(manifest.choices.customerId, "cust-padrao");
    assert.equal(manifest.choices.paymentMethod, "cartao");
    assert.equal(manifest.choices.paymentMethodSource, "declared");
    assert.equal(manifest.choices.couponCode, "DESC10");
    assert.equal(manifest.resolvedItems.length, 1);
    assert.equal(manifest.resolvedItems[0]?.productId, "prod-camiseta");
    assert.equal(manifest.subtotalCents, 10000);
    assert.equal(manifest.discountCents, 1000);
    assert.equal(manifest.totalCents, 9000);
  });

  it("2. recusa cliente inexistente com erro claro", () => {
    assert.throws(
      () => resolveScenario(baseScenario({ customerId: "cust-nao-existe" }), catalog),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "CUSTOMER_NOT_FOUND");
        assert.match(err.message, /cust-nao-existe/);
        return true;
      },
    );
  });

  it("3. recusa produto inexistente com erro claro", () => {
    assert.throws(
      () =>
        resolveScenario(
          baseScenario({ items: [{ productId: "prod-inexistente", quantity: 1 }] }),
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "PRODUCT_NOT_FOUND");
        assert.match(err.message, /prod-inexistente/);
        return true;
      },
    );
  });

  it("4. recusa forma de pagamento inexistente com erro claro", () => {
    assert.throws(
      () => resolveScenario(baseScenario({ paymentMethod: "dinheiro" }), catalog),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "PAYMENT_METHOD_NOT_FOUND");
        assert.match(err.message, /dinheiro/);
        return true;
      },
    );
  });

  it("5. usa padrão configurado quando o cenário omite pagamento", () => {
    const scenario = baseScenario();
    delete scenario.paymentMethod;

    const manifest = resolveScenario(scenario, catalog);

    assert.equal(manifest.choices.paymentMethod, catalog.defaults.paymentMethod);
    assert.equal(manifest.choices.paymentMethodSource, "default");
  });

  it("6. sobrescrita pontual permitida muda a saída resolvida", () => {
    const withoutOverride = resolveScenario(
      baseScenario({
        items: [{ productId: "prod-camiseta", quantity: 1 }],
      }),
      catalog,
    );

    const withOverride = resolveScenario(
      baseScenario({
        items: [
          {
            productId: "prod-camiseta",
            quantity: 1,
            overrides: { quantity: 3, unitPriceCents: 4000 },
          },
        ],
      }),
      catalog,
    );

    assert.equal(withoutOverride.subtotalCents, 5000);
    assert.equal(withOverride.resolvedItems[0]?.quantity, 3);
    assert.equal(withOverride.resolvedItems[0]?.unitPriceCents, 4000);
    assert.deepEqual(withOverride.resolvedItems[0]?.appliedOverrides, [
      "quantity",
      "unitPriceCents",
    ]);
    assert.equal(withOverride.subtotalCents, 12000);
    assert.equal(withOverride.discountCents, 1200);
    assert.equal(withOverride.totalCents, 10800);
  });

  it("7. sobrescrita fora da lista permitida é recusada (e valor fora da faixa também)", () => {
    assert.throws(
      () =>
        resolveScenario(
          baseScenario({
            items: [
              {
                productId: "prod-camiseta",
                quantity: 1,
                overrides: { discountPercent: 99 },
              },
            ],
          }),
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "OVERRIDE_NOT_ALLOWED");
        assert.match(err.message, /discountPercent/);
        return true;
      },
    );

    assert.throws(
      () =>
        resolveScenario(
          baseScenario({
            items: [
              {
                productId: "prod-camiseta",
                quantity: 1,
                overrides: { quantity: 99 },
              },
            ],
          }),
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "OVERRIDE_OUT_OF_RANGE");
        assert.match(err.message, /quantity/);
        return true;
      },
    );
  });
});
