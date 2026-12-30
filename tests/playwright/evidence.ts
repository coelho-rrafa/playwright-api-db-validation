import { createHash } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import type { OrderDatabase } from "../../src/db/index.js";
import type { ResolvedManifest, ScenarioDeclaration } from "../../src/resolver/index.js";
import { countDirectSqlite, type RawOrderItemRow, type RawOrderRow } from "./helpers.js";

export const EVIDENCE_SCHEMA_VERSION = "1.0";

export const SAFE_HEADER_ALLOWLIST: ReadonlySet<string> = new Set([
  "content-type",
  "accept",
]);

export type EvidenceProject = "api" | "e2e";

export type EvidenceTestStatus =
  | "passed"
  | "failed"
  | "timedOut"
  | "interrupted"
  | "skipped";

export interface ScenarioRef {
  name: string;
  variant: string;
  seed: number | string;
  referenceDate: string | null;
}

export interface ResolverRejectionEntry {
  scenario: ScenarioDeclaration;
  error: {
    code: string;
    message: string;
  };
}

export type ManifestArtifact =
  | {
      status: "resolved";
      manifests: ResolvedManifest[];
    }
  | {
      status: "rejected_by_resolver";
      entries: ResolverRejectionEntry[];
    }
  | {
      status: "not_applicable";
      reason: string;
    };

export type HttpExchangeSource = "api_fixture" | "browser_ui";

export interface HttpExchangeRecord {
  sequence: number;
  source: HttpExchangeSource;
  request: {
    method: string;
    path: string;
    headers: Record<string, string>;
    body: unknown;
  };
  response: {
    status: number;
    headers: Record<string, string>;
    body: unknown;
  };
}

export interface RawOrderItemEvidenceRow extends RawOrderItemRow {
  order_id: string;
}

export type DbVerificationStatus = "verified" | "not_queried";

export interface DbVerificationArtifact {
  verificationStatus: DbVerificationStatus;
  counts: {
    orders: number;
    orderItems: number;
  } | null;
  provesNoPersistence: boolean | null;
  orders: RawOrderRow[];
  orderItems: RawOrderItemEvidenceRow[];
}

export interface EvidenceIndexArtifact {
  schemaVersion: string;
  project: EvidenceProject;
  specFile: string;
  testTitle: string;
  slug: string;
  status: EvidenceTestStatus;
  durationMs: number;
  scenarios: ScenarioRef[];
  manifestStatus: ManifestArtifact["status"];
  httpExchangeCount: number;
  dbVerificationStatus: DbVerificationStatus;
  dbCounts: {
    orders: number;
    orderItems: number;
  } | null;
  provesNoPersistence: boolean | null;
  files: string[];
}

export interface EvidenceFileEntry {
  name: string;
  path: string;
  contentType: string;
}

export interface EvidenceCollectorOptions {
  project: EvidenceProject;
  testTitle: string;
  specFile: string;
  outputRootDir?: string;
  workspaceRootDir?: string;
}

const MAX_RAW_BODY_CHARS = 2000;
const DEFAULT_NOT_APPLICABLE_REASON =
  "Teste sem ScenarioDeclaration (fluxo de fronteira/UI).";

export function slugifyEvidenceName(raw: string, maxLength = 64): string {
  const normalized = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const base = normalized.length > 0 ? normalized : "scenario";
  if (base.length <= maxLength) {
    return base;
  }

  const hash = createHash("sha256").update(raw, "utf8").digest("hex").slice(0, 8);
  const safeMax = Math.max(1, maxLength - 9);
  const prefix = base.slice(0, safeMax).replace(/-+$/g, "");
  return prefix.length > 0 ? `${prefix}-${hash}` : hash;
}

export function sanitizeHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> {
  if (!headers) {
    return {};
  }

  const filtered: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(headers)) {
    const lowerKey = key.toLowerCase();
    if (SAFE_HEADER_ALLOWLIST.has(lowerKey) && typeof value === "string" && value.length > 0) {
      filtered.push([lowerKey, value]);
    }
  }

  filtered.sort(([a], [b]) => a.localeCompare(b));
  const result: Record<string, string> = {};
  for (const [key, value] of filtered) {
    result[key] = value;
  }
  return result;
}

export function normalizeHttpPath(urlOrPath: string): string {
  try {
    const parsed = new URL(urlOrPath, "http://127.0.0.1");
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return urlOrPath.startsWith("/") ? urlOrPath : `/${urlOrPath}`;
  }
}

export function isTrackedOrderRoute(urlOrPath: string): boolean {
  try {
    const parsed = new URL(urlOrPath, "http://127.0.0.1");
    return parsed.pathname === "/orders" || parsed.pathname.startsWith("/orders/");
  } catch {
    return false;
  }
}

export function toRelativeSpecFile(absFilePath: string, rootDir = process.cwd()): string {
  const rel = relative(rootDir, absFilePath);
  if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) {
    return basename(absFilePath);
  }
  return rel.replace(/\\/g, "/");
}

