import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  createOrderRepository,
  type OrderRecord,
  type OrderRepository,
} from "../../src/db/index.js";
import { createTempDb, type TempDbContext } from "./helpers.js";

function sampleOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    id: "ord-db-1",
    customerId: "cust-vip",
    paymentMethod: "cartao",
    couponCode: "DESC20TETO",
    status: "CREATED",
    subtotalCents: 25000,
    discountCents: 3000,
    totalCents: 22000,
    discountMeta: {
      couponCode: "DESC20TETO",
      percent: 20,
      capCents: 3000,
      minSubtotalCents: 10000,
      rawDiscountCents: 5000,
      capApplied: true,
    },
    roundingPolicy: "Math.round",
    referenceDate: "2026-12-30",
    createdAt: "2026-12-30T12:00:00.000Z",
    items: [
      {
        productId: "prod-tenis",
        productName: "Tênis Sintético",
        quantity: 1,
        unitPriceCents: 20000,
        lineTotalCents: 20000,
      },
      {
        productId: "prod-meia",
        productName: "Meia Sintética",
        quantity: 2,
        unitPriceCents: 2500,
        lineTotalCents: 5000,
      },
    ],
    ...overrides,
  };
}

describe("Banco SQLite (testes 1–5)", () => {
  let ctx: TempDbContext;
  let repository: OrderRepository;

  beforeEach(() => {
    ctx = createTempDb();
    repository = createOrderRepository(ctx.db);
  });

  afterEach(() => {
    ctx.cleanup();
  });

  it("1. persiste e recupera pedido com múltiplos itens, subtotal, desconto, total, status CREATED, cupom e pagamento", () => {
    const order = sampleOrder();
    repository.saveOrder(order);

    const stored = repository.findOrderById(order.id);
    assert.ok(stored);
    assert.deepEqual(stored, order);
    assert.equal(repository.countOrders(), 1);
    assert.equal(repository.countOrderItems(order.id), 2);
  });

  it("2. persiste pedido sem cupom com coupon_code = NULL, discount_cents = 0 e metadados NULL", () => {
    const order = sampleOrder({
      id: "ord-db-sem-cupom",
      couponCode: null,
      subtotalCents: 5000,
      discountCents: 0,
      totalCents: 5000,
      discountMeta: null,
      items: [
        {
          productId: "prod-camiseta",
          productName: "Camiseta Sintética",
          quantity: 1,
          unitPriceCents: 5000,
          lineTotalCents: 5000,
        },
      ],
    });
    repository.saveOrder(order);

    const rawRow = ctx.db
      .prepare(
        "SELECT coupon_code, discount_cents, discount_percent, discount_cap_cents, discount_raw_cents, discount_cap_applied FROM orders WHERE id = ?",
      )
      .get(order.id) as Record<string, unknown> | undefined;

    assert.ok(rawRow);
    assert.equal(rawRow.coupon_code, null);
    assert.equal(rawRow.discount_cents, 0);
    assert.equal(rawRow.discount_percent, null);
    assert.equal(rawRow.discount_cap_cents, null);
    assert.equal(rawRow.discount_raw_cents, null);
    assert.equal(rawRow.discount_cap_applied, null);
  });

  it("3. recusa no SQLite (CHECK) total inconsistente e desconto inválido", () => {
    const insertSql = `
      INSERT INTO orders (
        id, customer_id, payment_method, coupon_code, status,
        subtotal_cents, discount_cents, total_cents,
        rounding_policy, reference_date, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    const stmt = ctx.db.prepare(insertSql);

    // total_cents != subtotal_cents - discount_cents
    assert.throws(() => {
      stmt.run(
        "ord-bad-total",
        "cust-padrao",
        "pix",
        null,
        "CREATED",
        10000,
        1000,
        8000,
        "Math.round",
        "2026-12-30",
        "2026-12-30T12:00:00.000Z",
      );
    });

    // desconto negativo
    assert.throws(() => {
      stmt.run(
        "ord-bad-neg",
        "cust-padrao",
        "pix",
        null,
        "CREATED",
        10000,
        -100,
        10100,
        "Math.round",
        "2026-12-30",
        "2026-12-30T12:00:00.000Z",
      );
    });

    // desconto maior que subtotal
    assert.throws(() => {
      stmt.run(
        "ord-bad-over",
        "cust-padrao",
        "pix",
        null,
        "CREATED",
        5000,
        6000,
        -1000,
        "Math.round",
        "2026-12-30",
        "2026-12-30T12:00:00.000Z",
      );
    });

    assert.equal(repository.countOrders(), 0);
  });

  it("4. recusa item órfão (FOREIGN KEY) e faz rollback se inserção de item falhar", () => {
    // Item órfão sem pedido existente
    assert.throws(() => {
      ctx.db
        .prepare(
          `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price_cents, line_total_cents)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run("ord-inexistente", "prod-camiseta", "Camiseta Sintética", 1, 5000, 5000);
    });

    // Falha de CHECK no segundo item deve desfazer a inserção do pedido e do primeiro item
    const brokenOrder = sampleOrder({
      id: "ord-rollback",
      items: [
        {
          productId: "prod-tenis",
          productName: "Tênis Sintético",
          quantity: 1,
          unitPriceCents: 20000,
          lineTotalCents: 20000,
        },
        {
          productId: "prod-meia",
          productName: "Meia Sintética",
          quantity: 2,
          unitPriceCents: 2500,
          lineTotalCents: 9999, // viola CHECK line_total_cents = quantity * unit_price_cents
        },
      ],
    });

    assert.throws(() => repository.saveOrder(brokenOrder));
    assert.equal(repository.countOrders(), 0);
    assert.equal(repository.countOrderItems("ord-rollback"), 0);
  });

  it("5. retorna null para pedido inexistente e lista pedidos em ordem determinística", () => {
    assert.equal(repository.findOrderById("ord-nao-existe"), null);

    repository.saveOrder(sampleOrder({ id: "ord-a" }));
    repository.saveOrder(
      sampleOrder({
        id: "ord-b",
        couponCode: null,
        discountCents: 0,
        discountMeta: null,
        totalCents: 25000,
      }),
    );

    const list = repository.listOrders();
    assert.equal(list.length, 2);
    assert.deepEqual(
      list.map((order) => order.id),
      ["ord-a", "ord-b"],
    );
  });
});
