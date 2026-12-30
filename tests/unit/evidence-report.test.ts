import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  escapeHtml,
  generateEvidenceReport,
  isSafeBundleFileName,
  redactSensitiveValue,
  renderScenarioCard,
  scrubPersonalPaths,
} from "../../scripts/evidence-report.js";
import type {
  DbVerificationArtifact,
  EvidenceIndexArtifact,
  HttpExchangeRecord,
  ManifestArtifact,
} from "../playwright/evidence.js";

const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

const tempDirs: string[] = [];

function createTempDir(prefix = "pw-r1-report-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeJson(filePath: string, data: unknown): void {
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function writeBundle(
  evidenceDir: string,
  params: {
    project: "api" | "e2e";
    slug: string;
    index: EvidenceIndexArtifact;
    manifest: ManifestArtifact;
    httpExchanges: HttpExchangeRecord[];
    db: DbVerificationArtifact;
    screenshots?: Record<string, Buffer>;
  },
): string {
  const dir = join(evidenceDir, params.project, params.slug);
  mkdirSync(dir, { recursive: true });
  writeJson(join(dir, "evidence.json"), params.index);
  writeJson(join(dir, "manifest.json"), params.manifest);
  writeJson(join(dir, "http-exchanges.json"), params.httpExchanges);
  writeJson(join(dir, "db-verification.json"), params.db);
  if (params.screenshots) {
    for (const [name, buf] of Object.entries(params.screenshots)) {
      writeFileSync(join(dir, name), buf);
    }
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Fatia R1a/R2 — Relatório HTML estático de evidências (testes unitários 1–11)", () => {
  it("1. gera relatório completo com pacotes api e e2e em sucesso e links relativos ./<project>/<slug>/", () => {
    const evidenceDir = createTempDir("pw-r1-full-");

    writeBundle(evidenceDir, {
      project: "api",
      slug: "1-sem-cupom",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: "1. sem_cupom API",
        slug: "1-sem-cupom",
        status: "passed",
        durationMs: 120,
        scenarios: [
          { name: "pw-sem-cupom", variant: "sem_cupom", seed: "seed-1", referenceDate: "2026-12-30" },
        ],
        manifestStatus: "resolved",
        httpExchangeCount: 1,
        dbVerificationStatus: "verified",
        dbCounts: { orders: 1, orderItems: 1 },
        provesNoPersistence: false,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: {
        status: "resolved",
        manifests: [
          {
            scenarioName: "pw-sem-cupom",
            variant: "sem_cupom",
            seed: "seed-1",
            referenceDate: "2026-12-30",
            roundingPolicy: { formula: "Math.round", status: "placeholder" },
            choices: {
              customerId: "cust-padrao",
              customerName: "Cliente Sintético Padrão",
              paymentMethod: "pix",
              paymentMethodSource: "default",
              couponCode: null,
              items: [{ productId: "prod-camiseta", requestedQuantity: 2, requestedUnitPriceCents: null }],
            },
            resolvedItems: [
              {
                productId: "prod-camiseta",
                productName: "Camiseta Sintética",
                quantity: 2,
                unitPriceCents: 5000,
                lineTotalCents: 10000,
                randomizedFields: [],
                appliedOverrides: [],
              },
            ],
            subtotalCents: 10000,
            discountCents: 0,
            discountMeta: null,
            totalCents: 10000,
            placeholders: [],
          },
        ],
      },
      httpExchanges: [
        {
          sequence: 1,
          source: "api_fixture",
          request: {
            method: "POST",
            path: "/orders",
            headers: { "content-type": "application/json", accept: "application/json" },
            body: { customerId: "cust-padrao" },
          },
          response: {
            status: 201,
            headers: { "content-type": "application/json; charset=utf-8" },
            body: { id: "ord_1", totalCents: 10000 },
          },
        },
      ],
      db: {
        verificationStatus: "verified",
        counts: { orders: 1, orderItems: 1 },
        provesNoPersistence: false,
        orders: [
          {
            id: "ord_1",
            customer_id: "cust-padrao",
            payment_method: "pix",
            coupon_code: null,
            status: "CREATED",
            subtotal_cents: 10000,
            discount_cents: 0,
            total_cents: 10000,
            discount_percent: null,
            discount_cap_cents: null,
            discount_min_subtotal_cents: null,
            discount_raw_cents: null,
            discount_cap_applied: null,
            rounding_policy: "Math.round",
            reference_date: "2026-12-30",
            created_at: "2026-12-30T12:00:00.000Z",
          },
        ],
        orderItems: [
          {
            order_id: "ord_1",
            product_id: "prod-camiseta",
            product_name: "Camiseta Sintética",
            quantity: 2,
            unit_price_cents: 5000,
            line_total_cents: 10000,
          },
        ],
      },
    });

    writeBundle(evidenceDir, {
      project: "e2e",
      slug: "2-cupom-valido-e2e",
      index: {
        schemaVersion: "1.0",
        project: "e2e",
        specFile: "tests/e2e/orders-ui.spec.ts",
        testTitle: "2. cupom_valido E2E",
        slug: "2-cupom-valido-e2e",
        status: "passed",
        durationMs: 380,
        scenarios: [
          { name: "pw-cupom-valido", variant: "cupom_valido", seed: "seed-2", referenceDate: "2026-12-30" },
        ],
        manifestStatus: "resolved",
        httpExchangeCount: 1,
        dbVerificationStatus: "verified",
        dbCounts: { orders: 1, orderItems: 1 },
        provesNoPersistence: false,
        files: [
          "evidence.json",
          "manifest.json",
          "http-exchanges.json",
          "db-verification.json",
          "ui-final.png",
        ],
      },
      manifest: {
        status: "resolved",
        manifests: [
          {
            scenarioName: "pw-cupom-valido",
            variant: "cupom_valido",
            seed: "seed-2",
            referenceDate: "2026-12-30",
            roundingPolicy: { formula: "Math.round", status: "placeholder" },
            choices: {
              customerId: "cust-padrao",
              customerName: "Cliente Sintético Padrão",
              paymentMethod: "cartao",
              paymentMethodSource: "declared",
              couponCode: "DESC10",
              items: [{ productId: "prod-camiseta", requestedQuantity: 2, requestedUnitPriceCents: 3333 }],
            },
            resolvedItems: [
              {
                productId: "prod-camiseta",
                productName: "Camiseta Sintética",
                quantity: 2,
                unitPriceCents: 3333,
                lineTotalCents: 6666,
                randomizedFields: [],
                appliedOverrides: [],
              },
            ],
            subtotalCents: 6666,
            discountCents: 667,
            discountMeta: {
              couponCode: "DESC10",
              percent: 10,
              capCents: 5000,
              minSubtotalCents: 5000,
              rawDiscountCents: 667,
              capApplied: false,
            },
            totalCents: 5999,
            placeholders: [],
          },
        ],
      },
      httpExchanges: [
        {
          sequence: 1,
          source: "browser_ui",
          request: {
            method: "POST",
            path: "/orders",
            headers: { "content-type": "application/json" },
            body: { customerId: "cust-padrao", couponCode: "DESC10" },
          },
          response: {
            status: 201,
            headers: { "content-type": "application/json; charset=utf-8" },
            body: { id: "ord_2", discountCents: 667, totalCents: 5999 },
          },
        },
      ],
      db: {
        verificationStatus: "verified",
        counts: { orders: 1, orderItems: 1 },
        provesNoPersistence: false,
        orders: [
          {
            id: "ord_2",
            customer_id: "cust-padrao",
            payment_method: "cartao",
            coupon_code: "DESC10",
            status: "CREATED",
            subtotal_cents: 6666,
            discount_cents: 667,
            total_cents: 5999,
            discount_percent: 10,
            discount_cap_cents: 5000,
            discount_min_subtotal_cents: 5000,
            discount_raw_cents: 667,
            discount_cap_applied: 0,
            rounding_policy: "Math.round",
            reference_date: "2026-12-30",
            created_at: "2026-12-30T12:00:00.000Z",
          },
        ],
        orderItems: [
          {
            order_id: "ord_2",
            product_id: "prod-camiseta",
            product_name: "Camiseta Sintética",
            quantity: 2,
            unit_price_cents: 3333,
            line_total_cents: 6666,
          },
        ],
      },
      screenshots: {
        "ui-final.png": VALID_PNG,
      },
    });

    const result = generateEvidenceReport({
      evidenceDir,
      generatedAt: "2026-12-30T12:00:00.000Z",
    });

    assert.equal(result.outputFilePath, join(evidenceDir, "index.html"));
    assert.equal(result.summary.validBundles, 2);
    assert.equal(result.summary.invalidBundles, 0);
    assert.equal(result.summary.byProject.api, 1);
    assert.equal(result.summary.byProject.e2e, 1);
    assert.equal(result.summary.byStatus.passed, 2);
    assert.equal(result.summary.totalDurationMs, 500);
    assert.equal(result.summary.dbVerifiedCount, 2);
    assert.equal(result.summary.dbNotQueriedCount, 0);
    assert.equal(result.summary.provesNoPersistenceCount, 0);

    const html = readFileSync(result.outputFilePath, "utf8");
    assert.match(html, /<!doctype html>/i);
    assert.equal(/<script\b/i.test(html), false, "HTML estático não deve conter <script>");
    assert.match(html, /1\. sem_cupom API/);
    assert.match(html, /2\. cupom_valido E2E/);
    assert.match(html, /pw-sem-cupom/);
    assert.match(html, /DESC10/);
    assert.match(html, /500\s*ms/);
    assert.match(html, /Não aplicável.*sem navegador/i);
    assert.match(html, /href="\.\/api\/1-sem-cupom\/evidence\.json"/);
    assert.match(html, /href="\.\/api\/1-sem-cupom\/manifest\.json"/);
    assert.match(html, /href="\.\/api\/1-sem-cupom\/http-exchanges\.json"/);
    assert.match(html, /href="\.\/api\/1-sem-cupom\/db-verification\.json"/);
    assert.match(html, /src="\.\/e2e\/2-cupom-valido-e2e\/ui-final\.png"/);
    assert.match(html, /href="\.\/e2e\/2-cupom-valido-e2e\/ui-final\.png"/);
    assert.equal(/<img[^>]*1-sem-cupom/i.test(html), false, "projeto api não deve renderizar <img>");
  });

  it("2. cenário negativo aprovado exibe múltiplos subcasos do resolver, HTTP de erro e provesNoPersistence: true", () => {
    const evidenceDir = createTempDir("pw-r1-neg-");

    writeBundle(evidenceDir, {
      project: "api",
      slug: "5-cupom-invalido",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: "5. cupom_invalido",
        slug: "5-cupom-invalido",
        status: "passed",
        durationMs: 95,
        scenarios: [
          { name: "pw-cupom-inexistente", variant: "cupom_invalido", seed: "s1", referenceDate: "2026-12-30" },
          { name: "pw-cupom-expirado", variant: "cupom_invalido", seed: "s2", referenceDate: "2026-12-30" },
        ],
        manifestStatus: "rejected_by_resolver",
        httpExchangeCount: 2,
        dbVerificationStatus: "verified",
        dbCounts: { orders: 0, orderItems: 0 },
        provesNoPersistence: true,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: {
        status: "rejected_by_resolver",
        entries: [
          {
            scenario: {
              name: "pw-cupom-inexistente",
              variant: "cupom_invalido",
              customerId: "cust-padrao",
              items: [{ productId: "prod-tenis", quantity: 1 }],
              couponCode: "NAOEXISTE",
              seed: "s1",
            },
            error: { code: "COUPON_NOT_FOUND", message: "Cupom inexistente." },
          },
          {
            scenario: {
              name: "pw-cupom-expirado",
              variant: "cupom_invalido",
              customerId: "cust-padrao",
              items: [{ productId: "prod-tenis", quantity: 1 }],
              couponCode: "EXPIRADO10",
              seed: "s2",
            },
            error: { code: "COUPON_EXPIRED", message: "Cupom expirado." },
          },
        ],
      },
      httpExchanges: [
        {
          sequence: 1,
          source: "api_fixture",
          request: { method: "POST", path: "/orders", headers: {}, body: { couponCode: "NAOEXISTE" } },
          response: { status: 404, headers: {}, body: { error: { code: "COUPON_NOT_FOUND", message: "Cupom inexistente." } } },
        },
        {
          sequence: 2,
          source: "api_fixture",
          request: { method: "POST", path: "/orders", headers: {}, body: { couponCode: "EXPIRADO10" } },
          response: { status: 422, headers: {}, body: { error: { code: "COUPON_EXPIRED", message: "Cupom expirado." } } },
        },
      ],
      db: {
        verificationStatus: "verified",
        counts: { orders: 0, orderItems: 0 },
        provesNoPersistence: true,
        orders: [],
        orderItems: [],
      },
    });

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    assert.equal(result.summary.provesNoPersistenceCount, 1);

    const html = result.html;
    assert.match(html, /Passou \(cenário negativo\)/);
    assert.match(html, /COUPON_NOT_FOUND/);
    assert.match(html, /COUPON_EXPIRED/);
    assert.match(html, /404/);
    assert.match(html, /422/);
    assert.match(html, /Ausência de persistência comprovada/);
  });

  it("3. falha real de teste e estado not_queried preservam null literal sem virar false ou 0", () => {
    const evidenceDir = createTempDir("pw-r1-fail-");

    writeBundle(evidenceDir, {
      project: "e2e",
      slug: "falha-controlada",
      index: {
        schemaVersion: "1.0",
        project: "e2e",
        specFile: "tests/evidence/controlled-failure.spec.ts",
        testTitle: "Falha controlada sem consulta ao banco",
        slug: "falha-controlada",
        status: "failed",
        durationMs: 410,
        scenarios: [],
        manifestStatus: "not_applicable",
        httpExchangeCount: 0,
        dbVerificationStatus: "not_queried",
        dbCounts: null,
        provesNoPersistence: null,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: {
        status: "not_applicable",
        reason: "Falhou antes da resolução.",
      },
      httpExchanges: [],
      db: {
        verificationStatus: "not_queried",
        counts: null,
        provesNoPersistence: null,
        orders: [],
        orderItems: [],
      },
    });

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    assert.equal(result.summary.byStatus.failed, 1);
    assert.equal(result.summary.dbNotQueriedCount, 1);
    assert.equal(result.summary.provesNoPersistenceCount, 0);

    const html = result.html;
    assert.match(html, /Falhou \(failed\)/);
    assert.match(html, /badge-failed/);
    assert.match(html, /not_queried/);
    assert.match(html, /counts: null/);
    assert.match(html, /provesNoPersistence.*<code>null<\/code>/s);
    assert.match(html, /Falhou antes da resolução\./);
  });

  it("4. diretório de evidências ausente ou vazio gera HTML válido com contadores zerados sem vazar caminho", () => {
    const missingParent = createTempDir("pw-r1-missing-");
    const missingDir = join(missingParent, "nao-existe");
    const missingResult = generateEvidenceReport({
      evidenceDir: missingDir,
      generatedAt: "2026-12-30T12:00:00.000Z",
    });

    assert.equal(missingResult.summary.validBundles, 0);
    assert.equal(missingResult.summary.invalidBundles, 0);
    assert.ok(missingResult.warnings.length > 0);
    assert.match(missingResult.html, /Nenhum pacote de evidência encontrado/);
    assert.equal(missingResult.html.includes(missingDir), false);
    assert.equal(missingResult.html.includes(tmpdir()), false);

    const emptyDir = createTempDir("pw-r1-empty-");
    const emptyResult = generateEvidenceReport({
      evidenceDir: emptyDir,
      generatedAt: "2026-12-30T12:00:00.000Z",
    });
    assert.equal(emptyResult.summary.validBundles, 0);
    assert.match(emptyResult.html, /Nenhum pacote de evidência encontrado/);
  });

  it("5. pacote incompleto e JSON corrompido entram em invalidBundles sem abortar pacotes válidos", () => {
    const evidenceDir = createTempDir("pw-r1-invalid-");

    // Pacote válido
    writeBundle(evidenceDir, {
      project: "api",
      slug: "ok",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: "Pacote válido",
        slug: "ok",
        status: "passed",
        durationMs: 10,
        scenarios: [],
        manifestStatus: "not_applicable",
        httpExchangeCount: 0,
        dbVerificationStatus: "not_queried",
        dbCounts: null,
        provesNoPersistence: null,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: { status: "not_applicable", reason: "ok" },
      httpExchanges: [],
      db: { verificationStatus: "not_queried", counts: null, provesNoPersistence: null, orders: [], orderItems: [] },
    });

    // Pacote incompleto (sem manifest.json e db-verification.json)
    const incompleteDir = join(evidenceDir, "api", "incompleto");
    mkdirSync(incompleteDir, { recursive: true });
    writeJson(join(incompleteDir, "evidence.json"), {});
    writeJson(join(incompleteDir, "http-exchanges.json"), []);

    // Pacote com JSON corrompido
    const corruptDir = join(evidenceDir, "e2e", "corrompido");
    mkdirSync(corruptDir, { recursive: true });
    writeFileSync(join(corruptDir, "evidence.json"), "{invalido", "utf8");
    writeJson(join(corruptDir, "manifest.json"), { status: "not_applicable", reason: "x" });
    writeJson(join(corruptDir, "http-exchanges.json"), []);
    writeJson(join(corruptDir, "db-verification.json"), {
      verificationStatus: "not_queried",
      counts: null,
      provesNoPersistence: null,
      orders: [],
      orderItems: [],
    });

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    assert.equal(result.summary.validBundles, 1);
    assert.equal(result.summary.invalidBundles, 2);
    assert.match(result.html, /Pacote válido/);
    assert.match(htmlOrThrow(result.html), /Pacotes incompletos ou com erro/);
    assert.match(result.html, /api\/incompleto/);
    assert.match(result.html, /manifest\.json/);
    assert.match(result.html, /db-verification\.json/);
    assert.match(result.html, /e2e\/corrompido/);
    assert.equal(result.html.includes(evidenceDir), false);
  });

  it("6. screenshot ausente, PNG inválido e tentativa de path traversal não geram img quebrado nem link inseguro", () => {
    const evidenceDir = createTempDir("pw-r1-img-");

    assert.equal(isSafeBundleFileName("ui-final.png"), true);
    assert.equal(isSafeBundleFileName("../segredo.png"), false);
    assert.equal(isSafeBundleFileName("sub/ui-final.png"), false);
    assert.equal(isSafeBundleFileName("sub\\ui-final.png"), false);

    writeBundle(evidenceDir, {
      project: "e2e",
      slug: "img-problemas",
      index: {
        schemaVersion: "1.0",
        project: "e2e",
        specFile: "tests/e2e/orders-ui.spec.ts",
        testTitle: "Problemas de imagem",
        slug: "img-problemas",
        status: "passed",
        durationMs: 50,
        scenarios: [],
        manifestStatus: "not_applicable",
        httpExchangeCount: 0,
        dbVerificationStatus: "not_queried",
        dbCounts: null,
        provesNoPersistence: null,
        files: [
          "evidence.json",
          "manifest.json",
          "http-exchanges.json",
          "db-verification.json",
          "ui-ausente.png",
          "ui-invalido.png",
          "../segredo.png",
        ],
      },
      manifest: { status: "not_applicable", reason: "teste de imagens" },
      httpExchanges: [],
      db: { verificationStatus: "not_queried", counts: null, provesNoPersistence: null, orders: [], orderItems: [] },
      screenshots: {
        "ui-invalido.png": Buffer.from("nao-eh-png-valido", "utf8"),
      },
    });

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    const html = result.html;

    assert.equal(/<img\b/i.test(html), false, "não deve renderizar <img> para screenshot ausente/inválida/traversal");
    assert.equal(html.includes('href="../segredo.png"'), false);
    assert.equal(html.includes("segredo.png\""), false);
    assert.match(html, /Screenshot ausente/);
    assert.match(html, /Arquivo PNG inválido/);
    assert.match(html, /Arquivo ignorado por nome inseguro/);
  });

  it("7. defesa em profundidade: reaplica allowlist de headers, redige segredos e remove caminhos pessoais", () => {
    const evidenceDir = createTempDir("pw-r1-sec-");
    const fakePersonalWin = ["C:", "Users", "pessoa", "projeto", "db.sqlite"].join("\\");
    const fakePersonalPosix = "/home/pessoa/projeto/db.sqlite";

    assert.equal(scrubPersonalPaths(`erro em ${process.cwd()} e ${tmpdir()} e ${homedir()}`).includes(tmpdir()), false);
    assert.deepEqual(
      redactSensitiveValue({
        password: "senha-sintetica",
        nested: { apiKey: "chave-sintetica", note: "Bearer token-sintetico-123" },
        normal: "ok",
      }),
      {
        password: "[REDACTED]",
        nested: { apiKey: "[REDACTED]", note: "[REDACTED]" },
        normal: "ok",
      },
    );

    writeBundle(evidenceDir, {
      project: "api",
      slug: "sec-check",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: "Checagem de segurança sintética",
        slug: "sec-check",
        status: "passed",
        durationMs: 20,
        scenarios: [],
        manifestStatus: "not_applicable",
        httpExchangeCount: 1,
        dbVerificationStatus: "not_queried",
        dbCounts: null,
        provesNoPersistence: null,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: {
        status: "not_applicable",
        reason: `Sem caminho: ${fakePersonalWin} | ${fakePersonalPosix} | ${process.cwd()}`,
      },
      httpExchanges: [
        {
          sequence: 1,
          source: "api_fixture",
          request: {
            method: "POST",
            path: "/orders",
            headers: {
              Authorization: "Bearer segredo-header-sintetico",
              Cookie: "session=cookie-sintetico",
              "Set-Cookie": "sid=setcookie-sintetico",
              "X-Api-Key": "apikey-sintetica",
              Accept: "application/json",
              "Content-Type": "application/json",
            },
            body: {
              password: "minha-senha-sintetica",
              token: "meu-token-sintetico",
              authHeader: "Bearer outro-token-sintetico",
              customerId: "cust-padrao",
            },
          },
          response: {
            status: 400,
            headers: {
              "Set-Cookie": "resp-cookie-sintetico",
              "Content-Type": "application/json",
            },
            body: {
              error: {
                code: "UNKNOWN_FIELD",
                message: `Falha com Bearer msg-token-sintetico em ${tmpdir()} e ${homedir()}`,
              },
            },
          },
        },
      ],
      db: { verificationStatus: "not_queried", counts: null, provesNoPersistence: null, orders: [], orderItems: [] },
    });

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    const html = result.html;

    const forbiddenValues = [
      "segredo-header-sintetico",
      "cookie-sintetico",
      "setcookie-sintetico",
      "apikey-sintetica",
      "resp-cookie-sintetico",
      "minha-senha-sintetica",
      "meu-token-sintetico",
      "outro-token-sintetico",
      "msg-token-sintetico",
      fakePersonalWin,
      fakePersonalPosix,
      process.cwd(),
      process.cwd().replace(/\\/g, "/"),
      tmpdir(),
      tmpdir().replace(/\\/g, "/"),
      homedir(),
      homedir().replace(/\\/g, "/"),
    ];

    for (const secret of forbiddenValues) {
      assert.equal(html.includes(secret), false, `valor sensível ou caminho vazou no HTML: ${secret}`);
    }

    assert.match(html, /\[REDACTED\]/);
    assert.match(html, /accept/);
    assert.match(html, /content-type/);
    assert.match(html, /cust-padrao/);
  });

  it("8. escapa HTML (anti-XSS) em título, erro e body", () => {
    const evidenceDir = createTempDir("pw-r1-xss-");
    const xss = `<script>alert("xss&1")</script>`;

    assert.equal(
      escapeHtml(`<tag attr="a" single='b'>&`),
      "&lt;tag attr=&quot;a&quot; single=&#39;b&#39;&gt;&amp;",
    );

    writeBundle(evidenceDir, {
      project: "api",
      slug: "xss-check",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: `Teste ${xss}`,
        slug: "xss-check",
        status: "passed",
        durationMs: 5,
        scenarios: [],
        manifestStatus: "not_applicable",
        httpExchangeCount: 1,
        dbVerificationStatus: "not_queried",
        dbCounts: null,
        provesNoPersistence: null,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: { status: "not_applicable", reason: xss },
      httpExchanges: [
        {
          sequence: 1,
          source: "api_fixture",
          request: { method: "POST", path: "/orders", headers: {}, body: { note: xss } },
          response: { status: 400, headers: {}, body: { error: { code: "BAD", message: xss } } },
        },
      ],
      db: { verificationStatus: "not_queried", counts: null, provesNoPersistence: null, orders: [], orderItems: [] },
    });

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    assert.equal(result.html.includes("<script>"), false);
    assert.equal(/<script\b/i.test(result.html), false);
    assert.match(result.html, /&lt;script&gt;alert\(&quot;xss&amp;1&quot;\)&lt;\/script&gt;/);
  });

  it("9. M1: inclui CSP restritivo e escapa/coage campos numéricos e de status com HTML malicioso", () => {
    const xssScript = `<script>alert(1)</script>`;
    const xssImg = `<img src=x onerror=alert(2)>`;
    const xssSvg = `<svg onload=alert(3)>`;

    // Primeiro verifica a meta tag CSP no relatório gerado normalmente
    const evidenceDir = createTempDir("pw-r2-m1-");
    writeBundle(evidenceDir, {
      project: "api",
      slug: "m1-csp",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: "Teste CSP e coerção",
        slug: "m1-csp",
        status: "passed",
        durationMs: 12,
        scenarios: [],
        manifestStatus: "not_applicable",
        httpExchangeCount: 0,
        dbVerificationStatus: "not_queried",
        dbCounts: null,
        provesNoPersistence: null,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: { status: "not_applicable", reason: "ok" },
      httpExchanges: [],
      db: { verificationStatus: "not_queried", counts: null, provesNoPersistence: null, orders: [], orderItems: [] },
    });

    // Pacote adulterado com strings HTML em status, totais, quantidade e preços
    const tamperedDir = join(evidenceDir, "api", "m1-tampered");
    mkdirSync(tamperedDir, { recursive: true });
    writeJson(join(tamperedDir, "evidence.json"), {
      schemaVersion: "1.0",
      project: "api",
      specFile: "tests/playwright/orders-api-db.spec.ts",
      testTitle: "Pacote adulterado",
      slug: "m1-tampered",
      status: xssScript,
      durationMs: xssImg,
      scenarios: [],
      manifestStatus: "resolved",
      httpExchangeCount: 1,
      dbVerificationStatus: "verified",
      dbCounts: { orders: xssScript, orderItems: xssSvg },
      provesNoPersistence: false,
      files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
    });
    writeJson(join(tamperedDir, "manifest.json"), {
      status: "resolved",
      manifests: [
        {
          scenarioName: "tampered",
          variant: "cupom_valido",
          seed: 1,
          referenceDate: "2026-12-30",
          roundingPolicy: { formula: "Math.round", status: "placeholder" },
          choices: {
            customerId: "cust-padrao",
            customerName: "Cliente",
            paymentMethod: "pix",
            paymentMethodSource: "default",
            couponCode: null,
            items: [],
          },
          resolvedItems: [],
          subtotalCents: xssScript,
          discountCents: xssImg,
          discountMeta: null,
          totalCents: xssSvg,
          placeholders: [],
        },
      ],
    });
    writeJson(join(tamperedDir, "http-exchanges.json"), [
      {
        sequence: xssScript,
        source: "api_fixture",
        request: { method: "POST", path: "/orders", headers: {}, body: {} },
        response: { status: xssImg, headers: {}, body: {} },
      },
    ]);
    writeJson(join(tamperedDir, "db-verification.json"), {
      verificationStatus: "verified",
      counts: { orders: xssScript, orderItems: xssSvg },
      provesNoPersistence: false,
      orders: [
        {
          id: "ord_t",
          customer_id: "cust-padrao",
          payment_method: "pix",
          coupon_code: null,
          status: xssScript,
          subtotal_cents: xssScript,
          discount_cents: xssImg,
          total_cents: xssSvg,
          discount_percent: null,
          discount_cap_cents: null,
          discount_min_subtotal_cents: null,
          discount_raw_cents: null,
          discount_cap_applied: null,
          rounding_policy: "Math.round",
          reference_date: "2026-12-30",
          created_at: "2026-12-30T12:00:00.000Z",
        },
      ],
      orderItems: [
        {
          order_id: "ord_t",
          product_id: "prod-camiseta",
          product_name: "Camiseta",
          quantity: xssScript,
          unit_price_cents: xssImg,
          line_total_cents: xssSvg,
        },
      ],
    });

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    assert.equal(result.summary.validBundles, 1);
    assert.equal(result.summary.invalidBundles, 1);
    assert.match(
      result.html,
      /<meta\s+http-equiv="Content-Security-Policy"\s+content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none';"\s*\/>/i,
    );
    assert.equal(/<script\b/i.test(result.html), false);
    assert.equal(/<img\b/i.test(result.html), false);
    assert.equal(/<svg\b/i.test(result.html), false);
    assert.equal(/\bonerror=/i.test(result.html), false);
    assert.equal(/\bonload=/i.test(result.html), false);

    // Também testa renderScenarioCard diretamente caso campos numéricos/status adulterados cheguem ao renderizador
    const poisonedCard = renderScenarioCard({
      project: "api",
      slug: "m1-card",
      bundleRelDir: "api/m1-card",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: "Card adulterado",
        slug: "m1-card",
        status: xssScript as unknown as "failed",
        durationMs: xssImg as unknown as number,
        scenarios: [],
        manifestStatus: "resolved",
        httpExchangeCount: 1,
        dbVerificationStatus: "verified",
        dbCounts: {
          orders: xssScript as unknown as number,
          orderItems: xssSvg as unknown as number,
        },
        provesNoPersistence: false,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: {
        status: "resolved",
        manifests: [
          {
            scenarioName: "poison",
            variant: "sem_cupom",
            seed: 1,
            referenceDate: "2026-12-30",
            roundingPolicy: { formula: "Math.round", status: "placeholder" },
            choices: {
              customerId: "cust-padrao",
              customerName: "Cliente",
              paymentMethod: "pix",
              paymentMethodSource: "default",
              couponCode: null,
              items: [],
            },
            resolvedItems: [],
            subtotalCents: xssScript as unknown as number,
            discountCents: xssImg as unknown as number,
            discountMeta: null,
            totalCents: xssSvg as unknown as number,
            placeholders: [],
          },
        ],
      },
      httpExchanges: [
        {
          sequence: xssScript as unknown as number,
          source: "api_fixture",
          request: { method: "POST", path: "/orders", headers: {}, body: {} },
          response: { status: xssImg as unknown as number, headers: {}, body: {} },
        },
      ],
      db: {
        verificationStatus: "verified",
        counts: {
          orders: xssScript as unknown as number,
          orderItems: xssSvg as unknown as number,
        },
        provesNoPersistence: false,
        orders: [
          {
            id: "ord_p",
            customer_id: "cust-padrao",
            payment_method: "pix",
            coupon_code: null,
            status: xssScript,
            subtotal_cents: xssScript as unknown as number,
            discount_cents: xssImg as unknown as number,
            total_cents: xssSvg as unknown as number,
            discount_percent: null,
            discount_cap_cents: null,
            discount_min_subtotal_cents: null,
            discount_raw_cents: null,
            discount_cap_applied: null,
            rounding_policy: "Math.round",
            reference_date: "2026-12-30",
            created_at: "2026-12-30T12:00:00.000Z",
          },
        ],
        orderItems: [
          {
            order_id: "ord_p",
            product_id: "prod-camiseta",
            product_name: "Camiseta",
            quantity: xssScript as unknown as number,
            unit_price_cents: xssImg as unknown as number,
            line_total_cents: xssSvg as unknown as number,
          },
        ],
      },
      validScreenshots: [],
      screenshotIssues: [],
      rejectedFiles: [],
    });

    assert.equal(/<script\b/i.test(poisonedCard), false);
    assert.equal(/<img\b/i.test(poisonedCard), false);
    assert.equal(/<svg\b/i.test(poisonedCard), false);
    assert.equal(/<[^>]*\bonerror=/i.test(poisonedCard), false);
    assert.equal(/<[^>]*\bonload=/i.test(poisonedCard), false);
    assert.match(poisonedCard, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(poisonedCard, /&lt;img src=x onerror=alert\(2\)&gt;/);
    assert.match(poisonedCard, /&lt;svg onload=alert\(3\)&gt;/);
  });

  it("10. M2: pacotes com JSON válido no topo e formato interno inválido vão para invalidBundles sem derrubar válidos", () => {
    const evidenceDir = createTempDir("pw-r2-m2-");

    // 1 pacote válido
    writeBundle(evidenceDir, {
      project: "api",
      slug: "valido",
      index: {
        schemaVersion: "1.0",
        project: "api",
        specFile: "tests/playwright/orders-api-db.spec.ts",
        testTitle: "Pacote válido M2",
        slug: "valido",
        status: "passed",
        durationMs: 15,
        scenarios: [],
        manifestStatus: "not_applicable",
        httpExchangeCount: 0,
        dbVerificationStatus: "not_queried",
        dbCounts: null,
        provesNoPersistence: null,
        files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
      },
      manifest: { status: "not_applicable", reason: "ok" },
      httpExchanges: [],
      db: { verificationStatus: "not_queried", counts: null, provesNoPersistence: null, orders: [], orderItems: [] },
    });

    const baseIndex = (slug: string) => ({
      schemaVersion: "1.0",
      project: "api",
      specFile: "tests/playwright/orders-api-db.spec.ts",
      testTitle: `Inválido ${slug}`,
      slug,
      status: "passed",
      durationMs: 10,
      scenarios: [],
      manifestStatus: "resolved",
      httpExchangeCount: 1,
      dbVerificationStatus: "not_queried",
      dbCounts: null,
      provesNoPersistence: null,
      files: ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"],
    });
    const baseDb = { verificationStatus: "not_queried", counts: null, provesNoPersistence: null, orders: [], orderItems: [] };

    // Inválido 1: manifesto resolved sem choices
    const dir1 = join(evidenceDir, "api", "sem-choices");
    mkdirSync(dir1, { recursive: true });
    writeJson(join(dir1, "evidence.json"), baseIndex("sem-choices"));
    writeJson(join(dir1, "manifest.json"), {
      status: "resolved",
      manifests: [
        {
          scenarioName: "x",
          variant: "sem_cupom",
          seed: 1,
          referenceDate: "2026-12-30",
          subtotalCents: 100,
          discountCents: 0,
          totalCents: 100,
          discountMeta: null,
          placeholders: [],
        },
      ],
    });
    writeJson(join(dir1, "http-exchanges.json"), []);
    writeJson(join(dir1, "db-verification.json"), baseDb);

    // Inválido 2: manifesto resolved com placeholders inválido
    const dir2 = join(evidenceDir, "api", "placeholders-invalidos");
    mkdirSync(dir2, { recursive: true });
    writeJson(join(dir2, "evidence.json"), baseIndex("placeholders-invalidos"));
    writeJson(join(dir2, "manifest.json"), {
      status: "resolved",
      manifests: [
        {
          scenarioName: "x",
          variant: "sem_cupom",
          seed: 1,
          referenceDate: "2026-12-30",
          choices: {
            customerId: "cust-padrao",
            customerName: "Cliente",
            paymentMethod: "pix",
            paymentMethodSource: "default",
            couponCode: null,
            items: [],
          },
          subtotalCents: 100,
          discountCents: 0,
          totalCents: 100,
          discountMeta: null,
          placeholders: "nao-eh-array",
        },
      ],
    });
    writeJson(join(dir2, "http-exchanges.json"), []);
    writeJson(join(dir2, "db-verification.json"), baseDb);

    // Inválido 3: rejected_by_resolver sem scenario/error tipados
    const dir3 = join(evidenceDir, "api", "rejeicao-invalida");
    mkdirSync(dir3, { recursive: true });
    writeJson(join(dir3, "evidence.json"), { ...baseIndex("rejeicao-invalida"), manifestStatus: "rejected_by_resolver" });
    writeJson(join(dir3, "manifest.json"), {
      status: "rejected_by_resolver",
      entries: [{ scenario: null, error: "erro-em-texto" }],
    });
    writeJson(join(dir3, "http-exchanges.json"), []);
    writeJson(join(dir3, "db-verification.json"), baseDb);

    // Inválido 4: HTTP sem request/response tipados
    const dir4 = join(evidenceDir, "e2e", "http-invalido");
    mkdirSync(dir4, { recursive: true });
    writeJson(join(dir4, "evidence.json"), { ...baseIndex("http-invalido"), project: "e2e" });
    writeJson(join(dir4, "manifest.json"), { status: "not_applicable", reason: "ok" });
    writeJson(join(dir4, "http-exchanges.json"), [
      {
        sequence: 1,
        source: "browser_ui",
        request: { method: 123, path: null, headers: ["invalido"] },
        response: { status: "200", headers: null },
      },
    ]);
    writeJson(join(dir4, "db-verification.json"), baseDb);

    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    assert.equal(result.summary.validBundles, 1);
    assert.equal(result.summary.invalidBundles, 4);
    assert.match(result.html, /Pacote válido M2/);
    assert.match(result.html, /api\/sem-choices/);
    assert.match(result.html, /api\/placeholders-invalidos/);
    assert.match(result.html, /api\/rejeicao-invalida/);
    assert.match(result.html, /e2e\/http-invalido/);
    assert.equal(result.html.includes(evidenceDir), false);
  });

  it("11. B1/B2/B4/B7: redação por substring segura preserva campos do domínio e rodapé documenta best effort", () => {
    const sample = {
      clientSecret: "segredo-1",
      jwt_secret: "segredo-2",
      access_token: "segredo-3",
      refreshToken: "segredo-4",
      private_key: "segredo-5",
      userCredentials: "segredo-6",
      session_id: "segredo-7",
      customApiKey: "segredo-8",
      bearerAuth: "segredo-9",
      couponCode: "DESC10",
      customerId: "cust-padrao",
      productId: "prod-camiseta",
      paymentMethod: "pix",
      subtotalCents: 10000,
      discountCents: 1000,
      totalCents: 9000,
      observacaoPlaceholder: "registro-sintetico",
    };

    const redacted = redactSensitiveValue(sample) as Record<string, unknown>;
    for (const secretKey of [
      "clientSecret",
      "jwt_secret",
      "access_token",
      "refreshToken",
      "private_key",
      "userCredentials",
      "session_id",
      "customApiKey",
      "bearerAuth",
    ]) {
      assert.equal(redacted[secretKey], "[REDACTED]", `esperava ${secretKey} redigida`);
    }

    assert.equal(redacted.couponCode, "DESC10");
    assert.equal(redacted.customerId, "cust-padrao");
    assert.equal(redacted.productId, "prod-camiseta");
    assert.equal(redacted.paymentMethod, "pix");
    assert.equal(redacted.subtotalCents, 10000);
    assert.equal(redacted.discountCents, 1000);
    assert.equal(redacted.totalCents, 9000);
    assert.equal(redacted.observacaoPlaceholder, "registro-sintetico");

    const evidenceDir = createTempDir("pw-r2-b1-");
    const result = generateEvidenceReport({ evidenceDir, generatedAt: "2026-12-30T12:00:00.000Z" });
    assert.match(result.html, /best effort/i);
    assert.match(result.html, /Nenhum pacote de evidência encontrado/);
  });
});

function htmlOrThrow(html: string): string {
  assert.ok(html.length > 0);
  return html;
}
