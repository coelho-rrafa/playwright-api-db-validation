import { expect } from "@playwright/test";
import type { ApiErrorResponse, CreateOrderRequest, OrderResponse } from "../../src/api/index.js";
import type { OrderDatabase } from "../../src/db/index.js";
import type { ResolvedManifest } from "../../src/resolver/index.js";

export interface RawOrderRow {
  id: string;
  customer_id: string;
  payment_method: string;
  coupon_code: string | null;
  status: string;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  discount_percent: number | null;
  discount_cap_cents: number | null;
  discount_min_subtotal_cents: number | null;
  discount_raw_cents: number | null;
  discount_cap_applied: number | null;
  rounding_policy: string;
  reference_date: string;
  created_at: string;
}

export interface RawOrderItemRow {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
}

export function manifestToCreateOrderRequest(
  manifest: ResolvedManifest,
): CreateOrderRequest {
  return {
    customerId: manifest.choices.customerId,
    items: manifest.resolvedItems.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
    })),
    couponCode: manifest.choices.couponCode,
    paymentMethod: manifest.choices.paymentMethod,
    referenceDate: manifest.referenceDate,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function assertOrderContract(value: unknown): OrderResponse {
  expect(isRecord(value)).toBe(true);
  const body = value as Record<string, unknown>;

  expect(typeof body.id).toBe("string");
  expect((body.id as string).length).toBeGreaterThan(0);
  expect(body.status).toBe("CREATED");
  expect(typeof body.customerId).toBe("string");
  expect(typeof body.paymentMethod).toBe("string");
  expect(body.couponCode === null || typeof body.couponCode === "string").toBe(true);
  expect(typeof body.referenceDate).toBe("string");
  expect(typeof body.createdAt).toBe("string");

  expect(typeof body.subtotalCents).toBe("number");
  expect(typeof body.discountCents).toBe("number");
  expect(typeof body.totalCents).toBe("number");
  expect(body.totalCents).toBe((body.subtotalCents as number) - (body.discountCents as number));

  expect(isRecord(body.roundingPolicy)).toBe(true);
  const rounding = body.roundingPolicy as Record<string, unknown>;
  expect(rounding.formula).toBe("Math.round");
  expect(rounding.status).toBe("placeholder");

  if (body.discountMeta !== null) {
    expect(isRecord(body.discountMeta)).toBe(true);
    const meta = body.discountMeta as Record<string, unknown>;
    expect(typeof meta.couponCode).toBe("string");
    expect(typeof meta.percent).toBe("number");
    expect(typeof meta.capCents).toBe("number");
    expect(typeof meta.minSubtotalCents).toBe("number");
    expect(typeof meta.rawDiscountCents).toBe("number");
    expect(typeof meta.capApplied).toBe("boolean");
  }

  expect(Array.isArray(body.items)).toBe(true);
  const items = body.items as unknown[];
  expect(items.length).toBeGreaterThan(0);
  for (const rawItem of items) {
    expect(isRecord(rawItem)).toBe(true);
    const item = rawItem as Record<string, unknown>;
    expect(typeof item.productId).toBe("string");
    expect(typeof item.productName).toBe("string");
    expect(typeof item.quantity).toBe("number");
    expect(typeof item.unitPriceCents).toBe("number");
    expect(typeof item.lineTotalCents).toBe("number");
    expect(item.lineTotalCents).toBe((item.quantity as number) * (item.unitPriceCents as number));
  }

  return body as unknown as OrderResponse;
}

export function assertErrorContract(value: unknown, expectedCode: string): ApiErrorResponse {
  expect(isRecord(value)).toBe(true);
  const body = value as Record<string, unknown>;
  expect(isRecord(body.error)).toBe(true);
  const error = body.error as Record<string, unknown>;
  expect(typeof error.code).toBe("string");
  expect(error.code).toBe(expectedCode);
  expect(typeof error.message).toBe("string");
  expect((error.message as string).trim().length).toBeGreaterThan(0);

  return body as unknown as ApiErrorResponse;
}

export function queryOrderDirectSqlite(
  db: OrderDatabase,
  orderId: string,
): { order: RawOrderRow; items: RawOrderItemRow[] } | null {
  const order = db
    .prepare(
      `SELECT id, customer_id, payment_method, coupon_code, status,
              subtotal_cents, discount_cents, total_cents,
              discount_percent, discount_cap_cents, discount_min_subtotal_cents,
              discount_raw_cents, discount_cap_applied,
              rounding_policy, reference_date, created_at
       FROM orders
       WHERE id = ?`,
    )
    .get(orderId) as unknown as RawOrderRow | undefined;

  if (!order) {
    return null;
  }

  const items = db
    .prepare(
      `SELECT product_id, product_name, quantity, unit_price_cents, line_total_cents
       FROM order_items
       WHERE order_id = ?
       ORDER BY id ASC`,
    )
    .all(orderId) as unknown as RawOrderItemRow[];

  return { order, items };
}

export function countDirectSqlite(db: OrderDatabase): {
  orders: number;
  orderItems: number;
} {
  const ordersRow = db.prepare("SELECT COUNT(*) AS total FROM orders").get() as
    | { total: number }
    | undefined;
  const itemsRow = db.prepare("SELECT COUNT(*) AS total FROM order_items").get() as
    | { total: number }
    | undefined;

  return {
    orders: ordersRow?.total ?? 0,
    orderItems: itemsRow?.total ?? 0,
  };
}