export function parseResponseBody(
  rawText: string,
  contentType: string | undefined,
): unknown {
  if (rawText.length === 0) {
    return null;
  }

  const lowerType = (contentType ?? "").toLowerCase();
  if (lowerType.includes("application/json")) {
    try {
      return JSON.parse(rawText) as unknown;
    } catch {
      return { _rawText: rawText.slice(0, MAX_RAW_BODY_CHARS) };
    }
  }

  return rawText.slice(0, MAX_RAW_BODY_CHARS);
}

export function snapshotDirectSqlite(
  db: OrderDatabase,
  options?: { hasHttpErrorExchange?: boolean },
): DbVerificationArtifact {
  const counts = countDirectSqlite(db);

  const orders = db
    .prepare(
      `SELECT id, customer_id, payment_method, coupon_code, status,
              subtotal_cents, discount_cents, total_cents,
              discount_percent, discount_cap_cents, discount_min_subtotal_cents,
              discount_raw_cents, discount_cap_applied,
              rounding_policy, reference_date, created_at
       FROM orders
       ORDER BY created_at ASC, id ASC`,
    )
    .all() as unknown as RawOrderRow[];

  const orderItems = db
    .prepare(
      `SELECT order_id, product_id, product_name, quantity, unit_price_cents, line_total_cents
       FROM order_items
       ORDER BY id ASC`,
    )
    .all() as unknown as RawOrderItemEvidenceRow[];

  return {
    verificationStatus: "verified",
    counts,
    provesNoPersistence:
      counts.orders === 0 &&
      counts.orderItems === 0 &&
      Boolean(options?.hasHttpErrorExchange),
    orders,
    orderItems,
  };
}

export function getEvidenceRootDir(rootDir = process.cwd()): string {
  const override = process.env.EVIDENCE_OUTPUT_DIR;
  if (override && override.trim().length > 0) {
    return resolve(override.trim());
  }
  return resolve(rootDir, "test-results", "evidence");
}

