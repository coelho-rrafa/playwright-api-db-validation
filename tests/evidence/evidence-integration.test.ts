import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { generateEvidenceReport } from "../../scripts/evidence-report.js";
import type {
  DbVerificationArtifact,
  EvidenceIndexArtifact,
  HttpExchangeRecord,
  ManifestArtifact,
} from "../playwright/evidence.js";

interface LoadedBundle {
  dir: string;
  entries: string[];
  index: EvidenceIndexArtifact;
  manifest: ManifestArtifact;
  httpExchanges: HttpExchangeRecord[];
  db: DbVerificationArtifact;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readJson<T>(filePath: string): T {
  return JSON.parse(readFileSync(filePath, "utf8")) as T;
}

function loadBundles(projectDir: string): LoadedBundle[] {
  assert.ok(existsSync(projectDir), `diretório de evidências não encontrado: ${projectDir}`);
  const dirs = readdirSync(projectDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(projectDir, entry.name));

  return dirs.map((dir) => ({
    dir,
    entries: readdirSync(dir).sort(),
    index: readJson<EvidenceIndexArtifact>(join(dir, "evidence.json")),
    manifest: readJson<ManifestArtifact>(join(dir, "manifest.json")),
    httpExchanges: readJson<HttpExchangeRecord[]>(join(dir, "http-exchanges.json")),
    db: readJson<DbVerificationArtifact>(join(dir, "db-verification.json")),
  }));
}

function findBundleByPrefix(bundles: LoadedBundle[], prefix: string): LoadedBundle {
  const found = bundles.find((b) => b.index.testTitle.startsWith(prefix));
  assert.ok(
    found,
    `pacote com prefixo "${prefix}" não encontrado; títulos disponíveis: ${bundles.map((b) => b.index.testTitle).join(" | ")}`,
  );
  return found;
}

function assertValidPng(filePath: string): void {
  assert.ok(existsSync(filePath), `screenshot esperada não encontrada: ${filePath}`);
  const buf = readFileSync(filePath);
  assert.ok(buf.length > PNG_SIGNATURE.length, `screenshot vazia: ${filePath}`);
  assert.ok(buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE), `cabeçalho PNG inválido: ${filePath}`);
}

function assertNoPersonalPaths(bundle: LoadedBundle): void {
  const combined = ["evidence.json", "manifest.json", "http-exchanges.json", "db-verification.json"]
    .map((name) => readFileSync(join(bundle.dir, name), "utf8"))
    .join("\n");

  const forbidden = new Set<string>([
    process.cwd(),
    process.cwd().replace(/\\/g, "/"),
    tmpdir(),
    tmpdir().replace(/\\/g, "/"),
    homedir(),
    homedir().replace(/\\/g, "/"),
  ]);

  for (const token of forbidden) {
    assert.equal(
      combined.includes(token),
      false,
      `caminho absoluto pessoal encontrado em ${bundle.index.testTitle}: ${token}`,
    );
  }
}

interface FileFingerprint {
  exists: boolean;
  mtimeMs: number | null;
  size: number | null;
}

function captureFileFingerprint(filePath: string): FileFingerprint {
  if (!existsSync(filePath)) {
    return { exists: false, mtimeMs: null, size: null };
  }
  const stat = statSync(filePath);
  return {
    exists: true,
    mtimeMs: stat.mtimeMs,
    size: stat.size,
  };
}

let tmpRoot = "";
let evidenceDir = "";
let failEvidenceDir = "";
let htmlReportDir = "";
let mainHtmlReportPath = "";
let mainHtmlReportBefore: FileFingerprint = { exists: false, mtimeMs: null, size: null };
let apiBundles: LoadedBundle[] = [];
let e2eBundles: LoadedBundle[] = [];

