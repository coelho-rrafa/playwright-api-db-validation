import type { ScenarioDeclaration } from "../../src/resolver/index.js";

export const scenarios = {
  semCupom: {
    name: "pw-sem-cupom",
    variant: "sem_cupom",
    customerId: "cust-padrao",
    items: [
      {
        productId: "prod-camiseta",
        quantity: 2,
      },
    ],
    seed: "pw-seed-sem-cupom",
    referenceDate: "2026-12-30",
  } satisfies ScenarioDeclaration,

  cupomValido: {
    name: "pw-cupom-valido",
    variant: "cupom_valido",
    customerId: "cust-padrao",
    items: [
      {
        productId: "prod-camiseta",
        quantity: 2,
        overrides: { unitPriceCents: 3333 },
      },
    ],
    couponCode: "DESC10",
    paymentMethod: "cartao",
    seed: "pw-seed-cupom-valido",
    referenceDate: "2026-12-30",
  } satisfies ScenarioDeclaration,

  cupomComTeto: {
    name: "pw-cupom-com-teto",
    variant: "cupom_com_teto",
    customerId: "cust-vip",
    items: [
      {
        productId: "prod-tenis",
        quantity: 1,
      },
      {
        productId: "prod-meia",
        quantity: 2,
      },
    ],
    couponCode: "DESC20TETO",
    paymentMethod: "pix",
    seed: "pw-seed-cupom-com-teto",
    referenceDate: "2026-12-30",
  } satisfies ScenarioDeclaration,

  abaixoDoMinimo: {
    name: "pw-abaixo-do-minimo",
    variant: "abaixo_do_minimo",
    customerId: "cust-padrao",
    items: [
      {
        productId: "prod-meia",
        quantity: 1,
      },
    ],
    couponCode: "DESC10",
    paymentMethod: "pix",
    seed: "pw-seed-abaixo-minimo",
    referenceDate: "2026-12-30",
  } satisfies ScenarioDeclaration,

  cupomInexistente: {
    name: "pw-cupom-inexistente",
    variant: "cupom_invalido",
    customerId: "cust-padrao",
    items: [
      {
        productId: "prod-tenis",
        quantity: 1,
      },
    ],
    couponCode: "NAOEXISTE",
    paymentMethod: "pix",
    seed: "pw-seed-cupom-inexistente",
    referenceDate: "2026-12-30",
  } satisfies ScenarioDeclaration,

  cupomExpirado: {
    name: "pw-cupom-expirado",
    variant: "cupom_invalido",
    customerId: "cust-padrao",
    items: [
      {
        productId: "prod-tenis",
        quantity: 1,
      },
    ],
    couponCode: "EXPIRADO10",
    paymentMethod: "pix",
    seed: "pw-seed-cupom-expirado",
    referenceDate: "2026-12-30",
  } satisfies ScenarioDeclaration,

  determinismoSeed: {
    name: "pw-determinismo-seed",
    variant: "sem_cupom",
    customerId: "cust-vip",
    items: [
      {
        productId: "prod-camiseta",
        randomize: { quantity: true, unitPriceCents: true },
      },
    ],
    paymentMethod: "boleto",
    seed: "pw-seed-fixa-determinismo",
    referenceDate: "2026-12-30",
  } satisfies ScenarioDeclaration,
};