function writeJsonFile(filePath: string, data: unknown): void {
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

export class EvidenceCollector {
  readonly project: EvidenceProject;
  readonly testTitle: string;
  readonly specFile: string;
  readonly slug: string;
  readonly bundleDir: string;

  private readonly scenarios: ScenarioRef[] = [];
  private readonly scenarioKeys = new Set<string>();
  private readonly resolvedManifests: ResolvedManifest[] = [];
  private readonly rejections: ResolverRejectionEntry[] = [];
  private notApplicableReason = DEFAULT_NOT_APPLICABLE_REASON;
  private readonly httpSlots: Array<
    | { source: HttpExchangeSource; data: Omit<HttpExchangeRecord, "sequence" | "source"> }
    | null
  > = [];
  private readonly screenshotFiles: string[] = [];

  constructor(options: EvidenceCollectorOptions) {
    const workspaceRootDir = options.workspaceRootDir ?? process.cwd();
    const outputRootDir = options.outputRootDir ?? getEvidenceRootDir(workspaceRootDir);

    this.project = options.project;
    this.testTitle = options.testTitle;
    this.specFile = toRelativeSpecFile(options.specFile, workspaceRootDir);
    this.slug = slugifyEvidenceName(options.testTitle);
    this.bundleDir = join(outputRootDir, this.project, this.slug);

    rmSync(this.bundleDir, { recursive: true, force: true });
    mkdirSync(this.bundleDir, { recursive: true });
  }

  private addScenarioRef(ref: ScenarioRef): void {
    const key = `${ref.name}|${ref.variant}|${String(ref.seed)}|${ref.referenceDate ?? ""}`;
    if (this.scenarioKeys.has(key)) {
      return;
    }
    this.scenarioKeys.add(key);
    this.scenarios.push(ref);
  }

  recordManifest(manifest: ResolvedManifest): void {
    this.resolvedManifests.push(manifest);
    this.addScenarioRef({
      name: manifest.scenarioName,
      variant: manifest.variant,
      seed: manifest.seed,
      referenceDate: manifest.referenceDate,
    });
  }

  recordResolverRejection(
    scenario: ScenarioDeclaration,
    error: { code: string; message: string },
  ): void {
    this.rejections.push({
      scenario,
      error: {
        code: error.code,
        message: error.message,
      },
    });
    this.addScenarioRef({
      name: scenario.name,
      variant: scenario.variant,
      seed: scenario.seed,
      referenceDate: scenario.referenceDate ?? null,
    });
  }

  setNotApplicableReason(reason: string): void {
    const trimmed = reason.trim();
    if (trimmed.length > 0) {
      this.notApplicableReason = trimmed;
    }
  }

  reserveHttpExchangeSlot(
    source: HttpExchangeSource,
  ): (data: Omit<HttpExchangeRecord, "sequence" | "source">) => void {
    const index = this.httpSlots.length;
    this.httpSlots.push(null);
    return (data) => {
      this.httpSlots[index] = { source, data };
    };
  }

  recordHttpExchange(entry: Omit<HttpExchangeRecord, "sequence">): void {
    const fill = this.reserveHttpExchangeSlot(entry.source);
    fill({
      request: entry.request,
      response: entry.response,
    });
  }

  addScreenshotFile(fileName: string, pngBuffer: Buffer): string {
    const safeName = fileName.endsWith(".png") ? basename(fileName) : `${basename(fileName)}.png`;
    const filePath = join(this.bundleDir, safeName);
    writeFileSync(filePath, pngBuffer);
    if (!this.screenshotFiles.includes(safeName)) {
      this.screenshotFiles.push(safeName);
    }
    return filePath;
  }

  private buildManifestArtifact(): ManifestArtifact {
    if (this.rejections.length > 0) {
      return {
        status: "rejected_by_resolver",
        entries: this.rejections,
      };
    }
    if (this.resolvedManifests.length > 0) {
      return {
        status: "resolved",
        manifests: this.resolvedManifests,
      };
    }
    return {
      status: "not_applicable",
      reason: this.notApplicableReason,
    };
  }

  private buildHttpExchanges(): HttpExchangeRecord[] {
    const records: HttpExchangeRecord[] = [];
    for (const slot of this.httpSlots) {
      if (!slot) {
        continue;
      }
      records.push({
        sequence: records.length + 1,
        source: slot.source,
        request: {
          method: slot.data.request.method,
          path: slot.data.request.path,
          headers: sanitizeHeaders(slot.data.request.headers),
          body: slot.data.request.body,
        },
        response: {
          status: slot.data.response.status,
          headers: sanitizeHeaders(slot.data.response.headers),
          body: slot.data.response.body,
        },
      });
    }
    return records;
  }

  finalize(params: {
    status: EvidenceTestStatus;
    durationMs: number;
    db?: OrderDatabase;
    dbSnapshot?: DbVerificationArtifact;
  }): {
    bundleDir: string;
    index: EvidenceIndexArtifact;
    files: EvidenceFileEntry[];
  } {
    const manifestArtifact = this.buildManifestArtifact();
    const httpExchanges = this.buildHttpExchanges();
    const hasHttpErrorExchange = httpExchanges.some((ex) => ex.response.status >= 400);

    let dbArtifact: DbVerificationArtifact;
    if (params.dbSnapshot) {
      if (params.dbSnapshot.verificationStatus !== "verified") {
        dbArtifact = {
          verificationStatus: "not_queried",
          counts: null,
          provesNoPersistence: null,
          orders: [],
          orderItems: [],
        };
      } else {
        dbArtifact = {
          ...params.dbSnapshot,
          provesNoPersistence:
            params.dbSnapshot.counts !== null &&
            params.dbSnapshot.counts.orders === 0 &&
            params.dbSnapshot.counts.orderItems === 0 &&
            hasHttpErrorExchange,
        };
      }
    } else if (params.db) {
      dbArtifact = snapshotDirectSqlite(params.db, { hasHttpErrorExchange });
    } else {
      dbArtifact = {
        verificationStatus: "not_queried",
        counts: null,
        provesNoPersistence: null,
        orders: [],
        orderItems: [],
      };
    }

    const manifestPath = join(this.bundleDir, "manifest.json");
    const httpPath = join(this.bundleDir, "http-exchanges.json");
    const dbPath = join(this.bundleDir, "db-verification.json");
    const indexPath = join(this.bundleDir, "evidence.json");

    writeJsonFile(manifestPath, manifestArtifact);
    writeJsonFile(httpPath, httpExchanges);
    writeJsonFile(dbPath, dbArtifact);

    const fileNames = [
      "evidence.json",
      "manifest.json",
      "http-exchanges.json",
      "db-verification.json",
      ...this.screenshotFiles,
    ];

    const index: EvidenceIndexArtifact = {
      schemaVersion: EVIDENCE_SCHEMA_VERSION,
      project: this.project,
      specFile: this.specFile,
      testTitle: this.testTitle,
      slug: this.slug,
      status: params.status,
      durationMs: params.durationMs,
      scenarios: this.scenarios,
      manifestStatus: manifestArtifact.status,
      httpExchangeCount: httpExchanges.length,
      dbVerificationStatus: dbArtifact.verificationStatus,
      dbCounts: dbArtifact.counts,
      provesNoPersistence: dbArtifact.provesNoPersistence,
      files: fileNames,
    };

    writeJsonFile(indexPath, index);

    const files: EvidenceFileEntry[] = [
      { name: "evidence.json", path: indexPath, contentType: "application/json" },
      { name: "manifest.json", path: manifestPath, contentType: "application/json" },
      { name: "http-exchanges.json", path: httpPath, contentType: "application/json" },
      { name: "db-verification.json", path: dbPath, contentType: "application/json" },
      ...this.screenshotFiles.map((name) => ({
        name,
        path: join(this.bundleDir, name),
        contentType: "image/png",
      })),
    ];

    return {
      bundleDir: this.bundleDir,
      index,
      files,
    };
  }
}
