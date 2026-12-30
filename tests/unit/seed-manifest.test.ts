import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { resolveScenario, ResolverError } from "../../src/resolver/index.js";
import type { Catalog, ScenarioDeclaration } from "../../src/resolver/types.js";

const catalog: Catalog = JSON.parse(
  readFileSync(new URL("../../../config/catalog.json", import.meta.url), "utf8"),
);

function randomScenario(seed: number | string): ScenarioDeclaration {
  return {
    name: "cenario-seed-manifesto",
    variant: "sem_cupom",
    customerId: "cust-padrao",
    items: [
      {
        productId: "prod-camiseta",
        randomize: { quantity: true, unitPriceCents: true },
      },
    ],
    paymentMethod: "pix",
    seed,
    referenceDate: "2026-12-30",
  };
}

describe("Seed, manifesto e efeito de campo (testes 14–20)", () => {
  it("14. mesma entrada e mesma seed geram manifesto idêntico", () => {
    const first = resolveScenario(randomScenario("seed-fixa-1"), catalog);
    const second = resolveScenario(randomScenario("seed-fixa-1"), catalog);

    assert.deepEqual(first, second);
  });

  it("15. seed diferente pode mudar valores randomizados dentro da faixa configurada", () => {
    const signatures = new Set<string>();
    for (let i = 1; i <= 25; i++) {
      const manifest = resolveScenario(randomScenario(`seed-${i}`), catalog);
      const item = manifest.resolvedItems[0];
      assert.ok(item);
      signatures.add(`${item.quantity}:${item.unitPriceCents}`);
    }

    assert.ok(
      signatures.size > 1,
      `esperava variação entre seeds diferentes, mas obteve apenas ${signatures.size} combinação`,
    );
  });

  it("16. valor randomizado nunca sai da faixa configurada", () => {
    const qtyRange = catalog.ranges.quantity;
    const priceRange = catalog.ranges.unitPriceCents;

    for (let i = 0; i < 200; i++) {
      const manifest = resolveScenario(randomScenario(i), catalog);
      const item = manifest.resolvedItems[0];
      assert.ok(item);
      assert.ok(
        item.quantity >= qtyRange.min && item.quantity <= qtyRange.max,
        `quantity fora da faixa: ${item.quantity}`,
      );
      assert.ok(
        item.unitPriceCents >= priceRange.min && item.unitPriceCents <= priceRange.max,
        `unitPriceCents fora da faixa: ${item.unitPriceCents}`,
      );
    }
  });

  it("17. manifesto registra nome do cenário, variante, escolhas, subtotal, desconto, total e seed", () => {
    const manifest = resolveScenario(
      {
        ...randomScenario(777),
        variant: "cupom_valido",
        couponCode: "DESC10",
        items: [{ productId: "prod-tenis", quantity: 1 }],
      },
      catalog,
    );

    assert.equal(manifest.scenarioName, "cenario-seed-manifesto");
    assert.equal(manifest.variant, "cupom_valido");
    assert.equal(manifest.seed, 777);
    assert.equal(manifest.referenceDate, "2026-12-30");
    assert.equal(manifest.choices.customerId, "cust-padrao");
    assert.equal(manifest.choices.paymentMethod, "pix");
    assert.equal(manifest.choices.couponCode, "DESC10");
    assert.equal(typeof manifest.subtotalCents, "number");
    assert.equal(typeof manifest.discountCents, "number");
    assert.equal(typeof manifest.totalCents, "number");
    assert.equal(manifest.totalCents, manifest.subtotalCents - manifest.discountCents);
  });

  it("18. trocar cliente declarado muda o manifesto", () => {
    const first = resolveScenario(
      { ...randomScenario(123), customerId: "cust-padrao" },
      catalog,
    );
    const second = resolveScenario(
      { ...randomScenario(123), customerId: "cust-vip" },
      catalog,
    );

    assert.notDeepEqual(first, second);
    assert.equal(first.choices.customerId, "cust-padrao");
    assert.equal(second.choices.customerId, "cust-vip");
    assert.notEqual(first.choices.customerName, second.choices.customerName);
  });

  it("19. trocar cupom declarado muda desconto e total quando a regra permite", () => {
    const base: ScenarioDeclaration = {
      name: "troca-cupom",
      variant: "cupom_valido",
      customerId: "cust-padrao",
      items: [{ productId: "prod-tenis", quantity: 1 }],
      seed: 10,
      referenceDate: "2026-12-30",
    };

    const desc10 = resolveScenario({ ...base, couponCode: "DESC10" }, catalog);
    const desc20Teto = resolveScenario(
      { ...base, variant: "cupom_com_teto", couponCode: "DESC20TETO" },
      catalog,
    );

    assert.equal(desc10.discountCents, 2000);
    assert.equal(desc10.totalCents, 18000);
    assert.equal(desc20Teto.discountCents, 3000);
    assert.equal(desc20Teto.totalCents, 17000);
  });

  it("20. campo declarado sem efeito na saída falha ou é nomeado placeholder explícito", () => {
    // Campo desconhecido deve falhar explicitamente
    const withUnknownField = {
      ...randomScenario(1),
      campoSemEfeito: "valor-ignorado",
    } as ScenarioDeclaration;

    assert.throws(
      () => resolveScenario(withUnknownField, catalog),
      (err: unknown) => {
        assert.ok(err instanceof ResolverError);
        assert.equal(err.code, "UNKNOWN_FIELD");
        assert.match(err.message, /campoSemEfeito/);
        return true;
      },
    );

    // Campo placeholder autorizado aparece explicitamente nomeado no manifesto
    const withPlaceholder = resolveScenario(
      {
        ...randomScenario(1),
        placeholders: { observacaoPlaceholder: "texto-sintetico" },
      },
      catalog,
    );

    assert.deepEqual(withPlaceholder.placeholders, [
      {
        name: "observacaoPlaceholder",
        value: "texto-sintetico",
        status: "placeholder",
        effect: "none",
      },
    ]);
  });
});
