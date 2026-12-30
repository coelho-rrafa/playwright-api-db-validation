import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  resolveScenario,
  ResolverError,
  validateReferenceDate,
} from "../../src/resolver/index.js";
import type { Catalog, ScenarioDeclaration } from "../../src/resolver/types.js";

const catalog: Catalog = JSON.parse(
  readFileSync(new URL("../../../config/catalog.json", import.meta.url), "utf8"),
);

function scenario(overrides: Partial<ScenarioDeclaration>): ScenarioDeclaration {
  return {
    name: "cenario-variante",
    variant: "sem_cupom",
    customerId: "cust-padrao",
    items: [{ productId: "prod-camiseta", quantity: 2 }],
    seed: 100,
    referenceDate: "2026-12-30",
    ...overrides,
  };
}

describe("Variantes e desconto (testes 8–13)", () => {
  it("8. sem_cupom resolve desconto zero e total igual ao subtotal", () => {
    const manifest = resolveScenario(scenario({ variant: "sem_cupom" }), catalog);

    assert.equal(manifest.variant, "sem_cupom");
    assert.equal(manifest.subtotalCents, 10000);
    assert.equal(manifest.discountCents, 0);
    assert.equal(manifest.discountMeta, null);
    assert.equal(manifest.totalCents, manifest.subtotalCents);
  });

  it("9. cupom_valido aplica desconto percentual esperado com Math.round", () => {
    // 3333 * 10% = 333.3 -> Math.round = 333 (subtotal = 2 * 3333 = 6666 -> 666.6 -> 667)
    const manifest = resolveScenario(
      scenario({
        variant: "cupom_valido",
        couponCode: "DESC10",
        items: [
          {
            productId: "prod-camiseta",
            quantity: 2,
            overrides: { unitPriceCents: 3333 },
          },
        ],
      }),
      catalog,
    );

    assert.equal(manifest.subtotalCents, 6666);
    assert.equal(manifest.discountCents, 667);
    assert.equal(manifest.totalCents, 5999);
    assert.equal(manifest.roundingPolicy.formula, "Math.round");
    assert.equal(manifest.roundingPolicy.status, "placeholder");
    assert.equal(manifest.discountMeta?.capApplied, false);
  });

  it("10. cupom_com_teto limita o desconto ao teto configurado", () => {
    // prod-tenis = 20000 cents; 20% bruto = 4000; teto DESC20TETO = 3000
    const manifest = resolveScenario(
      scenario({
        variant: "cupom_com_teto",
        couponCode: "DESC20TETO",
        items: [{ productId: "prod-tenis", quantity: 1 }],
      }),
      catalog,
    );

    assert.equal(manifest.subtotalCents, 20000);
    assert.equal(manifest.discountMeta?.rawDiscountCents, 4000);
    assert.equal(manifest.discountMeta?.capCents, 3000);
    assert.equal(manifest.discountMeta?.capApplied, true);
    assert.equal(manifest.discountCents, 3000);
    assert.equal(manifest.totalCents, 17000);
  });

  it("11. abaixo_do_minimo recusa cupom quando subtotal não atinge o mínimo", () => {
    // prod-meia = 2500 cents < minSubtotalCents DESC10 (5000)
    assert.throws(
      () =>
        resolveScenario(
          scenario({
            variant: "abaixo_do_minimo",
            couponCode: "DESC10",
            items: [{ productId: "prod-meia", quantity: 1 }],
          }),
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "COUPON_MIN_SUBTOTAL_NOT_MET");
        assert.match(err.message, /mínimo/i);
        return true;
      },
    );
  });

  it("12. cupom_invalido recusa cupom inexistente ou expirado usando data de referência fixa", () => {
    assert.throws(
      () =>
        resolveScenario(
          scenario({
            variant: "cupom_invalido",
            couponCode: "NAOEXISTE",
          }),
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "COUPON_NOT_FOUND");
        assert.match(err.message, /NAOEXISTE/);
        return true;
      },
    );

    // EXPIRADO10 vence em 2026-01-01; com referenceDate 2026-12-30 está expirado
    assert.throws(
      () =>
        resolveScenario(
          scenario({
            variant: "cupom_invalido",
            couponCode: "EXPIRADO10",
            referenceDate: "2026-12-30",
          }),
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "COUPON_EXPIRED");
        assert.match(err.message, /EXPIRADO10/);
        return true;
      },
    );

    // Mesma entrada com referenceDate anterior à expiração NÃO considera expirado
    assert.doesNotThrow(() =>
      resolveScenario(
        scenario({
          variant: "cupom_valido",
          couponCode: "EXPIRADO10",
          referenceDate: "2025-12-31",
        }),
        catalog,
      ),
    );
  });

  it("13. variante desconhecida é recusada, sem cair em comportamento padrão escondido", () => {
    assert.throws(
      () =>
        resolveScenario(
          scenario({
            variant: "cupom_misterioso",
          }),
          catalog,
        ),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "UNKNOWN_VARIANT");
        assert.match(err.message, /cupom_misterioso/);
        return true;
      },
    );
  });

  it("M1. recusa datas impossíveis de calendário e aceita ano bissexto válido", () => {
    for (const invalidDate of ["2026-02-31", "2026-02-29", "2026-04-31"]) {
      assert.throws(
        () => validateReferenceDate(invalidDate),
        (err: unknown) => {
          assert.ok(err instanceof ResolverError);
          assert.equal(err.code, "INVALID_REFERENCE_DATE");
          assert.match(err.message, new RegExp(invalidDate));
          return true;
        },
      );
    }

    assert.doesNotThrow(() => validateReferenceDate("2024-02-29"));
  });

  it("M6. limites exatos: subtotal == minSubtotalCents, expiresAt == referenceDate e rawDiscount == capCents", () => {
    // subtotal (5000) == minSubtotalCents DESC10 (5000)
    const minBoundary = resolveScenario(
      scenario({
        variant: "cupom_valido",
        couponCode: "DESC10",
        items: [{ productId: "prod-camiseta", quantity: 1 }],
      }),
      catalog,
    );
    assert.equal(minBoundary.subtotalCents, 5000);
    assert.equal(minBoundary.discountCents, 500);
    assert.equal(minBoundary.totalCents, 4500);
    assert.equal(minBoundary.discountMeta?.capApplied, false);

    // expiresAt (2026-01-01) == referenceDate (2026-01-01) ainda é válido
    const expiryBoundary = resolveScenario(
      scenario({
        variant: "cupom_valido",
        couponCode: "EXPIRADO10",
        referenceDate: "2026-01-01",
        items: [{ productId: "prod-camiseta", quantity: 1 }],
      }),
      catalog,
    );
    assert.equal(expiryBoundary.referenceDate, "2026-01-01");
    assert.equal(expiryBoundary.discountCents, 500);

    // rawDiscount (3000) == capCents DESC20TETO (3000) -> capApplied deve ser false
    const capBoundary = resolveScenario(
      scenario({
        variant: "cupom_valido",
        couponCode: "DESC20TETO",
        items: [{ productId: "prod-camiseta", quantity: 1, overrides: { unitPriceCents: 15000 } }],
      }),
      catalog,
    );
    assert.equal(capBoundary.subtotalCents, 15000);
    assert.equal(capBoundary.discountMeta?.rawDiscountCents, 3000);
    assert.equal(capBoundary.discountMeta?.capCents, 3000);
    assert.equal(capBoundary.discountMeta?.capApplied, false);
    assert.equal(capBoundary.discountCents, 3000);
    assert.equal(capBoundary.totalCents, 12000);
  });
});
