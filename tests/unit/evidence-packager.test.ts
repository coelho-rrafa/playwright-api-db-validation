import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import { createOrderRepository, openDatabase, type OrderRecord } from "../../src/db/index.js";
import { resolveScenario, ResolverError } from "../../src/resolver/index.js";
import type { Catalog, ScenarioDeclaration } from "../../src/resolver/types.js";
import {
  EvidenceCollector,
  EVIDENCE_SCHEMA_VERSION,
  sanitizeHeaders,
  slugifyEvidenceName,
  type DbVerificationArtifact,
  type EvidenceIndexArtifact,
  type HttpExchangeRecord,
  type ManifestArtifact,
} from "../playwright/evidence.js";

const catalog: Catalog = JSON.parse(
  readFileSync(new URL("../../../config/catalog.json", import.meta.url), "utf8"),
);

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

function pathVariants(raw: string): string[] {
  const normalized = raw.replace(/\\/g, "/");
  return normalized === raw ? [raw] : [raw, normalized];
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Fatia E1 — Empacotador de evidências (testes unitários 1–6)", () => {
  it("1. slug determinístico, seguro para Windows e sem colisão entre testes do mesmo cenário", () => {
    const titleA = "1. sem_cupom: valida 201, tipos estritos (null real), GET e SELECT direto";
    const titleB = "8. listagem GET /orders e consulta inexistente GET /orders/:id (404)";

    const slugA1 = slugifyEvidenceName(titleA);
    const slugA2 = slugifyEvidenceName(titleA);
    const slugB = slugifyEvidenceName(titleB);

    assert.equal(slugA1, slugA2);
    assert.notEqual(slugA1, slugB);

    for (const slug of [slugA1, slugB]) {
      assert.match(slug, /^[a-z0-9-]+$/);
      assert.ok(slug.length <= 64);
    }

    // Garante hash estável quando dois títulos longos compartilham o mesmo prefixo
    const prefix = "cenario-muito-longo-com-acentos-e-caracteres-especiais-para-truncamento";
    const long1 = slugifyEvidenceName(`${prefix}: caso alfa / variação 1?`);
    const long2 = slugifyEvidenceName(`${prefix}: caso beta / variação 2?`);

    assert.ok(long1.length <= 64);
    assert.ok(long2.length <= 64);
    assert.notEqual(long1, long2);
    assert.match(long1, /^[a-z0-9-]+$/);
    assert.match(long2, /^[a-z0-9-]+$/);

    // Acentos e caracteres proibidos no Windows (: * ? / \ " < > |)
    const dirty = slugifyEvidenceName('Ação: pedido*válido? "teste" <1|2> / \\');
    assert.equal(dirty, "acao-pedido-valido-teste-1-2");
  });

  it("2. sanitiza headers pela allowlist (removendo sensíveis com valor) e não vaza caminhos pessoais", () => {
    const outputRootDir = createTempDir("pw-e1-sanitize-");

    const sensitiveHeaders = {
      Authorization: "Bearer token-sintetico-123",
      Cookie: "session=sessao-sintetica-abc",
      "Set-Cookie": "sid=cookie-sintetico-xyz; HttpOnly",
      "X-Api-Key": "chave-sintetica-999",
      "Content-Type": "application/json; charset=utf-8",
      Accept: "application/json",
    };

    const sanitized = sanitizeHeaders(sensitiveHeaders);
    assert.deepEqual(sanitized, {
      accept: "application/json",
      "content-type": "application/json; charset=utf-8",
    });

    const collector = new EvidenceCollector({
      project: "api",
      testTitle: "2. sanitização com allowlist",
      specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
      outputRootDir,
      workspaceRootDir: process.cwd(),
    });

    collector.recordHttpExchange({
      source: "api_fixture",
      request: {
        method: "POST",
        path: "/orders",
        headers: sensitiveHeaders,
        body: { customerId: "cust-padrao", items: [{ productId: "prod-camiseta", quantity: 1 }] },
      },
      response: {
        status: 422,
        headers: sensitiveHeaders,
        body: { error: { code: "COUPON_MIN_SUBTOTAL_NOT_MET", message: "Subtotal insuficiente." } },
      },
    });

    const result = collector.finalize({
      status: "passed",
      durationMs: 42,
    });

    const serializedBundle = result.files
      .filter((f) => f.contentType === "application/json")
      .map((f) => readFileSync(f.path, "utf8"))
      .join("\n");

    // Nem os nomes nem os valores dos headers sensíveis podem aparecer nos arquivos gerados
    const forbiddenTokens = [
      "authorization",
      "token-sintetico-123",
      "cookie",
      "session=sessao-sintetica-abc",
      "set-cookie",
      "sid=cookie-sintetico-xyz",
      "x-api-key",
      "chave-sintetica-999",
    ];
    for (const token of forbiddenTokens) {
      assert.equal(
        serializedBundle.toLowerCase().includes(token.toLowerCase()),
        false,
        `token sensível encontrado no pacote: ${token}`,
      );
    }

    // Headers permitidos devem permanecer
    assert.ok(serializedBundle.includes('"accept": "application/json"'));
    assert.ok(serializedBundle.includes('"content-type": "application/json; charset=utf-8"'));

    // Nenhum caminho pessoal absoluto pode aparecer nos arquivos JSON
    const forbiddenPaths = [
      ...pathVariants(process.cwd()),
      ...pathVariants(tmpdir()),
      ...pathVariants(homedir()),
    ];
    for (const forbiddenPath of forbiddenPaths) {
      assert.equal(
        serializedBundle.includes(forbiddenPath),
        false,
        `caminho absoluto encontrado no pacote: ${forbiddenPath}`,
      );
    }

    assert.equal(result.index.specFile, "tests/playwright/orders-api-db.spec.ts");
  });

  it("3. pacote completo de cenário de sucesso preserva null real e SELECT direto do SQLite", () => {
    const outputRootDir = createTempDir("pw-e1-success-");
    const dbDir = createTempDir("pw-e1-success-db-");
    const db = openDatabase(join(dbDir, "orders.sqlite"));

    try {
      const repository = createOrderRepository(db);
      const scenario: ScenarioDeclaration = {
        name: "e1-unit-sem-cupom",
        variant: "sem_cupom",
        customerId: "cust-padrao",
        items: [{ productId: "prod-camiseta", quantity: 2 }],
        seed: "e1-seed-sucesso",
        referenceDate: "2026-12-30",
      };
      const manifest = resolveScenario(scenario, catalog);

      const order: OrderRecord = {
        id: "ord_e1_sintetico_1",
        customerId: manifest.choices.customerId,
        paymentMethod: manifest.choices.paymentMethod,
        couponCode: null,
        status: "CREATED",
        subtotalCents: manifest.subtotalCents,
        discountCents: 0,
        totalCents: manifest.totalCents,
        discountMeta: null,
        roundingPolicy: "Math.round",
        referenceDate: manifest.referenceDate,
        createdAt: "2026-12-30T12:00:00.000Z",
        items: manifest.resolvedItems.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents,
          lineTotalCents: item.lineTotalCents,
        })),
      };
      repository.saveOrder(order);

      const collector = new EvidenceCollector({
        project: "api",
        testTitle: "3. sucesso sem cupom",
        specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
        outputRootDir,
      });
      collector.recordManifest(manifest);
      collector.recordHttpExchange({
        source: "api_fixture",
        request: {
          method: "POST",
          path: "/orders",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: { customerId: order.customerId, items: order.items },
        },
        response: {
          status: 201,
          headers: { "content-type": "application/json" },
          body: order,
        },
      });
      collector.recordHttpExchange({
        source: "api_fixture",
        request: {
          method: "GET",
          path: `/orders/${order.id}`,
          headers: { accept: "application/json" },
          body: null,
        },
        response: {
          status: 200,
          headers: { "content-type": "application/json" },
          body: order,
        },
      });

      const result = collector.finalize({ status: "passed", durationMs: 120, db });

      const index = readJson<EvidenceIndexArtifact>(join(result.bundleDir, "evidence.json"));
      const manifestFile = readJson<ManifestArtifact>(join(result.bundleDir, "manifest.json"));
      const exchanges = readJson<HttpExchangeRecord[]>(join(result.bundleDir, "http-exchanges.json"));
      const dbFile = readJson<DbVerificationArtifact>(join(result.bundleDir, "db-verification.json"));

      assert.equal(index.schemaVersion, EVIDENCE_SCHEMA_VERSION);
      assert.equal(index.status, "passed");
      assert.equal(index.manifestStatus, "resolved");
      assert.equal(index.dbVerificationStatus, "verified");
      assert.equal(index.provesNoPersistence, false);
      assert.deepEqual(index.dbCounts, { orders: 1, orderItems: 1 });
      assert.equal(index.httpExchangeCount, 2);

      assert.equal(manifestFile.status, "resolved");
      if (manifestFile.status === "resolved") {
        assert.equal(manifestFile.manifests.length, 1);
        assert.equal(manifestFile.manifests[0]?.scenarioName, "e1-unit-sem-cupom");
      }

      assert.equal(exchanges.length, 2);
      assert.equal(exchanges[0]?.sequence, 1);
      assert.equal(exchanges[1]?.sequence, 2);

      assert.equal(dbFile.verificationStatus, "verified");
      assert.deepEqual(dbFile.counts, { orders: 1, orderItems: 1 });
      assert.equal(dbFile.provesNoPersistence, false);
      assert.equal(dbFile.orders.length, 1);
      assert.strictEqual(dbFile.orders[0]?.coupon_code, null);
      assert.equal(dbFile.orderItems.length, 1);
      assert.equal(dbFile.orderItems[0]?.order_id, order.id);
    } finally {
      db.close();
    }
  });

  it("4. pacote de erro acumula múltiplos subcasos e prova ausência de gravação no SQLite", () => {
    const outputRootDir = createTempDir("pw-e1-error-");
    const dbDir = createTempDir("pw-e1-error-db-");
    const db = openDatabase(join(dbDir, "orders.sqlite"));

    try {
      const subcases: Array<{
        scenario: ScenarioDeclaration;
        status: number;
        code: string;
      }> = [
        {
          scenario: {
            name: "e1-inexistente",
            variant: "cupom_invalido",
            customerId: "cust-padrao",
            items: [{ productId: "prod-tenis", quantity: 1 }],
            couponCode: "NAOEXISTE",
            paymentMethod: "pix",
            seed: "e1-seed-inexistente",
            referenceDate: "2026-12-30",
          },
          status: 404,
          code: "COUPON_NOT_FOUND",
        },
        {
          scenario: {
            name: "e1-expirado",
            variant: "cupom_invalido",
            customerId: "cust-padrao",
            items: [{ productId: "prod-tenis", quantity: 1 }],
            couponCode: "EXPIRADO10",
            paymentMethod: "pix",
            seed: "e1-seed-expirado",
            referenceDate: "2026-12-30",
          },
          status: 422,
          code: "COUPON_EXPIRED",
        },
      ];

      const collector = new EvidenceCollector({
        project: "api",
        testTitle: "4. cupom inválido com múltiplos subcasos",
        specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
        outputRootDir,
      });

      for (const sub of subcases) {
        let capturedError: ResolverError | null = null;
        try {
          resolveScenario(sub.scenario, catalog);
        } catch (err) {
          assert.ok(err instanceof ResolverError);
          capturedError = err;
        }
        assert.ok(capturedError);
        collector.recordResolverRejection(sub.scenario, capturedError);
        collector.recordHttpExchange({
          source: "api_fixture",
          request: {
            method: "POST",
            path: "/orders",
            headers: { "content-type": "application/json" },
            body: { couponCode: sub.scenario.couponCode },
          },
          response: {
            status: sub.status,
            headers: { "content-type": "application/json" },
            body: { error: { code: sub.code, message: capturedError.message } },
          },
        });
      }

      const result = collector.finalize({ status: "passed", durationMs: 65, db });

      const index = readJson<EvidenceIndexArtifact>(join(result.bundleDir, "evidence.json"));
      const manifestFile = readJson<ManifestArtifact>(join(result.bundleDir, "manifest.json"));
      const exchanges = readJson<HttpExchangeRecord[]>(join(result.bundleDir, "http-exchanges.json"));
      const dbFile = readJson<DbVerificationArtifact>(join(result.bundleDir, "db-verification.json"));

      assert.equal(index.dbVerificationStatus, "verified");
      assert.equal(index.provesNoPersistence, true);

      assert.equal(manifestFile.status, "rejected_by_resolver");
      if (manifestFile.status === "rejected_by_resolver") {
        assert.equal(manifestFile.entries.length, 2);
        assert.deepEqual(
          manifestFile.entries.map((entry) => entry.error.code),
          ["COUPON_NOT_FOUND", "COUPON_EXPIRED"],
        );
      }

      assert.deepEqual(
        exchanges.map((ex) => ex.response.status),
        [404, 422],
      );
      assert.equal(dbFile.verificationStatus, "verified");
      assert.deepEqual(dbFile.counts, { orders: 0, orderItems: 0 });
      assert.equal(dbFile.provesNoPersistence, true);
      assert.deepEqual(dbFile.orders, []);
      assert.deepEqual(dbFile.orderItems, []);
    } finally {
      db.close();
    }
  });

  it("5. manifest.json existe como not_applicable sem cenário e pacote é gravado mesmo em falha", () => {
    const outputRootDir = createTempDir("pw-e1-failed-");

    const collector = new EvidenceCollector({
      project: "api",
      testTitle: "5. falha sem scenario declaration",
      specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
      outputRootDir,
    });
    collector.setNotApplicableReason(
      "Teste de fronteira HTTP sem ScenarioDeclaration.",
    );

    const result = collector.finalize({
      status: "failed",
      durationMs: 19,
    });

    const index = readJson<EvidenceIndexArtifact>(join(result.bundleDir, "evidence.json"));
    const manifestFile = readJson<ManifestArtifact>(join(result.bundleDir, "manifest.json"));
    const dbFile = readJson<DbVerificationArtifact>(join(result.bundleDir, "db-verification.json"));

    assert.equal(index.status, "failed");
    assert.equal(index.manifestStatus, "not_applicable");
    assert.deepEqual(index.scenarios, []);
    assert.equal(index.dbVerificationStatus, "not_queried");
    assert.equal(index.dbCounts, null);
    assert.equal(index.provesNoPersistence, null);
    assert.deepEqual(manifestFile, {
      status: "not_applicable",
      reason: "Teste de fronteira HTTP sem ScenarioDeclaration.",
    });
    assert.equal(dbFile.verificationStatus, "not_queried");
    assert.equal(dbFile.counts, null);
    assert.equal(dbFile.provesNoPersistence, null);
    assert.deepEqual(dbFile.orders, []);
    assert.deepEqual(dbFile.orderItems, []);
  });

  it("6. M3: provesNoPersistence exige consulta real ao SQLite e troca HTTP de erro (>= 400)", () => {
    const outputRootDir = createTempDir("pw-e4-m3-");
    const dbDir = createTempDir("pw-e4-m3-db-");
    const db = openDatabase(join(dbDir, "orders.sqlite"));

    try {
      // Caso A: sem banco, mesmo com HTTP 422 registrado -> not_queried e nulls explícitos
      const noDbCollector = new EvidenceCollector({
        project: "api",
        testTitle: "6a. sem banco com 422",
        specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
        outputRootDir,
      });
      noDbCollector.recordHttpExchange({
        source: "api_fixture",
        request: {
          method: "POST",
          path: "/orders",
          headers: { "content-type": "application/json" },
          body: { couponCode: "DESC10" },
        },
        response: {
          status: 422,
          headers: { "content-type": "application/json" },
          body: { error: { code: "COUPON_MIN_SUBTOTAL_NOT_MET", message: "Subtotal insuficiente." } },
        },
      });
      const noDbResult = noDbCollector.finalize({ status: "passed", durationMs: 10 });
      const noDbIndex = readJson<EvidenceIndexArtifact>(join(noDbResult.bundleDir, "evidence.json"));
      const noDbFile = readJson<DbVerificationArtifact>(join(noDbResult.bundleDir, "db-verification.json"));

      assert.equal(noDbFile.verificationStatus, "not_queried");
      assert.equal(noDbFile.counts, null);
      assert.equal(noDbFile.provesNoPersistence, null);
      assert.equal(noDbIndex.dbVerificationStatus, "not_queried");
      assert.equal(noDbIndex.dbCounts, null);
      assert.equal(noDbIndex.provesNoPersistence, null);

      // Caso B1: banco real vazio sem nenhuma troca HTTP -> verified, porém provesNoPersistence false
      const emptyNoHttpCollector = new EvidenceCollector({
        project: "api",
        testTitle: "6b1. banco vazio sem http",
        specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
        outputRootDir,
      });
      const emptyNoHttpResult = emptyNoHttpCollector.finalize({ status: "passed", durationMs: 10, db });
      const emptyNoHttpFile = readJson<DbVerificationArtifact>(
        join(emptyNoHttpResult.bundleDir, "db-verification.json"),
      );
      assert.equal(emptyNoHttpFile.verificationStatus, "verified");
      assert.deepEqual(emptyNoHttpFile.counts, { orders: 0, orderItems: 0 });
      assert.equal(emptyNoHttpFile.provesNoPersistence, false);

      // Caso B2: banco real vazio com apenas HTTP 200 -> verified, porém provesNoPersistence false
      const emptyOkHttpCollector = new EvidenceCollector({
        project: "api",
        testTitle: "6b2. banco vazio com http 200",
        specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
        outputRootDir,
      });
      emptyOkHttpCollector.recordHttpExchange({
        source: "api_fixture",
        request: {
          method: "GET",
          path: "/orders",
          headers: { accept: "application/json" },
          body: null,
        },
        response: {
          status: 200,
          headers: { "content-type": "application/json" },
          body: { orders: [] },
        },
      });
      const emptyOkHttpResult = emptyOkHttpCollector.finalize({ status: "passed", durationMs: 10, db });
      const emptyOkHttpFile = readJson<DbVerificationArtifact>(
        join(emptyOkHttpResult.bundleDir, "db-verification.json"),
      );
      assert.equal(emptyOkHttpFile.verificationStatus, "verified");
      assert.deepEqual(emptyOkHttpFile.counts, { orders: 0, orderItems: 0 });
      assert.equal(emptyOkHttpFile.provesNoPersistence, false);

      // Caso C: banco real vazio com troca HTTP 422 -> verified e provesNoPersistence true
      const emptyErrHttpCollector = new EvidenceCollector({
        project: "api",
        testTitle: "6c. banco vazio com http 422",
        specFile: join(process.cwd(), "tests", "playwright", "orders-api-db.spec.ts"),
        outputRootDir,
      });
      emptyErrHttpCollector.recordHttpExchange({
        source: "api_fixture",
        request: {
          method: "POST",
          path: "/orders",
          headers: { "content-type": "application/json" },
          body: { couponCode: "DESC10" },
        },
        response: {
          status: 422,
          headers: { "content-type": "application/json" },
          body: { error: { code: "COUPON_MIN_SUBTOTAL_NOT_MET", message: "Subtotal insuficiente." } },
        },
      });
      const emptyErrHttpResult = emptyErrHttpCollector.finalize({ status: "passed", durationMs: 10, db });
      const emptyErrHttpIndex = readJson<EvidenceIndexArtifact>(
        join(emptyErrHttpResult.bundleDir, "evidence.json"),
      );
      const emptyErrHttpFile = readJson<DbVerificationArtifact>(
        join(emptyErrHttpResult.bundleDir, "db-verification.json"),
      );
      assert.equal(emptyErrHttpFile.verificationStatus, "verified");
      assert.deepEqual(emptyErrHttpFile.counts, { orders: 0, orderItems: 0 });
      assert.equal(emptyErrHttpFile.provesNoPersistence, true);
      assert.equal(emptyErrHttpIndex.dbVerificationStatus, "verified");
      assert.deepEqual(emptyErrHttpIndex.dbCounts, { orders: 0, orderItems: 0 });
      assert.equal(emptyErrHttpIndex.provesNoPersistence, true);
    } finally {
      db.close();
    }
  });
});
