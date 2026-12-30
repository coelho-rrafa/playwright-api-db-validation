import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  test as base,
  expect,
  request as playwrightRequest,
  type APIRequestContext,
} from "@playwright/test";
import { createApiServer } from "../../src/api/index.js";
import { createOrderRepository, openDatabase, type OrderDatabase } from "../../src/db/index.js";
import type { Catalog, ResolvedManifest } from "../../src/resolver/index.js";

export interface AppFixture {
  baseUrl: string;
  dbPath: string;
  db: OrderDatabase;
}

export interface PlaywrightFixtures {
  catalog: Catalog;
  app: AppFixture;
  api: APIRequestContext;
  attachManifest: (manifest: ResolvedManifest) => Promise<void>;
}

export const test = base.extend<PlaywrightFixtures>({
  catalog: async ({}, use) => {
    const catalogPath = resolve(process.cwd(), "config", "catalog.json");
    const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as Catalog;
    await use(catalog);
  },

  app: async ({ catalog }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "pw-api-db-"));
    const dbPath = join(dir, "orders.sqlite");
    const db = openDatabase(dbPath);
    const repository = createOrderRepository(db);
    const server = createApiServer({
      catalog,
      repository,
      clock: () => "2026-12-30T12:00:00.000Z",
    });

    await new Promise<void>((res) => {
      server.listen(0, "127.0.0.1", () => res());
    });

    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      await use({ baseUrl, dbPath, db });
    } finally {
      await new Promise<void>((res, rej) => {
        server.close((err) => (err ? rej(err) : res()));
      });
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },

  api: async ({ app }, use) => {
    const context = await playwrightRequest.newContext({
      baseURL: app.baseUrl,
      extraHTTPHeaders: {
        accept: "application/json",
      },
    });
    try {
      await use(context);
    } finally {
      await context.dispose();
    }
  },

  attachManifest: async ({}, use, testInfo) => {
    await use(async (manifest: ResolvedManifest) => {
      await testInfo.attach("manifesto.json", {
        body: Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8"),
        contentType: "application/json",
      });
    });
  },
});

export { expect };
