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
import {
  EvidenceCollector,
  normalizeHttpPath,
  parseResponseBody,
  type EvidenceProject,
} from "./evidence.js";

export interface AppFixture {
  baseUrl: string;
  dbPath: string;
  db: OrderDatabase;
}

export interface PlaywrightFixtures {
  catalog: Catalog;
  app: AppFixture;
  evidence: EvidenceCollector;
  api: APIRequestContext;
  attachManifest: (manifest: ResolvedManifest) => Promise<void>;
}

const DEFAULT_API_HEADERS: Record<string, string> = {
  accept: "application/json",
};

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "fetch"]);

function extractRequestBody(options: Record<string, unknown> | undefined): unknown {
  if (!options || !("data" in options)) {
    return null;
  }
  const data = options.data;
  if (data === undefined) {
    return null;
  }
  if (typeof data === "string") {
    return parseResponseBody(data, "application/json");
  }
  if (Buffer.isBuffer(data)) {
    return parseResponseBody(data.toString("utf8"), "application/json");
  }
  return data;
}

function extractRequestHeaders(
  options: Record<string, unknown> | undefined,
  hasData: boolean,
): Record<string, string> {
  const merged: Record<string, string> = { ...DEFAULT_API_HEADERS };
  const rawHeaders = options?.headers;
  if (rawHeaders && typeof rawHeaders === "object" && !Array.isArray(rawHeaders)) {
    for (const [k, v] of Object.entries(rawHeaders as Record<string, unknown>)) {
      if (typeof v === "string") {
        merged[k.toLowerCase()] = v;
      }
    }
  }
  if (hasData && !("content-type" in merged)) {
    merged["content-type"] = "application/json";
  }
  return merged;
}

function wrapApiContext(
  context: APIRequestContext,
  evidence: EvidenceCollector,
): APIRequestContext {
  return new Proxy(context, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof prop !== "string" || !HTTP_METHODS.has(prop) || typeof value !== "function") {
        return typeof value === "function" ? value.bind(target) : value;
      }

      return async (urlOrRequest: string | { url: () => string; method: () => string }, options?: Record<string, unknown>) => {
        const method =
          prop === "fetch"
            ? typeof urlOrRequest === "string"
              ? typeof options?.method === "string"
                ? options.method.toUpperCase()
                : "GET"
              : urlOrRequest.method().toUpperCase()
            : prop.toUpperCase();
        const rawUrl =
          typeof urlOrRequest === "string" ? urlOrRequest : urlOrRequest.url();
        const hasData = Boolean(options && "data" in options && options.data !== undefined);
        const reqHeaders = extractRequestHeaders(options, hasData);
        const reqBody = extractRequestBody(options);
        const fill = evidence.reserveHttpExchangeSlot("api_fixture");

        const response = await (value as (...args: unknown[]) => Promise<Awaited<ReturnType<APIRequestContext["fetch"]>>>).apply(
          target,
          options === undefined ? [urlOrRequest] : [urlOrRequest, options],
        );

        try {
          const resHeaders = response.headers();
          const rawText = await response.text();
          fill({
            request: {
              method,
              path: normalizeHttpPath(rawUrl),
              headers: reqHeaders,
              body: reqBody,
            },
            response: {
              status: response.status(),
              headers: resHeaders,
              body: parseResponseBody(rawText, resHeaders["content-type"]),
            },
          });
        } catch {
          // Mantém o fluxo original do teste mesmo se a leitura auxiliar do corpo falhar.
        }

        return response;
      };
    },
  });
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

  evidence: [
    async ({ app }, use, testInfo) => {
      const project: EvidenceProject = testInfo.project.name === "e2e" ? "e2e" : "api";
      const collector = new EvidenceCollector({
        project,
        testTitle: testInfo.title,
        specFile: testInfo.file,
      });

      try {
        await use(collector);
      } finally {
        const result = collector.finalize({
          status: testInfo.status ?? "failed",
          durationMs: testInfo.duration,
          db: app.db,
        });
        for (const file of result.files) {
          await testInfo.attach(file.name, {
            path: file.path,
            contentType: file.contentType,
          });
        }
      }
    },
    { auto: true },
  ],

  api: async ({ app, evidence }, use) => {
    const context = await playwrightRequest.newContext({
      baseURL: app.baseUrl,
      extraHTTPHeaders: DEFAULT_API_HEADERS,
    });
    const wrapped = wrapApiContext(context, evidence);
    try {
      await use(wrapped);
    } finally {
      await context.dispose();
    }
  },

  attachManifest: async ({ evidence }, use) => {
    await use(async (manifest: ResolvedManifest) => {
      evidence.recordManifest(manifest);
    });
  },
});

export { expect };
