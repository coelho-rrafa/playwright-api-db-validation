import type { OrderItemRecord } from "../db/index.js";
import {
  applyCouponDiscount,
  ResolverError,
  type Catalog,
  type DiscountMetadata,
  type RangeConfig,
} from "../resolver/index.js";
import type { CreateOrderRequest } from "./types.js";

const ALLOWED_REQUEST_KEYS = new Set([
  "customerId",
  "items",
  "couponCode",
  "paymentMethod",
  "referenceDate",
]);

const ALLOWED_ITEM_KEYS = new Set(["productId", "quantity", "unitPriceCents"]);

function assertObject(value: unknown, context: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ResolverError("INVALID_SCENARIO", `${context} deve ser um objeto JSON.`);
  }
  return value as Record<string, unknown>;
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  context: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new ResolverError(
        "UNKNOWN_FIELD",
        `Campo não permitido em ${context}: "${key}". A API não aceita campos de cenário ou totais calculados.`,
      );
    }
  }
}

function assertIntegerInRange(
  field: "quantity" | "unitPriceCents",
  value: unknown,
  range: RangeConfig,
): number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    throw new ResolverError(
      "OVERRIDE_INVALID_VALUE",
      `Campo "${field}" deve ser um número inteiro (recebido: ${String(value)}).`,
    );
  }
  if (value < range.min || value > range.max) {
    throw new ResolverError(
      "OVERRIDE_OUT_OF_RANGE",
      `Campo "${field}" (${value}) está fora da faixa permitida [${range.min}, ${range.max}].`,
    );
  }
  return value;
}

export interface PricedOrder {
  customerId: string;
  paymentMethod: string;
  couponCode: string | null;
  referenceDate: string;
  items: OrderItemRecord[];
  subtotalCents: number;
  discountCents: number;
  discountMeta: DiscountMetadata | null;
  totalCents: number;
}

export function validateAndPriceOrder(rawPayload: unknown, catalog: Catalog): PricedOrder {
  const payload = assertObject(rawPayload, "payload");
  assertAllowedKeys(payload, ALLOWED_REQUEST_KEYS, "payload");

  if (typeof payload.customerId !== "string" || payload.customerId.trim().length === 0) {
    throw new ResolverError("INVALID_SCENARIO", 'Campo "customerId" é obrigatório.');
  }

  const customer = catalog.customers.find((c) => c.id === payload.customerId);
  if (!customer) {
    throw new ResolverError(
      "CUSTOMER_NOT_FOUND",
      `Cliente inexistente no catálogo: "${payload.customerId}".`,
    );
  }

  const paymentMethodId =
    payload.paymentMethod === undefined
      ? catalog.defaults.paymentMethod
      : payload.paymentMethod;
  if (typeof paymentMethodId !== "string" || paymentMethodId.trim().length === 0) {
    throw new ResolverError("INVALID_SCENARIO", 'Campo "paymentMethod" deve ser texto não vazio.');
  }

  const paymentMethod = catalog.paymentMethods.find((p) => p.id === paymentMethodId);
  if (!paymentMethod) {
    throw new ResolverError(
      "PAYMENT_METHOD_NOT_FOUND",
      `Forma de pagamento inexistente no catálogo: "${paymentMethodId}".`,
    );
  }

  if (!Array.isArray(payload.items) || payload.items.length === 0) {
    throw new ResolverError("INVALID_ITEMS", "Pedido precisa conter ao menos um item.");
  }

  const items: OrderItemRecord[] = payload.items.map((rawItem, index) => {
    const item = assertObject(rawItem, `items[${index}]`);
    assertAllowedKeys(item, ALLOWED_ITEM_KEYS, `items[${index}]`);

    if (typeof item.productId !== "string" || item.productId.trim().length === 0) {
      throw new ResolverError("INVALID_ITEMS", `items[${index}].productId é obrigatório.`);
    }

    const product = catalog.products.find((p) => p.id === item.productId);
    if (!product) {
      throw new ResolverError(
        "PRODUCT_NOT_FOUND",
        `Produto inexistente no catálogo: "${item.productId}".`,
      );
    }

    const quantity = assertIntegerInRange("quantity", item.quantity, catalog.ranges.quantity);
    const unitPriceCents =
      item.unitPriceCents === undefined
        ? product.basePriceCents
        : assertIntegerInRange(
            "unitPriceCents",
            item.unitPriceCents,
            catalog.ranges.unitPriceCents,
          );

    return {
      productId: product.id,
      productName: product.name,
      quantity,
      unitPriceCents,
      lineTotalCents: quantity * unitPriceCents,
    };
  });

  const typedRequest = payload as unknown as CreateOrderRequest;
  if (
    typedRequest.couponCode !== undefined &&
    typedRequest.couponCode !== null &&
    typeof typedRequest.couponCode !== "string"
  ) {
    throw new ResolverError(
      "INVALID_SCENARIO",
      'Campo "couponCode" deve ser string, null ou omitido.',
    );
  }

  const referenceDate =
    typedRequest.referenceDate === undefined
      ? catalog.defaults.referenceDate
      : typedRequest.referenceDate;
  if (typeof referenceDate !== "string") {
    throw new ResolverError("INVALID_REFERENCE_DATE", 'Campo "referenceDate" deve ser string ISO.');
  }

  const couponCode = typedRequest.couponCode ?? null;
  const subtotalCents = items.reduce((acc, item) => acc + item.lineTotalCents, 0);

  const applied = applyCouponDiscount({
    couponCode,
    subtotalCents,
    referenceDate,
    catalog,
  });

  return {
    customerId: customer.id,
    paymentMethod: paymentMethod.id,
    couponCode,
    referenceDate,
    items,
    subtotalCents,
    discountCents: applied.discountCents,
    discountMeta: applied.discountMeta,
    totalCents: subtotalCents - applied.discountCents,
  };
}
