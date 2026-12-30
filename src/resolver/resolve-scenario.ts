import { calculateDiscount } from "./discount.js";
import { createSeededRandom } from "./seeded-random.js";
import {
  ResolverError,
  type Catalog,
  type PlaceholderEntry,
  type RangeConfig,
  type ResolvedItem,
  type ResolvedManifest,
  type ScenarioDeclaration,
  type ScenarioItemDeclaration,
} from "./types.js";

const ALLOWED_SCENARIO_KEYS = new Set([
  "name",
  "variant",
  "customerId",
  "items",
  "couponCode",
  "paymentMethod",
  "seed",
  "referenceDate",
  "placeholders",
]);

const ALLOWED_ITEM_KEYS = new Set([
  "productId",
  "quantity",
  "unitPriceCents",
  "randomize",
  "overrides",
]);

function assertNoUnknownKeys(
  obj: object,
  allowed: Set<string>,
  context: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new ResolverError(
        "UNKNOWN_FIELD",
        `Campo desconhecido sem efeito declarado em ${context}: "${key}". Remova o campo ou declare-o como placeholder permitido.`,
      );
    }
  }
}

function validatePlaceholders(
  placeholders: Record<string, string> | undefined,
  catalog: Catalog,
): PlaceholderEntry[] {
  if (placeholders === undefined) {
    return [];
  }

  const allowedPlaceholders = new Set(catalog.placeholders);
  const entries: PlaceholderEntry[] = [];

  for (const [name, value] of Object.entries(placeholders)) {
    if (!allowedPlaceholders.has(name)) {
      throw new ResolverError(
        "UNKNOWN_FIELD",
        `Placeholder não declarado no catálogo: "${name}".`,
      );
    }
    entries.push({
      name,
      value,
      status: "placeholder",
      effect: "none",
    });
  }

  return entries;
}

function validateIntegerInRange(
  field: "quantity" | "unitPriceCents",
  value: unknown,
  range: RangeConfig,
  source: string,
): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new ResolverError(
      "OVERRIDE_INVALID_VALUE",
      `${source} para "${field}" deve ser um número inteiro (recebido: ${String(value)}).`,
    );
  }
  if (value < range.min || value > range.max) {
    throw new ResolverError(
      "OVERRIDE_OUT_OF_RANGE",
      `${source} para "${field}" (${value}) está fora da faixa permitida [${range.min}, ${range.max}].`,
    );
  }
  return value;
}

function validateOverrides(
  overrides: Record<string, unknown> | undefined,
  catalog: Catalog,
): Partial<Record<"quantity" | "unitPriceCents", number>> {
  if (overrides === undefined) {
    return {};
  }

  const allowedSet = new Set(catalog.allowedOverrides);
  const validated: Partial<Record<"quantity" | "unitPriceCents", number>> = {};

  for (const [key, value] of Object.entries(overrides)) {
    if (!allowedSet.has(key)) {
      throw new ResolverError(
        "OVERRIDE_NOT_ALLOWED",
        `Sobrescrita não permitida: "${key}". Chaves permitidas: ${catalog.allowedOverrides.join(", ")}.`,
      );
    }

    if (key === "quantity" || key === "unitPriceCents") {
      validated[key] = validateIntegerInRange(
        key,
        value,
        catalog.ranges[key],
        "Sobrescrita",
      );
    }
  }

  return validated;
}