describe("Fatia E1/E4 — Pacotes de evidência gerados pelo Playwright (testes integrados 6–10)", () => {
  before(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), "pw-e1-integration-"));
    evidenceDir = join(tmpRoot, "evidence");
    htmlReportDir = join(tmpRoot, "html-report");
    const artifactsDir = join(tmpRoot, "artifacts");
    const playwrightCli = resolve(process.cwd(), "node_modules", "@playwright", "test", "cli.js");

    mainHtmlReportPath = resolve(process.cwd(), "test-results", "playwright-report", "index.html");
    mainHtmlReportBefore = captureFileFingerprint(mainHtmlReportPath);

    execFileSync(
      process.execPath,
      [playwrightCli, "test", "--reporter=list", "--output", artifactsDir],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          EVIDENCE_OUTPUT_DIR: evidenceDir,
          PLAYWRIGHT_HTML_REPORT: htmlReportDir,
        },
        stdio: "pipe",
      },
    );

    apiBundles = loadBundles(join(evidenceDir, "api"));
    e2eBundles = loadBundles(join(evidenceDir, "e2e"));
  });

  after(() => {
    if (tmpRoot) {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("6. projeto api em sucesso gera os 4 JSONs, null real e nenhuma screenshot", () => {
    assert.equal(apiBundles.length, 8);

    const semCupom = findBundleByPrefix(apiBundles, "1. ");
    const cupomValido = findBundleByPrefix(apiBundles, "2. ");
    const listagem = findBundleByPrefix(apiBundles, "8. ");

    // Mesmo reutilizando scenarios.semCupom, Teste 1 e Teste 8 ficam em pastas distintas
    assert.notEqual(semCupom.dir, listagem.dir);

    for (const bundle of [semCupom, cupomValido]) {
      assert.equal(bundle.index.project, "api");
      assert.equal(bundle.index.status, "passed");
      assert.equal(bundle.index.manifestStatus, "resolved");
      assert.equal(bundle.manifest.status, "resolved");
      assert.deepEqual(bundle.entries, [
        "db-verification.json",
        "evidence.json",
        "http-exchanges.json",
        "manifest.json",
      ]);
      assert.equal(
        bundle.entries.some((name) => name.endsWith(".png")),
        false,
      );
      assert.equal(bundle.db.verificationStatus, "verified");
      assert.equal(bundle.index.dbVerificationStatus, "verified");
      assert.ok(bundle.db.counts);
      assert.equal(bundle.db.counts.orders, 1);
      assert.equal(bundle.db.provesNoPersistence, false);
      assert.ok(bundle.httpExchanges.every((ex) => ex.source === "api_fixture"));
      assert.equal(bundle.httpExchanges[0]?.request.method, "POST");
      assert.equal(bundle.httpExchanges[0]?.request.path, "/orders");
      assert.equal(bundle.httpExchanges[0]?.response.status, 201);
      assertNoPersonalPaths(bundle);
    }

    assert.equal(semCupom.httpExchanges[1]?.request.method, "GET");
    assert.equal(semCupom.httpExchanges[1]?.response.status, 200);
    assert.strictEqual(semCupom.db.orders[0]?.coupon_code, null);
    assert.equal(cupomValido.db.orders[0]?.coupon_code, "DESC10");
  });

  it("7. projeto api em erro prova rejeição do resolver, HTTP de erro e ausência de gravação", () => {
    const abaixoMinimo = findBundleByPrefix(apiBundles, "4. ");
    const cupomInvalido = findBundleByPrefix(apiBundles, "5. ");
    const fronteira = findBundleByPrefix(apiBundles, "7. ");

    assert.equal(abaixoMinimo.manifest.status, "rejected_by_resolver");
    if (abaixoMinimo.manifest.status === "rejected_by_resolver") {
      assert.deepEqual(
        abaixoMinimo.manifest.entries.map((e) => e.error.code),
        ["COUPON_MIN_SUBTOTAL_NOT_MET"],
      );
    }
    assert.equal(abaixoMinimo.httpExchanges[0]?.response.status, 422);

    assert.equal(cupomInvalido.manifest.status, "rejected_by_resolver");
    if (cupomInvalido.manifest.status === "rejected_by_resolver") {
      assert.deepEqual(
        cupomInvalido.manifest.entries.map((e) => e.error.code),
        ["COUPON_NOT_FOUND", "COUPON_EXPIRED"],
      );
    }
    assert.deepEqual(
      cupomInvalido.httpExchanges.map((ex) => ex.response.status),
      [404, 422],
    );

    assert.equal(fronteira.manifest.status, "not_applicable");
    if (fronteira.manifest.status === "not_applicable") {
      assert.ok(fronteira.manifest.reason.trim().length > 0);
    }
    assert.deepEqual(
      fronteira.httpExchanges.map((ex) => ex.response.status),
      [400, 400, 400, 400],
    );

    for (const bundle of [abaixoMinimo, cupomInvalido, fronteira]) {
      assert.equal(bundle.index.status, "passed");
      assert.equal(
        bundle.entries.some((name) => name.endsWith(".png")),
        false,
      );
      assert.equal(bundle.db.verificationStatus, "verified");
      assert.equal(bundle.index.dbVerificationStatus, "verified");
      assert.deepEqual(bundle.db.counts, { orders: 0, orderItems: 0 });
      assert.equal(bundle.db.provesNoPersistence, true);
      assert.deepEqual(bundle.db.orders, []);
      assert.deepEqual(bundle.db.orderItems, []);
      assertNoPersonalPaths(bundle);
    }
  });

  it("8. projeto e2e em sucesso captura apenas /orders* e inclui ui-final.png válido", () => {
    assert.equal(e2eBundles.length, 6);

    const semCupom = findBundleByPrefix(e2eBundles, "1. ");
    const cupomValido = findBundleByPrefix(e2eBundles, "2. ");

    for (const bundle of [semCupom, cupomValido]) {
      assert.equal(bundle.index.project, "e2e");
      assert.equal(bundle.index.status, "passed");
      assert.equal(bundle.manifest.status, "resolved");
      assert.equal(bundle.db.verificationStatus, "verified");
      assert.equal(bundle.index.dbVerificationStatus, "verified");
      assert.ok(bundle.db.counts);
      assert.equal(bundle.db.counts.orders, 1);
      assert.equal(bundle.db.provesNoPersistence, false);
      assert.ok(bundle.entries.includes("ui-final.png"));
      assertValidPng(join(bundle.dir, "ui-final.png"));

      // Todas as rotas capturadas no E2E devem ser exclusivamente /orders ou /orders/*
      assert.ok(bundle.httpExchanges.length >= 2);
      for (const ex of bundle.httpExchanges) {
        assert.ok(
          ex.request.path === "/orders" || ex.request.path.startsWith("/orders/"),
          `rota não esperada em http-exchanges.json: ${ex.request.path}`,
        );
      }

      const postExchange = bundle.httpExchanges.find((ex) => ex.request.method === "POST");
      const getExchange = bundle.httpExchanges.find((ex) => ex.request.method === "GET");
      assert.ok(postExchange);
      assert.equal(postExchange.source, "browser_ui");
      assert.equal(postExchange.response.status, 201);
      assert.ok(getExchange);
      assert.equal(getExchange.source, "api_fixture");
      assert.equal(getExchange.response.status, 200);

      assertNoPersonalPaths(bundle);
    }
  });

  it("9. projeto e2e em erro captura screenshots intermediárias, HTTP /orders* e zero gravação", () => {
    const abaixoMinimo = findBundleByPrefix(e2eBundles, "4. ");
    const cupomInvalido = findBundleByPrefix(e2eBundles, "5. ");
    const limparForm = findBundleByPrefix(e2eBundles, "6. ");

    assert.equal(abaixoMinimo.manifest.status, "rejected_by_resolver");
    assert.equal(abaixoMinimo.httpExchanges.length, 1);
    assert.equal(abaixoMinimo.httpExchanges[0]?.response.status, 422);
    assertValidPng(join(abaixoMinimo.dir, "ui-final.png"));

    assert.equal(cupomInvalido.manifest.status, "rejected_by_resolver");
    if (cupomInvalido.manifest.status === "rejected_by_resolver") {
      assert.deepEqual(
        cupomInvalido.manifest.entries.map((e) => e.error.code),
        ["COUPON_NOT_FOUND", "COUPON_EXPIRED"],
      );
    }
    assert.deepEqual(
      cupomInvalido.httpExchanges.map((ex) => ex.response.status),
      [404, 422],
    );
    assertValidPng(join(cupomInvalido.dir, "ui-01-cupom-inexistente.png"));
    assertValidPng(join(cupomInvalido.dir, "ui-02-cupom-expirado.png"));
    assertValidPng(join(cupomInvalido.dir, "ui-final.png"));

    assert.equal(limparForm.manifest.status, "not_applicable");
    if (limparForm.manifest.status === "not_applicable") {
      assert.ok(limparForm.manifest.reason.trim().length > 0);
    }
    assert.equal(limparForm.httpExchanges[0]?.response.status, 422);
    assertValidPng(join(limparForm.dir, "ui-final.png"));

    for (const bundle of [abaixoMinimo, cupomInvalido, limparForm]) {
      assert.equal(bundle.index.status, "passed");
      for (const ex of bundle.httpExchanges) {
        assert.ok(
          ex.request.path === "/orders" || ex.request.path.startsWith("/orders/"),
          `rota não esperada em http-exchanges.json: ${ex.request.path}`,
        );
      }
      assert.equal(bundle.db.verificationStatus, "verified");
      assert.equal(bundle.index.dbVerificationStatus, "verified");
      assert.deepEqual(bundle.db.counts, { orders: 0, orderItems: 0 });
      assert.equal(bundle.db.provesNoPersistence, true);
      assert.deepEqual(bundle.db.orders, []);
      assert.deepEqual(bundle.db.orderItems, []);
      assertNoPersonalPaths(bundle);
    }
  });

  it("10. M1/M4: falha controlada E2E gera pacote com status failed sem alterar relatório HTML principal", () => {
    failEvidenceDir = join(tmpRoot, "evidence-failure");
    const failArtifactsDir = join(tmpRoot, "artifacts-failure");
    const failHtmlReportDir = join(tmpRoot, "html-report-failure");
    const failConfigPath = join(tmpRoot, "playwright.failure-check.config.mjs");
    const playwrightCli = resolve(process.cwd(), "node_modules", "@playwright", "test", "cli.js");
    const evidenceTestDir = resolve(process.cwd(), "tests", "evidence");

    writeFileSync(
      failConfigPath,
      [
        `export default {`,
        `  testDir: ${JSON.stringify(evidenceTestDir)},`,
        `  testMatch: /controlled-failure\\.spec\\.ts/,`,
        `  workers: 1,`,
        `  retries: 0,`,
        `  projects: [`,
        `    {`,
        `      name: "e2e",`,
        `      use: { browserName: "chromium", headless: true },`,
        `    },`,
        `  ],`,
        `};`,
        ``,
      ].join("\n"),
      "utf8",
    );

    let failedAsExpected = false;
    try {
      execFileSync(
        process.execPath,
        [playwrightCli, "test", "--config", failConfigPath, "--reporter=list", "--output", failArtifactsDir],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            EVIDENCE_OUTPUT_DIR: failEvidenceDir,
            PLAYWRIGHT_HTML_REPORT: failHtmlReportDir,
          },
          stdio: "pipe",
        },
      );
    } catch (err) {
      const execErr = err as { status?: number };
      failedAsExpected = typeof execErr.status === "number" && execErr.status !== 0;
    }

    assert.equal(failedAsExpected, true, "a execução controlada de falha deveria retornar exit code != 0");

    const failureBundles = loadBundles(join(failEvidenceDir, "e2e"));
    assert.equal(failureBundles.length, 1);

    const bundle = failureBundles[0]!;
    assert.equal(bundle.index.project, "e2e");
    assert.equal(bundle.index.status, "failed");
    assert.equal(bundle.index.manifestStatus, "resolved");
    assert.equal(bundle.manifest.status, "resolved");
    assert.equal(bundle.index.dbVerificationStatus, "verified");
    assert.equal(bundle.db.verificationStatus, "verified");
    assert.deepEqual(bundle.db.counts, { orders: 1, orderItems: 1 });
    assert.equal(bundle.db.provesNoPersistence, false);

    assert.ok(bundle.httpExchanges.length >= 1);
    for (const ex of bundle.httpExchanges) {
      assert.ok(
        ex.request.path === "/orders" || ex.request.path.startsWith("/orders/"),
        `rota não esperada em http-exchanges.json: ${ex.request.path}`,
      );
    }
    const postExchange = bundle.httpExchanges.find((ex) => ex.request.method === "POST");
    assert.ok(postExchange);
    assert.equal(postExchange.source, "browser_ui");
    assert.equal(postExchange.response.status, 201);

    assert.ok(bundle.entries.includes("ui-final.png"));
    assertValidPng(join(bundle.dir, "ui-final.png"));
    assertNoPersonalPaths(bundle);

    // M1: relatório HTML principal da execução anterior não pode ser criado nem modificado
    const mainHtmlReportAfter = captureFileFingerprint(mainHtmlReportPath);
    assert.deepEqual(mainHtmlReportAfter, mainHtmlReportBefore);
  });

  it("11. R1-9: gera relatório HTML sobre pacotes reais (api, e2e e falha controlada) com links íntegros", () => {
    const mainReport = generateEvidenceReport({
      evidenceDir,
      generatedAt: "2026-12-30T12:00:00.000Z",
    });

    assert.equal(mainReport.summary.validBundles, 14);
    assert.equal(mainReport.summary.invalidBundles, 0);
    assert.equal(mainReport.summary.byProject.api, 8);
    assert.equal(mainReport.summary.byProject.e2e, 6);
    assert.equal(mainReport.summary.byStatus.passed, 14);
    assert.equal(mainReport.outputFilePath, join(evidenceDir, "index.html"));

    const html = readFileSync(mainReport.outputFilePath, "utf8");
    assert.equal(/<script\b/i.test(html), false);

    // Todos os links href="./..." e src="./..." devem apontar para arquivos existentes no disco
    const localRefs = [...html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)].map((m) => m[1]!);
    assert.ok(localRefs.length > 0, "esperava links relativos para os pacotes");
    for (const rel of localRefs) {
      const target = resolve(evidenceDir, rel);
      assert.ok(existsSync(target), `link quebrado no relatório HTML: ${rel}`);
    }

    const forbiddenPaths = new Set<string>([
      process.cwd(),
      process.cwd().replace(/\\/g, "/"),
      tmpdir(),
      tmpdir().replace(/\\/g, "/"),
      homedir(),
      homedir().replace(/\\/g, "/"),
    ]);
    for (const token of forbiddenPaths) {
      assert.equal(html.includes(token), false, `caminho pessoal encontrado no HTML: ${token}`);
    }

    // Também valida o relatório sobre o pacote de falha controlada do Teste 10
    const failReport = generateEvidenceReport({
      evidenceDir: failEvidenceDir,
      generatedAt: "2026-12-30T12:00:00.000Z",
    });
    assert.equal(failReport.summary.validBundles, 1);
    assert.equal(failReport.summary.byStatus.failed, 1);
    assert.match(failReport.html, /Falhou \(failed\)/);
  });

  it("12. R1-10: CLI generate-evidence-report.js roda isolado via EVIDENCE_OUTPUT_DIR sem tocar em test-results/ da raiz", () => {
    const cliPath = resolve(process.cwd(), "dist", "scripts", "generate-evidence-report.js");
    const rootReportPath = resolve(process.cwd(), "test-results", "evidence", "index.html");
    const rootBefore = captureFileFingerprint(rootReportPath);

    const cliEvidenceDir = join(tmpRoot, "evidence-cli");
    execFileSync(
      process.execPath,
      [cliPath],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          EVIDENCE_OUTPUT_DIR: cliEvidenceDir,
        },
        stdio: "pipe",
      },
    );

    const generatedPath = join(cliEvidenceDir, "index.html");
    assert.ok(existsSync(generatedPath), "CLI deveria gerar index.html em EVIDENCE_OUTPUT_DIR");
    const html = readFileSync(generatedPath, "utf8");
    assert.match(html, /Nenhum pacote de evidência encontrado/);
    assert.equal(/<script\b/i.test(html), false);
    assert.equal(html.includes(cliEvidenceDir), false);
    assert.equal(html.includes(tmpdir()), false);

    // Garante que test-results/evidence/index.html da raiz não foi criado nem modificado
    const rootAfter = captureFileFingerprint(rootReportPath);
    assert.deepEqual(rootAfter, rootBefore);
  });
});
