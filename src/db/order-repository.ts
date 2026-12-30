import type { DiscountMetadata } from "../resolver/index.js";
import type { OrderDatabase } from "./database.js";

export type OrderStatus = "CREATED";

export interface OrderItemRecord {
  productId: string;
  productName: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface OrderRecord {
  id: string;
  customerId: string;
  paymentMethod: string;
  couponCode: string | null;
  status: OrderStatus;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  discountMeta: DiscountMetadata | null;
  roundingPolicy: "Math.round";
  referenceDate: string;
  createdAt: string;
  items: OrderItemRecord[];
}

interface OrderRow {
  id: string;
  customer_id: string;
  payment_method: string;
  coupon_code: string | null;
  status: OrderStatus;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  discount_percent: number | null;
  discount_cap_cents: number | null;
  discount_min_subtotal_cents: number | null;
  discount_raw_cents: number | null;
  discount_cap_applied: number | null;
  rounding_policy: "Math.round";
  reference_date: string;
  created_at: string;
}

interface OrderItemRow {
  product_id: string;
  product_name: string;
  quantity: number;
  unit_price_cents: number;
  line_total_cents: number;
}

export interface OrderRepository {
  saveOrder(order: OrderRecord): void;
  findOrderById(id: string): OrderRecord | null;
  listOrders(): OrderRecord[];
  countOrders(): number;
  countOrderItems(orderId: string): number;
}

function rowToOrder(row: OrderRow, itemRows: OrderItemRow[]): OrderRecord {
  const discountMeta: DiscountMetadata | null =
    row.coupon_code !== null &&
    row.discount_percent !== null &&
    row.discount_cap_cents !== null &&
    row.discount_min_subtotal_cents !== null &&
    row.discount_raw_cents !== null &&
    row.discount_cap_applied !== null
      ? {
          couponCode: row.coupon_code,
          percent: row.discount_percent,
          capCents: row.discount_cap_cents,
          minSubtotalCents: row.discount_min_subtotal_cents,
          rawDiscountCents: row.discount_raw_cents,
          capApplied: row.discount_cap_applied === 1,
        }
      : null;

  return {
    id: row.id,
    customerId: row.customer_id,
    paymentMethod: row.payment_method,
    couponCode: row.coupon_code,
    status: row.status,
    subtotalCents: row.subtotal_cents,
    discountCents: row.discount_cents,
    totalCents: row.total_cents,
    discountMeta,
    roundingPolicy: row.rounding_policy,
    referenceDate: row.reference_date,
    createdAt: row.created_at,
    items: itemRows.map((item) => ({
      productId: item.product_id,
      productName: item.product_name,
      quantity: item.quantity,
      unitPriceCents: item.unit_price_cents,
      lineTotalCents: item.line_total_cents,
    })),
  };
}

export function createOrderRepository(db: OrderDatabase): OrderRepository {
  const insertOrderStmt = db.prepare(`
    INSERT INTO orders (
      id, customer_id, payment_method, coupon_code, status,
      subtotal_cents, discount_cents, total_cents,
      discount_percent, discount_cap_cents, discount_min_subtotal_cents,
      discount_raw_cents, discount_cap_applied,
      rounding_policy, reference_date, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertItemStmt = db.prepare(`
    INSERT INTO order_items (
      order_id, product_id, product_name, quantity, unit_price_cents, line_total_cents
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const selectOrderByIdStmt = db.prepare(`
    SELECT * FROM orders WHERE id = ?
  `);

  const selectAllOrdersStmt = db.prepare(`
    SELECT * FROM orders ORDER BY rowid ASC
  `);

  const selectItemsByOrderIdStmt = db.prepare(`
    SELECT product_id, product_name, quantity, unit_price_cents, line_total_cents
    FROM order_items
    WHERE order_id = ?
    ORDER BY id ASC
  `);

  const countOrdersStmt = db.prepare(`SELECT COUNT(*) as total FROM orders`);
  const countItemsStmt = db.prepare(
    `SELECT COUNT(*) as total FROM order_items WHERE order_id = ?`,
  );

  return {
    saveOrder(order: OrderRecord): void {
      db.exec("BEGIN IMMEDIATE");
      try {
        insertOrderStmt.run(
          order.id,
          order.customerId,
          order.paymentMethod,
          order.couponCode,
          order.status,
          order.subtotalCents,
          order.discountCents,
          order.totalCents,
          order.discountMeta?.percent ?? null,
          order.discountMeta?.capCents ?? null,
          order.discountMeta?.minSubtotalCents ?? null,
          order.discountMeta?.rawDiscountCents ?? null,
          order.discountMeta ? (order.discountMeta.capApplied ? 1 : 0) : null,
          order.roundingPolicy,
          order.referenceDate,
          order.createdAt,
        );

        for (const item of order.items) {
          insertItemStmt.run(
            order.id,
            item.productId,
            item.productName,
            item.quantity,
            item.unitPriceCents,
            item.lineTotalCents,
          );
        }

        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
    },

    findOrderById(id: string): OrderRecord | null {
      const row = selectOrderByIdStmt.get(id) as OrderRow | undefined;
      if (!row) {
        return null;
      }
      const itemRows = selectItemsByOrderIdStmt.all(id) as unknown as OrderItemRow[];
      return rowToOrder(row, itemRows);
    },

    listOrders(): OrderRecord[] {
      const rows = selectAllOrdersStmt.all() as unknown as OrderRow[];
      return rows.map((row) => {
        const itemRows = selectItemsByOrderIdStmt.all(row.id) as unknown as OrderItemRow[];
        return rowToOrder(row, itemRows);
      });
    },

    countOrders(): number {
      const row = countOrdersStmt.get() as { total: number } | undefined;
      return row?.total ?? 0;
    },

    countOrderItems(orderId: string): number {
      const row = countItemsStmt.get(orderId) as { total: number } | undefined;
      return row?.total ?? 0;
    },
  };
}
