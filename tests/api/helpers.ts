import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, type CreateOrderRequest } from "../../src/api/index.js";
import { createOrderRepository, openDatabase, type OrderDatabase } from "../../src/db/index.js";
import type { Catalog, ResolvedManifest } from "../../src/resolver/index.js";

export function loadCatalog(): Catalog {
  return JSON.parse(
    readFileSync(new URL("../../../config/catalog.json", import.meta.url), "utf8"),
  ) as Catalog;
}

export interface TempDbContext {
  dbPath: string;
  db: OrderDatabase;
  cleanup(): void;
}

export function createTempDb(): TempDbContext {
  const dir = mkdtempSync(join(tmpdir(), "playwright-api-db-validation-"));
  const dbPath = join(dir, "orders-test.sqlite");
  const db = openDatabase(dbPath);

  return {
    dbPath,
    db,
    cleanup() {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface ApiTestContext extends TempDbContext {
  baseUrl: string;
  repository: ReturnType<typeof createOrderRepository>;
  close(): Promise<void>;
}

export async function createApiTestContext(
  catalog: Catalog,
  fixedNow = "2026-12-30T12:00:00.000Z",
): Promise<ApiTestContext> {
  const tempDb = createTempDb();
  const repository = createOrderRepository(tempDb.db);
  const server = createApiServer({
    catalog,
    repository,
    clock: () => fixedNow,
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    ...tempDb,
    baseUrl,
    repository,
    async close() {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      tempDb.cleanup();
    },
  };
}

/**
 * Converte um manifesto resolvido (Fatia 1) no payload público da API.
 * Fica fora de src/api/ para provar que a API não conhece cenário, variante ou seed.
 */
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
