import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import type { OrderRecord, OrderRepository } from "../db/index.js";
import { ResolverError, type Catalog, type ResolverErrorCode } from "../resolver/index.js";
import { validateAndPriceOrder } from "./pricing.js";
import type { ApiErrorResponse, OrderResponse } from "./types.js";

export interface ApiServerOptions {
  catalog: Catalog;
  repository: OrderRepository;
  clock?: () => string;
  idGenerator?: () => string;
  webIndexPath?: string;
}

const NOT_FOUND_CODES = new Set<ResolverErrorCode>([
  "CUSTOMER_NOT_FOUND",
  "PRODUCT_NOT_FOUND",
  "PAYMENT_METHOD_NOT_FOUND",
  "COUPON_NOT_FOUND",
]);

const UNPROCESSABLE_CODES = new Set<ResolverErrorCode>([
  "COUPON_EXPIRED",
  "COUPON_MIN_SUBTOTAL_NOT_MET",
]);

function mapErrorStatus(code: ResolverErrorCode): number {
  if (NOT_FOUND_CODES.has(code)) {
    return 404;
  }
  if (UNPROCESSABLE_CODES.has(code)) {
    return 422;
  }
  return 400;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

function sendError(res: ServerResponse, status: number, code: string, message: string): void {
  const body: ApiErrorResponse = { error: { code, message } };
  sendJson(res, status, body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (raw.trim().length === 0) {
    throw new ResolverError("INVALID_SCENARIO", "Corpo JSON da requisição é obrigatório.");
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new ResolverError("INVALID_SCENARIO", "JSON malformado no corpo da requisição.");
  }
}

function toOrderResponse(record: OrderRecord): OrderResponse {
  return {
    id: record.id,
    status: record.status,
    customerId: record.customerId,
    paymentMethod: record.paymentMethod,
    couponCode: record.couponCode,
    referenceDate: record.referenceDate,
    roundingPolicy: {
      formula: record.roundingPolicy,
      status: "placeholder",
    },
    items: record.items,
    subtotalCents: record.subtotalCents,
    discountCents: record.discountCents,
    discountMeta: record.discountMeta,
    totalCents: record.totalCents,
    createdAt: record.createdAt,
  };
}

export function createApiServer(options: ApiServerOptions): Server {
  const clock = options.clock ?? (() => new Date().toISOString());
  const idGenerator = options.idGenerator ?? (() => `ord_${randomUUID()}`);
  const webIndexPath =
    options.webIndexPath ?? resolve(process.cwd(), "src", "web", "index.html");

  return createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const pathname = url.pathname;

      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        const html = readFileSync(webIndexPath, "utf8");
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": Buffer.byteLength(html),
        });
        res.end(html);
        return;
      }

      if (method === "GET" && pathname === "/catalog") {
        sendJson(res, 200, {
          customers: options.catalog.customers,
          products: options.catalog.products,
          paymentMethods: options.catalog.paymentMethods,
          defaults: options.catalog.defaults,
          ranges: options.catalog.ranges,
        });
        return;
      }

      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, { status: "ok" });
        return;
      }

      if (method === "POST" && pathname === "/orders") {
        const rawPayload = await readJsonBody(req);
        const priced = validateAndPriceOrder(rawPayload, options.catalog);

        const order: OrderRecord = {
          id: idGenerator(),
          customerId: priced.customerId,
          paymentMethod: priced.paymentMethod,
          couponCode: priced.couponCode,
          status: "CREATED",
          subtotalCents: priced.subtotalCents,
          discountCents: priced.discountCents,
          totalCents: priced.totalCents,
          discountMeta: priced.discountMeta,
          roundingPolicy: options.catalog._meta.roundingPolicy,
          referenceDate: priced.referenceDate,
          createdAt: clock(),
          items: priced.items,
        };

        options.repository.saveOrder(order);
        sendJson(res, 201, toOrderResponse(order));
        return;
      }

      if (method === "GET" && pathname === "/orders") {
        const orders = options.repository.listOrders().map(toOrderResponse);
        sendJson(res, 200, { orders });
        return;
      }

      if (method === "GET" && pathname.startsWith("/orders/")) {
        let id: string;
        try {
          id = decodeURIComponent(pathname.slice("/orders/".length));
        } catch {
          sendError(res, 400, "INVALID_ORDER_ID", "Identificador de pedido com codificação inválida na URL.");
          return;
        }
        if (id.length === 0 || id.includes("/")) {
          sendError(res, 404, "ORDER_NOT_FOUND", `Pedido não encontrado: "${id}".`);
          return;
        }
        const order = options.repository.findOrderById(id);
        if (!order) {
          sendError(res, 404, "ORDER_NOT_FOUND", `Pedido não encontrado: "${id}".`);
          return;
        }
        sendJson(res, 200, toOrderResponse(order));
        return;
      }

      sendError(res, 404, "ROUTE_NOT_FOUND", `Rota não encontrada: ${method} ${pathname}.`);
    } catch (err) {
      if (err instanceof ResolverError) {
        sendError(res, mapErrorStatus(err.code), err.code, err.message);
        return;
      }
      sendError(res, 500, "INTERNAL_ERROR", "Erro interno inesperado ao processar requisição.");
    }
  });
}