function resolveItem(
  item: ScenarioItemDeclaration,
  index: number,
  catalog: Catalog,
  rng: ReturnType<typeof createSeededRandom>,
): ResolvedItem {
  assertNoUnknownKeys(item, ALLOWED_ITEM_KEYS, `items[${index}]`);

  const product = catalog.products.find((p) => p.id === item.productId);
  if (!product) {
    throw new ResolverError(
      "PRODUCT_NOT_FOUND",
      `Produto inexistente no catálogo: "${item.productId}".`,
    );
  }

  const validatedOverrides = validateOverrides(item.overrides, catalog);
  const randomizedFields: Array<"quantity" | "unitPriceCents"> = [];
  const appliedOverrides: Array<"quantity" | "unitPriceCents"> = [];

  let quantity: number;
  if (validatedOverrides.quantity !== undefined) {
    quantity = validatedOverrides.quantity;
    appliedOverrides.push("quantity");
  } else if (item.randomize?.quantity === true) {
    quantity = rng.nextInt(catalog.ranges.quantity.min, catalog.ranges.quantity.max);
    randomizedFields.push("quantity");
  } else if (item.quantity !== undefined) {
    quantity = validateIntegerInRange(
      "quantity",
      item.quantity,
      catalog.ranges.quantity,
      "Quantidade declarada",
    );
  } else {
    quantity = 1;
  }

  let unitPriceCents: number;
  if (validatedOverrides.unitPriceCents !== undefined) {
    unitPriceCents = validatedOverrides.unitPriceCents;
    appliedOverrides.push("unitPriceCents");
  } else if (item.randomize?.unitPriceCents === true) {
    unitPriceCents = rng.nextInt(
      catalog.ranges.unitPriceCents.min,
      catalog.ranges.unitPriceCents.max,
    );
    randomizedFields.push("unitPriceCents");
  } else if (item.unitPriceCents !== undefined) {
    unitPriceCents = validateIntegerInRange(
      "unitPriceCents",
      item.unitPriceCents,
      catalog.ranges.unitPriceCents,
      "Preço unitário declarado",
    );
  } else {
    unitPriceCents = product.basePriceCents;
  }

  return {
    productId: product.id,
    productName: product.name,
    quantity,
    unitPriceCents,
    lineTotalCents: quantity * unitPriceCents,
    randomizedFields,
    appliedOverrides,
  };
}

export function resolveScenario(
  scenario: ScenarioDeclaration,
  catalog: Catalog,
): ResolvedManifest {
  assertNoUnknownKeys(scenario, ALLOWED_SCENARIO_KEYS, "scenario");

  if (scenario.name.trim().length === 0) {
    throw new ResolverError("INVALID_SCENARIO", "O nome do cenário é obrigatório.");
  }

  if (!Array.isArray(scenario.items) || scenario.items.length === 0) {
    throw new ResolverError(
      "INVALID_ITEMS",
      "O cenário precisa declarar ao menos um item.",
    );
  }

  const customer = catalog.customers.find((c) => c.id === scenario.customerId);
  if (!customer) {
    throw new ResolverError(
      "CUSTOMER_NOT_FOUND",
      `Cliente inexistente no catálogo: "${scenario.customerId}".`,
    );
  }

  const paymentMethodSource: "declared" | "default" =
    scenario.paymentMethod === undefined ? "default" : "declared";
  const paymentMethodId = scenario.paymentMethod ?? catalog.defaults.paymentMethod;
  const paymentMethod = catalog.paymentMethods.find((p) => p.id === paymentMethodId);
  if (!paymentMethod) {
    throw new ResolverError(
      "PAYMENT_METHOD_NOT_FOUND",
      `Forma de pagamento inexistente no catálogo: "${paymentMethodId}".`,
    );
  }

  const placeholderEntries = validatePlaceholders(scenario.placeholders, catalog);
  const referenceDate = scenario.referenceDate ?? catalog.defaults.referenceDate;
  const rng = createSeededRandom(scenario.seed);

  const resolvedItems = scenario.items.map((item, index) =>
    resolveItem(item, index, catalog, rng),
  );

  const subtotalCents = resolvedItems.reduce((acc, item) => acc + item.lineTotalCents, 0);

  const discountResult = calculateDiscount({
    variant: scenario.variant,
    couponCode: scenario.couponCode,
    subtotalCents,
    referenceDate,
    catalog,
  });

  const totalCents = subtotalCents - discountResult.discountCents;

  return {
    scenarioName: scenario.name,
    variant: discountResult.variant,
    seed: scenario.seed,
    referenceDate,
    roundingPolicy: {
      formula: catalog._meta.roundingPolicy,
      status: catalog._meta.roundingPolicyStatus,
    },
    choices: {
      customerId: customer.id,
      customerName: customer.name,
      paymentMethod: paymentMethod.id,
      paymentMethodSource,
      couponCode: scenario.couponCode ?? null,
      items: scenario.items.map((item) => ({
        productId: item.productId,
        requestedQuantity: item.quantity ?? null,
        requestedUnitPriceCents: item.unitPriceCents ?? null,
      })),
    },
    resolvedItems,
    subtotalCents,
    discountCents: discountResult.discountCents,
    discountMeta: discountResult.discountMeta,
    totalCents,
    placeholders: placeholderEntries,
  };
}
