import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  sanitizeHeaders,
  type DbVerificationArtifact,
  type EvidenceIndexArtifact,
  type EvidenceTestStatus,
  type HttpExchangeRecord,
  type ManifestArtifact,
} from "../tests/playwright/evidence.js";

const REQUIRED_JSON_FILES = [
  "evidence.json",
  "manifest.json",
  "http-exchanges.json",
  "db-verification.json",
] as const;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_BODY_CHARS = 8000;

const SENSITIVE_KEY_SUBSTRINGS = [
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "privatekey",
  "authorization",
  "cookie",
  "credential",
  "sessionid",
  "bearer",
] as const;

const KNOWN_STATUSES = new Set<EvidenceTestStatus>([
  "passed",
  "failed",
  "timedOut",
  "interrupted",
  "skipped",
]);

export interface LoadedEvidenceBundle {
  project: string;
  slug: string;
  bundleRelDir: string;
  index: EvidenceIndexArtifact;
  manifest: ManifestArtifact;
  httpExchanges: HttpExchangeRecord[];
  db: DbVerificationArtifact;
  validScreenshots: string[];
  screenshotIssues: Array<{ name: string; reason: string }>;
  rejectedFiles: string[];
}

export interface InvalidEvidenceBundle {
  project: string;
  slug: string;
  bundleRelDir: string;
  issues: string[];
}

export interface EvidenceReportSummary {
  generatedAt: string;
  totalBundles: number;
  validBundles: number;
  invalidBundles: number;
  byProject: {
    api: number;
    e2e: number;
    other: number;
  };
  byStatus: {
    passed: number;
    failed: number;
    timedOut: number;
    interrupted: number;
    skipped: number;
  };
  totalDurationMs: number;
  dbVerifiedCount: number;
  dbNotQueriedCount: number;
  provesNoPersistenceCount: number;
}

export interface GenerateEvidenceReportOptions {
  evidenceDir: string;
  outputFilePath?: string;
  generatedAt?: string;
  workspaceRootDir?: string;
}

export interface GenerateEvidenceReportResult {
  html: string;
  outputFilePath: string;
  summary: EvidenceReportSummary;
  invalidBundles: InvalidEvidenceBundle[];
  warnings: string[];
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function isSafeBundleFileName(name: string): boolean {
  if (name.length === 0 || name === "." || name === "..") {
    return false;
  }
  if (name.includes("/") || name.includes("\\") || name.includes(":")) {
    return false;
  }
  if (/[\u0000-\u001f\u007f]/.test(name)) {
    return false;
  }
  return basename(name) === name;
}

function buildPersonalPathTokens(extraDirs: string[] = []): string[] {
  const candidates = [process.cwd(), tmpdir(), homedir(), ...extraDirs];
  const tokens = new Set<string>();
  for (const raw of candidates) {
    if (!raw || raw.trim().length === 0) {
      continue;
    }
    const clean = raw.replace(/[\\/]+$/, "");
    if (clean.length === 0) {
      continue;
    }
    const slash = clean.replace(/\\/g, "/");
    tokens.add(raw);
    tokens.add(clean);
    tokens.add(slash);
    tokens.add(raw.replace(/\\/g, "\\\\"));
    tokens.add(clean.replace(/\\/g, "\\\\"));
  }
  return [...tokens].sort((a, b) => b.length - a.length);
}

export function scrubPersonalPaths(text: string, extraDirs: string[] = []): string {
  let result = text;
  for (const token of buildPersonalPathTokens(extraDirs)) {
    if (result.includes(token)) {
      result = result.split(token).join("[PATH_REDACTED]");
    }
  }

  // Padrões genéricos de caminhos absolutos pessoais em Windows, macOS e Linux
  result = result.replace(/[A-Za-z]:\\+Users\\+[^\s"'<>,;)]+/gi, "[PATH_REDACTED]");
  result = result.replace(/[A-Za-z]:\/+Users\/+[^\s"'<>,;)]+/gi, "[PATH_REDACTED]");
  result = result.replace(/\/Users\/[^\s"'<>,;)]+/g, "[PATH_REDACTED]");
  result = result.replace(/\/home\/[^\s"'<>,;)]+/g, "[PATH_REDACTED]");
  return result;
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[_-]/g, "");
  return SENSITIVE_KEY_SUBSTRINGS.some((fragment) => normalized.includes(fragment));
}

export function redactSensitiveValue(value: unknown, extraDirs: string[] = []): unknown {
  if (typeof value === "string") {
    if (/^\s*Bearer\s+\S+\s*$/i.test(value)) {
      return "[REDACTED]";
    }
    return scrubPersonalPaths(value.replace(/\bBearer\s+\S+/gi, "[REDACTED]"), extraDirs);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveValue(item, extraDirs));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (isSensitiveKey(key)) {
        out[key] = "[REDACTED]";
      } else {
        out[key] = redactSensitiveValue(entry, extraDirs);
      }
    }
    return out;
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidPngFile(filePath: string): boolean {
  try {
    const stat = statSync(filePath);
    if (!stat.isFile() || stat.size <= PNG_SIGNATURE.length) {
      return false;
    }
    const buf = readFileSync(filePath);
    return buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
  } catch {
    return false;
  }
}

function readJsonChecked(
  filePath: string,
  fileName: string,
): { ok: true; value: unknown } | { ok: false; issue: string } {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    return { ok: false, issue: `Não foi possível ler ${fileName}.` };
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, issue: `JSON inválido em ${fileName}.` };
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPlainHeaders(value: unknown): boolean {
  if (value === undefined) {
    return true;
  }
  return isRecord(value);
}

function validateIndex(value: unknown): value is EvidenceIndexArtifact {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value.schemaVersion === "string" &&
    typeof value.project === "string" &&
    typeof value.specFile === "string" &&
    typeof value.testTitle === "string" &&
    typeof value.slug === "string" &&
    typeof value.status === "string" &&
    KNOWN_STATUSES.has(value.status as EvidenceTestStatus) &&
    isFiniteNumber(value.durationMs) &&
    typeof value.manifestStatus === "string" &&
    typeof value.dbVerificationStatus === "string" &&
    Array.isArray(value.files) &&
    value.files.every((f) => typeof f === "string")
  );
}

function validateResolvedManifestItem(item: unknown): boolean {
  if (!isRecord(item)) {
    return false;
  }
  if (
    typeof item.scenarioName !== "string" ||
    typeof item.variant !== "string" ||
    typeof item.referenceDate !== "string" ||
    !(typeof item.seed === "string" || isFiniteNumber(item.seed))
  ) {
    return false;
  }
  if (!isRecord(item.choices)) {
    return false;
  }
  if (
    typeof item.choices.customerId !== "string" ||
    typeof item.choices.paymentMethod !== "string" ||
    typeof item.choices.paymentMethodSource !== "string" ||
    !(item.choices.couponCode === null || typeof item.choices.couponCode === "string")
  ) {
    return false;
  }
  if (
    !isFiniteNumber(item.subtotalCents) ||
    !isFiniteNumber(item.discountCents) ||
    !isFiniteNumber(item.totalCents)
  ) {
    return false;
  }
  if (
    item.discountMeta !== null &&
    !(isRecord(item.discountMeta) && typeof item.discountMeta.capApplied === "boolean")
  ) {
    return false;
  }
  if (!Array.isArray(item.placeholders)) {
    return false;
  }
  return item.placeholders.every(
    (p) => isRecord(p) && typeof p.name === "string" && typeof p.value === "string",
  );
}

function validateRejectionEntry(entry: unknown): boolean {
  if (!isRecord(entry) || !isRecord(entry.scenario) || !isRecord(entry.error)) {
    return false;
  }
  const s = entry.scenario;
  const e = entry.error;
  return (
    typeof s.name === "string" &&
    typeof s.variant === "string" &&
    (typeof s.seed === "string" || isFiniteNumber(s.seed)) &&
    (s.couponCode === undefined || typeof s.couponCode === "string") &&
    typeof e.code === "string" &&
    typeof e.message === "string"
  );
}

function validateManifest(value: unknown): value is ManifestArtifact {
  if (!isRecord(value) || typeof value.status !== "string") {
    return false;
  }
  if (value.status === "resolved") {
    return Array.isArray(value.manifests) && value.manifests.every(validateResolvedManifestItem);
  }
  if (value.status === "rejected_by_resolver") {
    return Array.isArray(value.entries) && value.entries.every(validateRejectionEntry);
  }
  if (value.status === "not_applicable") {
    return typeof value.reason === "string";
  }
  return false;
}

function validateHttpExchanges(value: unknown): value is HttpExchangeRecord[] {
  if (!Array.isArray(value)) {
    return false;
  }
  return value.every(
    (entry) =>
      isRecord(entry) &&
      isFiniteNumber(entry.sequence) &&
      typeof entry.source === "string" &&
      isRecord(entry.request) &&
      typeof entry.request.method === "string" &&
      typeof entry.request.path === "string" &&
      isPlainHeaders(entry.request.headers) &&
      isRecord(entry.response) &&
      isFiniteNumber(entry.response.status) &&
      isPlainHeaders(entry.response.headers),
  );
}

function validateOrderRow(row: unknown): boolean {
  return (
    isRecord(row) &&
    typeof row.id === "string" &&
    typeof row.status === "string" &&
    typeof row.customer_id === "string" &&
    typeof row.payment_method === "string" &&
    isFiniteNumber(row.subtotal_cents) &&
    isFiniteNumber(row.discount_cents) &&
    isFiniteNumber(row.total_cents)
  );
}

function validateOrderItemRow(row: unknown): boolean {
  return (
    isRecord(row) &&
    typeof row.order_id === "string" &&
    typeof row.product_id === "string" &&
    isFiniteNumber(row.quantity) &&
    isFiniteNumber(row.unit_price_cents) &&
    isFiniteNumber(row.line_total_cents)
  );
}

function validateDbVerification(value: unknown): value is DbVerificationArtifact {
  if (!isRecord(value)) {
    return false;
  }
  const statusOk = value.verificationStatus === "verified" || value.verificationStatus === "not_queried";
  const countsOk =
    value.counts === null ||
    (isRecord(value.counts) &&
      isFiniteNumber(value.counts.orders) &&
      isFiniteNumber(value.counts.orderItems));
  const provesOk =
    value.provesNoPersistence === null || typeof value.provesNoPersistence === "boolean";
  return (
    statusOk &&
    countsOk &&
    provesOk &&
    Array.isArray(value.orders) &&
    value.orders.every(validateOrderRow) &&
    Array.isArray(value.orderItems) &&
    value.orderItems.every(validateOrderItemRow)
  );
}

function sortProjects(projects: string[]): string[] {
  const rank = (name: string): number => {
    if (name === "api") return 0;
    if (name === "e2e") return 1;
    return 2;
  };
  return [...projects].sort((a, b) => {
    const diff = rank(a) - rank(b);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
}

function loadEvidenceBundles(
  evidenceDir: string,
  extraDirs: string[],
): {
  valid: LoadedEvidenceBundle[];
  invalid: InvalidEvidenceBundle[];
  warnings: string[];
} {
  const valid: LoadedEvidenceBundle[] = [];
  const invalid: InvalidEvidenceBundle[] = [];
  const warnings: string[] = [];

  if (!existsSync(evidenceDir)) {
    warnings.push("Diretório de evidências não encontrado; relatório gerado sem pacotes.");
    return { valid, invalid, warnings };
  }

  let rootStat;
  try {
    rootStat = statSync(evidenceDir);
  } catch {
    warnings.push("Não foi possível acessar o diretório de evidências.");
    return { valid, invalid, warnings };
  }
  if (!rootStat.isDirectory()) {
    warnings.push("O caminho de evidências configurado não é um diretório.");
    return { valid, invalid, warnings };
  }

  const projectNames = sortProjects(
    readdirSync(evidenceDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  );

  for (const project of projectNames) {
    const projectDir = join(evidenceDir, project);
    const slugs = readdirSync(projectDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));

    for (const slug of slugs) {
      const bundleDir = join(projectDir, slug);
      const bundleRelDir = `${project}/${slug}`;
      const issues: string[] = [];

      const missing = REQUIRED_JSON_FILES.filter((name) => !existsSync(join(bundleDir, name)));
      if (missing.length > 0) {
        issues.push(`Arquivos obrigatórios ausentes: ${missing.join(", ")}.`);
      }

      const parsed: Record<string, unknown> = {};
      for (const name of REQUIRED_JSON_FILES) {
        if (missing.includes(name)) {
          continue;
        }
        const checked = readJsonChecked(join(bundleDir, name), name);
        if (!checked.ok) {
          issues.push(checked.issue);
        } else {
          parsed[name] = checked.value;
        }
      }

      if (issues.length === 0) {
        if (!validateIndex(parsed["evidence.json"])) {
          issues.push("Contrato mínimo inválido em evidence.json.");
        }
        if (!validateManifest(parsed["manifest.json"])) {
          issues.push("Contrato mínimo inválido em manifest.json.");
        }
        if (!validateHttpExchanges(parsed["http-exchanges.json"])) {
          issues.push("Contrato mínimo inválido em http-exchanges.json.");
        }
        if (!validateDbVerification(parsed["db-verification.json"])) {
          issues.push("Contrato mínimo inválido em db-verification.json.");
        }
      }

      if (issues.length > 0) {
        invalid.push({
          project,
          slug,
          bundleRelDir,
          issues: issues.map((issue) => scrubPersonalPaths(issue, extraDirs)),
        });
        continue;
      }

      const index = parsed["evidence.json"] as EvidenceIndexArtifact;
      const manifest = parsed["manifest.json"] as ManifestArtifact;
      const httpExchanges = parsed["http-exchanges.json"] as HttpExchangeRecord[];
      const db = parsed["db-verification.json"] as DbVerificationArtifact;

      const validScreenshots: string[] = [];
      const screenshotIssues: Array<{ name: string; reason: string }> = [];
      const rejectedFiles: string[] = [];

      for (const rawName of index.files) {
        if (typeof rawName !== "string" || !isSafeBundleFileName(rawName)) {
          rejectedFiles.push(String(rawName));
          continue;
        }
        if (rawName.toLowerCase().endsWith(".png")) {
          const fullPngPath = join(bundleDir, rawName);
          if (!existsSync(fullPngPath)) {
            screenshotIssues.push({ name: rawName, reason: "Screenshot ausente" });
          } else if (!isValidPngFile(fullPngPath)) {
            screenshotIssues.push({ name: rawName, reason: "Arquivo PNG inválido" });
          } else {
            validScreenshots.push(rawName);
          }
        }
      }

      valid.push({
        project,
        slug,
        bundleRelDir,
        index,
        manifest,
        httpExchanges,
        db,
        validScreenshots,
        screenshotIssues,
        rejectedFiles,
      });
    }
  }

  if (valid.length === 0 && invalid.length === 0) {
    warnings.push("Nenhum pacote de evidência encontrado no diretório informado.");
  }

  return { valid, invalid, warnings };
}

function safeText(value: unknown, extraDirs: string[]): string {
  const str = typeof value === "string" ? value : String(value);
  return escapeHtml(scrubPersonalPaths(str.replace(/\bBearer\s+\S+/gi, "[REDACTED]"), extraDirs));
}

function formatSafeNumber(value: unknown, extraDirs: string[]): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return safeText(value, extraDirs);
}

function formatJsonBlock(value: unknown, extraDirs: string[]): string {
  const sanitized = redactSensitiveValue(value, extraDirs);
  let json: string;
  try {
    json = JSON.stringify(sanitized, null, 2);
  } catch {
    json = "[unserializable]";
  }
  if (json === undefined) {
    json = "null";
  }
  if (json.length > MAX_BODY_CHARS) {
    json = `${json.slice(0, MAX_BODY_CHARS)}\n... [truncado]`;
  }
  return escapeHtml(scrubPersonalPaths(json, extraDirs));
}

function statusBadge(
  bundle: LoadedEvidenceBundle,
  extraDirs: string[] = [],
): { label: string; className: string } {
  const status = bundle.index.status;
  if (status === "passed") {
    const isNegative =
      bundle.manifest.status === "rejected_by_resolver" ||
      (bundle.db.verificationStatus === "verified" && bundle.db.provesNoPersistence === true);
    if (isNegative) {
      return { label: "Passou (cenário negativo)", className: "badge badge-negative" };
    }
    return { label: "Passou", className: "badge badge-passed" };
  }
  if (status === "skipped") {
    return { label: "Ignorado (skipped)", className: "badge badge-skipped" };
  }
  return { label: `Falhou (${safeText(status, extraDirs)})`, className: "badge badge-failed" };
}

function buildBundleHref(bundle: LoadedEvidenceBundle, fileName: string): string {
  return `./${encodeURIComponent(bundle.project)}/${encodeURIComponent(bundle.slug)}/${encodeURIComponent(fileName)}`;
}

function renderManifestSection(manifest: ManifestArtifact, extraDirs: string[]): string {
  if (manifest.status === "resolved") {
    const rows = manifest.manifests
      .map((m) => {
        const coupon = m.choices.couponCode === null ? "<code>null</code>" : `<code>${safeText(m.choices.couponCode, extraDirs)}</code>`;
        const cap =
          m.discountMeta === null
            ? "Não aplicável"
            : m.discountMeta.capApplied
              ? "Sim"
              : "Não";
        const placeholders =
          m.placeholders.length === 0
            ? "Nenhum"
            : m.placeholders.map((p) => `${safeText(p.name, extraDirs)}=${safeText(p.value, extraDirs)}`).join(", ");
        return `<tr>
          <td><code>${safeText(m.scenarioName, extraDirs)}</code></td>
          <td><code>${safeText(m.variant, extraDirs)}</code></td>
          <td><code>${safeText(m.seed, extraDirs)}</code></td>
          <td><code>${safeText(m.referenceDate, extraDirs)}</code></td>
          <td><code>${safeText(m.choices.customerId, extraDirs)}</code> / <code>${safeText(m.choices.paymentMethod, extraDirs)}</code> (${safeText(m.choices.paymentMethodSource, extraDirs)})</td>
          <td>${coupon}</td>
          <td>${formatSafeNumber(m.subtotalCents, extraDirs)} / ${formatSafeNumber(m.discountCents, extraDirs)} / <strong>${formatSafeNumber(m.totalCents, extraDirs)}</strong></td>
          <td>${cap}</td>
          <td>${placeholders}</td>
        </tr>`;
      })
      .join("\n");

    return `<p>Status do manifesto: <code>resolved</code> (${manifest.manifests.length})</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Cenário</th>
              <th>Variante</th>
              <th>Seed</th>
              <th>Data ref.</th>
              <th>Cliente / Pagamento</th>
              <th>Cupom</th>
              <th>Sub / Desc / Total (¢)</th>
              <th>Teto</th>
              <th>Placeholders</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  if (manifest.status === "rejected_by_resolver") {
    const rows = manifest.entries
      .map((entry) => {
        const coupon =
          entry.scenario.couponCode === undefined
            ? "<code>null</code>"
            : `<code>${safeText(entry.scenario.couponCode, extraDirs)}</code>`;
        return `<tr>
          <td><code>${safeText(entry.scenario.name, extraDirs)}</code></td>
          <td><code>${safeText(entry.scenario.variant, extraDirs)}</code></td>
          <td><code>${safeText(entry.scenario.seed, extraDirs)}</code></td>
          <td>${coupon}</td>
          <td><code>${safeText(entry.error.code, extraDirs)}</code></td>
          <td>${safeText(entry.error.message, extraDirs)}</td>
        </tr>`;
      })
      .join("\n");

    return `<p>Status do manifesto: <code>rejected_by_resolver</code> (${manifest.entries.length} subcaso(s))</p>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Cenário</th>
              <th>Variante</th>
              <th>Seed</th>
              <th>Cupom</th>
              <th>Código do erro</th>
              <th>Mensagem</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  return `<p>Status do manifesto: <code>not_applicable</code> — ${safeText(manifest.reason, extraDirs)}</p>`;
}

function renderHttpSection(exchanges: HttpExchangeRecord[], extraDirs: string[]): string {
  if (exchanges.length === 0) {
    return `<p class="muted">Nenhuma troca HTTP registrada.</p>`;
  }

  const ordered = [...exchanges].sort((a, b) => a.sequence - b.sequence);
  const items = ordered
    .map((ex) => {
      const reqHeaders = sanitizeHeaders(ex.request.headers);
      const resHeaders = sanitizeHeaders(ex.response.headers);
      const statusNum = typeof ex.response.status === "number" && Number.isFinite(ex.response.status) ? ex.response.status : -1;
      const statusClass = statusNum >= 400 ? "status-error" : "status-ok";
      const summary = summarizeHttpBody(ex.response.body, extraDirs);

      return `<div class="http-item">
        <div class="http-head">
          <span class="seq">#${formatSafeNumber(ex.sequence, extraDirs)}</span>
          <code>${safeText(ex.source, extraDirs)}</code>
          <strong>${safeText(ex.request.method, extraDirs)}</strong>
          <code>${safeText(ex.request.path, extraDirs)}</code>
          <span class="${statusClass}">${formatSafeNumber(ex.response.status, extraDirs)}</span>
          <span class="muted">${summary}</span>
        </div>
        <details>
          <summary>Ver headers (allowlist) e corpos sanitizados</summary>
          <div class="json-grid">
            <div>
              <div class="json-label">Request headers</div>
              <pre>${formatJsonBlock(reqHeaders, extraDirs)}</pre>
              <div class="json-label">Request body</div>
              <pre>${formatJsonBlock(ex.request.body, extraDirs)}</pre>
            </div>
            <div>
              <div class="json-label">Response headers</div>
              <pre>${formatJsonBlock(resHeaders, extraDirs)}</pre>
              <div class="json-label">Response body</div>
              <pre>${formatJsonBlock(ex.response.body, extraDirs)}</pre>
            </div>
          </div>
        </details>
      </div>`;
    })
    .join("\n");

  return items;
}

function summarizeHttpBody(body: unknown, extraDirs: string[]): string {
  if (body === null || body === undefined) {
    return "null";
  }
  if (isRecord(body)) {
    if (isRecord(body.error) && typeof body.error.code === "string") {
      return `error: ${safeText(body.error.code, extraDirs)}`;
    }
    if (typeof body.id === "string") {
      return `id: ${safeText(body.id, extraDirs)}`;
    }
    if (Array.isArray(body.orders)) {
      return `orders: ${body.orders.length}`;
    }
  }
  return "";
}

function renderNullableCell(value: unknown, extraDirs: string[]): string {
  if (value === null || value === undefined) {
    return `<code>null</code>`;
  }
  return `<code>${safeText(value, extraDirs)}</code>`;
}

function renderDbSection(db: DbVerificationArtifact, extraDirs: string[]): string {
  const countsText =
    db.counts === null
      ? "counts: null"
      : `orders: ${formatSafeNumber(db.counts.orders, extraDirs)}, orderItems: ${formatSafeNumber(db.counts.orderItems, extraDirs)}`;
  const provesLiteral =
    db.provesNoPersistence === null ? "null" : safeText(db.provesNoPersistence, extraDirs);

  const banner =
    db.verificationStatus === "verified" && db.provesNoPersistence === true
      ? `<p class="callout callout-negative">Ausência de persistência comprovada (0 pedidos, 0 itens após erro HTTP).</p>`
      : "";

  let tables = "";
  if (db.orders.length > 0) {
    const orderRows = db.orders
      .map(
        (order) => `<tr>
          <td><code>${safeText(order.id, extraDirs)}</code></td>
          <td><code>${safeText(order.status, extraDirs)}</code></td>
          <td><code>${safeText(order.customer_id, extraDirs)}</code></td>
          <td><code>${safeText(order.payment_method, extraDirs)}</code></td>
          <td>${renderNullableCell(order.coupon_code, extraDirs)}</td>
          <td>${formatSafeNumber(order.subtotal_cents, extraDirs)} / ${formatSafeNumber(order.discount_cents, extraDirs)} / <strong>${formatSafeNumber(order.total_cents, extraDirs)}</strong></td>
          <td>${renderNullableCell(order.discount_cap_applied, extraDirs)}</td>
        </tr>`,
      )
      .join("\n");

    tables += `<div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>id</th>
            <th>status</th>
            <th>customer_id</th>
            <th>payment_method</th>
            <th>coupon_code</th>
            <th>sub / desc / total (¢)</th>
            <th>discount_cap_applied</th>
          </tr>
        </thead>
        <tbody>${orderRows}</tbody>
      </table>
    </div>`;
  }

  if (db.orderItems.length > 0) {
    const itemRows = db.orderItems
      .map(
        (item) => `<tr>
          <td><code>${safeText(item.order_id, extraDirs)}</code></td>
          <td><code>${safeText(item.product_id, extraDirs)}</code></td>
          <td>${formatSafeNumber(item.quantity, extraDirs)}</td>
          <td>${formatSafeNumber(item.unit_price_cents, extraDirs)}</td>
          <td>${formatSafeNumber(item.line_total_cents, extraDirs)}</td>
        </tr>`,
      )
      .join("\n");

    tables += `<div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>order_id</th>
            <th>product_id</th>
            <th>quantity</th>
            <th>unit_price_cents</th>
            <th>line_total_cents</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
      </table>
    </div>`;
  }

  return `<p>
      verificationStatus: <code>${safeText(db.verificationStatus, extraDirs)}</code> |
      <span>${countsText}</span> |
      provesNoPersistence: <code>${provesLiteral}</code>
    </p>
    ${banner}
    ${tables}`;
}

function renderScreenshotsSection(bundle: LoadedEvidenceBundle, extraDirs: string[]): string {
  if (bundle.index.project !== "e2e" && bundle.validScreenshots.length === 0 && bundle.screenshotIssues.length === 0) {
    return `<p class="muted">Não aplicável (projeto <code>${safeText(bundle.index.project, extraDirs)}</code>, sem navegador).</p>`;
  }

  const parts: string[] = [];

  if (bundle.validScreenshots.length > 0) {
    const figures = bundle.validScreenshots
      .map((name) => {
        const href = buildBundleHref(bundle, name);
        const safeName = safeText(name, extraDirs);
        return `<figure class="shot">
          <a href="${href}"><img src="${href}" alt="Screenshot ${safeName}" /></a>
          <figcaption><a href="${href}">${safeName}</a></figcaption>
        </figure>`;
      })
      .join("\n");
    parts.push(`<div class="shot-grid">${figures}</div>`);
  }

  for (const issue of bundle.screenshotIssues) {
    parts.push(
      `<p class="callout callout-warn">${safeText(issue.reason, extraDirs)}: <code>${safeText(issue.name, extraDirs)}</code></p>`,
    );
  }

  if (parts.length === 0) {
    parts.push(`<p class="muted">Nenhuma screenshot registrada para este cenário.</p>`);
  }

  return parts.join("\n");
}

function renderLinksSection(bundle: LoadedEvidenceBundle, extraDirs: string[]): string {
  const safeFiles = [
    ...REQUIRED_JSON_FILES,
    ...bundle.validScreenshots,
  ];
  const links = safeFiles
    .map((name) => {
      const href = buildBundleHref(bundle, name);
      return `<li><a href="${href}"><code>./${safeText(bundle.project, extraDirs)}/${safeText(bundle.slug, extraDirs)}/${safeText(name, extraDirs)}</code></a></li>`;
    })
    .join("\n");

  const rejectedWarning = bundle.rejectedFiles
    .map(
      () => `<p class="callout callout-warn">Arquivo ignorado por nome inseguro em <code>evidence.json.files</code>.</p>`,
    )
    .join("\n");

  return `<ul class="file-links">${links}</ul>${rejectedWarning}`;
}

function renderInvalidSection(invalid: InvalidEvidenceBundle[], extraDirs: string[]): string {
  if (invalid.length === 0) {
    return "";
  }
  const items = invalid
    .map(
      (bundle) => `<li>
        <strong><code>${safeText(bundle.bundleRelDir, extraDirs)}</code></strong>
        <ul>${bundle.issues.map((issue) => `<li>${safeText(issue, extraDirs)}</li>`).join("")}</ul>
      </li>`,
    )
    .join("\n");

  return `<section class="card invalid-card">
    <h2>Pacotes incompletos ou com erro (${invalid.length})</h2>
    <ul>${items}</ul>
  </section>`;
}

function renderHtml(params: {
  summary: EvidenceReportSummary;
  bundles: LoadedEvidenceBundle[];
  renderedCards: string[];
  invalid: InvalidEvidenceBundle[];
  warnings: string[];
  extraDirs: string[];
}): string {
  const { summary, bundles, renderedCards, invalid, warnings, extraDirs } = params;

  const warningsHtml =
    warnings.length === 0
      ? ""
      : `<section class="card warn-card">
          <h2>Avisos</h2>
          <ul>${warnings.map((w) => `<li>${safeText(w, extraDirs)}</li>`).join("")}</ul>
        </section>`;

  const emptyStateHtml =
    bundles.length === 0
      ? `<section class="card">
          <p><strong>Nenhum pacote de evidência encontrado.</strong></p>
          <p class="muted">Este relatório pode ser gerado vazio quando ainda não há pacotes. Execute a suíte Playwright para popular <code>test-results/evidence/</code> antes de gerar o relatório completo.</p>
        </section>`
      : "";

  const indexRows = bundles
    .map((bundle) => {
      const anchor = `#${encodeURIComponent(`${bundle.project}-${bundle.slug}`)}`;
      const badge = statusBadge(bundle, extraDirs);
      const proves =
        bundle.db.provesNoPersistence === null
          ? "null"
          : safeText(bundle.db.provesNoPersistence, extraDirs);
      const alertFlag =
        bundle.screenshotIssues.length > 0 || bundle.rejectedFiles.length > 0 ? "⚠" : "—";
      return `<tr>
        <td><code>${safeText(bundle.index.project, extraDirs)}</code></td>
        <td><a href="${anchor}">${safeText(bundle.index.testTitle, extraDirs)}</a></td>
        <td><span class="${badge.className}">${badge.label}</span></td>
        <td>${formatSafeNumber(bundle.index.durationMs, extraDirs)} ms</td>
        <td><code>${safeText(bundle.manifest.status, extraDirs)}</code></td>
        <td>${formatSafeNumber(bundle.httpExchanges.length, extraDirs)}</td>
        <td><code>${safeText(bundle.db.verificationStatus, extraDirs)}</code></td>
        <td><code>${proves}</code></td>
        <td>${alertFlag}</td>
      </tr>`;
    })
    .join("\n");

  const indexTableHtml =
    bundles.length === 0
      ? ""
      : `<section class="card">
          <h2>Índice de cenários</h2>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Projeto</th>
                  <th>Teste</th>
                  <th>Status</th>
                  <th>Duração</th>
                  <th>Manifesto</th>
                  <th>HTTP</th>
                  <th>Banco</th>
                  <th>provesNoPersistence</th>
                  <th>Alertas</th>
                </tr>
              </thead>
              <tbody>${indexRows}</tbody>
            </table>
          </div>
        </section>`;

  const cardsHtml = renderedCards.join("\n");

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none';" />
  <title>Relatório de evidências — playwright-api-db-validation</title>
  <style>
    :root {
      color-scheme: light;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      --bg: #f5f7fa;
      --card: #ffffff;
      --border: #d5dce4;
      --text: #1c2430;
      --muted: #5a6678;
      --ok-bg: #eaf7ee;
      --ok-fg: #1b6b37;
      --neg-bg: #eef4ff;
      --neg-fg: #1b4b9c;
      --fail-bg: #fdecec;
      --fail-fg: #a12020;
      --warn-bg: #fff8e6;
      --warn-fg: #7f5700;
      --skip-bg: #f0f2f5;
      --skip-fg: #4a5568;
    }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px 16px 40px; background: var(--bg); color: var(--text); line-height: 1.45; }
    main { max-width: 1120px; margin: 0 auto; display: grid; gap: 16px; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 18px 20px; }
    h1 { margin: 0 0 6px; font-size: 1.45rem; }
    h2 { margin: 0 0 12px; font-size: 1.1rem; }
    h3 { margin: 0 0 4px; font-size: 1.05rem; }
    h4 { margin: 14px 0 6px; font-size: 0.9rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; }
    p { margin: 6px 0; }
    .muted { color: var(--muted); font-size: 0.88rem; }
    .summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; margin-top: 12px; }
    .metric { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; background: #fafbfd; }
    .metric .label { font-size: 0.78rem; color: var(--muted); }
    .metric .value { font-size: 1.25rem; font-weight: 700; margin-top: 2px; }
    .badge { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 0.78rem; font-weight: 600; white-space: nowrap; }
    .badge-passed { background: var(--ok-bg); color: var(--ok-fg); }
    .badge-negative { background: var(--neg-bg); color: var(--neg-fg); }
    .badge-failed { background: var(--fail-bg); color: var(--fail-fg); }
    .badge-skipped { background: var(--skip-bg); color: var(--skip-fg); }
    .project-tag { display: inline-block; background: #eef1f5; border: 1px solid var(--border); border-radius: 4px; padding: 1px 6px; font-size: 0.78rem; font-weight: 600; margin-right: 6px; }
    .scenario-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
    .table-wrap { overflow-x: auto; margin-top: 6px; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    th, td { border: 1px solid var(--border); padding: 6px 8px; text-align: left; vertical-align: top; }
    th { background: #f4f6f9; font-weight: 600; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.84em; background: #f2f4f7; padding: 1px 4px; border-radius: 4px; }
    pre { margin: 4px 0 8px; padding: 10px; background: #f7f9fb; border: 1px solid var(--border); border-radius: 6px; overflow-x: auto; font-size: 0.8rem; }
    .http-item { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
    .http-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 0.88rem; }
    .seq { font-weight: 700; color: var(--muted); }
    .status-ok { font-weight: 700; color: var(--ok-fg); }
    .status-error { font-weight: 700; color: var(--fail-fg); }
    details summary { cursor: pointer; color: var(--neg-fg); font-size: 0.84rem; margin-top: 6px; }
    .json-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 10px; margin-top: 8px; }
    .json-label { font-size: 0.78rem; font-weight: 600; color: var(--muted); }
    .callout { padding: 8px 10px; border-radius: 6px; font-size: 0.88rem; margin: 6px 0; }
    .callout-negative { background: var(--neg-bg); color: var(--neg-fg); border: 1px solid #bfd4f8; }
    .callout-warn { background: var(--warn-bg); color: var(--warn-fg); border: 1px solid #ebd08c; }
    .warn-card { border-color: #ebd08c; background: var(--warn-bg); }
    .invalid-card { border-color: #e6a9a9; background: var(--fail-bg); }
    .shot-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 12px; }
    .shot { margin: 0; border: 1px solid var(--border); border-radius: 8px; padding: 8px; background: #fafbfd; }
    .shot img { display: block; max-width: 100%; height: auto; border-radius: 4px; border: 1px solid var(--border); }
    .shot figcaption { margin-top: 6px; font-size: 0.82rem; }
    .file-links { margin: 4px 0; padding-left: 18px; display: grid; gap: 3px; font-size: 0.85rem; }
    footer { color: var(--muted); font-size: 0.82rem; text-align: center; margin-top: 6px; }
    a { color: #1b4b9c; }
  </style>
</head>
<body>
  <main>
    <header class="card">
      <h1>Relatório de evidências — playwright-api-db-validation</h1>
      <p class="muted">
        HTML estático gerado a partir dos pacotes locais de evidência (dados 100% sintéticos).
        Gerado em: <code>${safeText(summary.generatedAt, extraDirs)}</code>
      </p>
      <div class="summary-grid">
        <div class="metric"><div class="label">Cenários válidos</div><div class="value">${summary.validBundles}</div></div>
        <div class="metric"><div class="label">Pacotes inválidos</div><div class="value">${summary.invalidBundles}</div></div>
        <div class="metric"><div class="label">api / e2e</div><div class="value">${summary.byProject.api} / ${summary.byProject.e2e}</div></div>
        <div class="metric"><div class="label">Passaram</div><div class="value">${summary.byStatus.passed}</div></div>
        <div class="metric"><div class="label">Falharam</div><div class="value">${summary.byStatus.failed + summary.byStatus.timedOut + summary.byStatus.interrupted}</div></div>
        <div class="metric"><div class="label">Duração total</div><div class="value">${summary.totalDurationMs} ms</div></div>
        <div class="metric"><div class="label">Banco verified / not_queried</div><div class="value">${summary.dbVerifiedCount} / ${summary.dbNotQueriedCount}</div></div>
        <div class="metric"><div class="label">provesNoPersistence: true</div><div class="value">${summary.provesNoPersistenceCount}</div></div>
      </div>
    </header>

    ${warningsHtml}
    ${emptyStateHtml}
    ${renderInvalidSection(invalid, extraDirs)}
    ${indexTableHtml}
    ${cardsHtml}

    <footer>
      Links relativos apontam para os arquivos dentro desta própria pasta (<code>./&lt;project&gt;/&lt;slug&gt;/&lt;arquivo&gt;</code>).
      Headers filtrados por allowlist (<code>accept</code>, <code>content-type</code>); redação de segredos e remoção de caminhos pessoais são <strong>best effort</strong> (use apenas dados sintéticos).
      Relatório vazio pode ser gerado quando não há pacotes.
    </footer>
  </main>
</body>
</html>
`;
}

export function renderScenarioCard(
  bundle: LoadedEvidenceBundle,
  extraDirs: string[] = [],
): string {
  const anchorId = escapeHtml(encodeURIComponent(`${bundle.project}-${bundle.slug}`));
  const badge = statusBadge(bundle, extraDirs);
  return `<article class="card scenario-card" id="${anchorId}">
        <header class="scenario-head">
          <div>
            <h3><span class="project-tag">${safeText(bundle.index.project, extraDirs)}</span> ${safeText(bundle.index.testTitle, extraDirs)}</h3>
            <p class="muted">
              <code>${safeText(bundle.index.specFile, extraDirs)}</code> ·
              slug: <code>${safeText(bundle.slug, extraDirs)}</code> ·
              duração: ${formatSafeNumber(bundle.index.durationMs, extraDirs)} ms ·
              schema: <code>${safeText(bundle.index.schemaVersion, extraDirs)}</code>
            </p>
          </div>
          <span class="${badge.className}">${badge.label}</span>
        </header>

        <section>
          <h4>Manifesto</h4>
          ${renderManifestSection(bundle.manifest, extraDirs)}
        </section>

        <section>
          <h4>Trocas HTTP (${formatSafeNumber(bundle.httpExchanges.length, extraDirs)})</h4>
          ${renderHttpSection(bundle.httpExchanges, extraDirs)}
        </section>

        <section>
          <h4>Verificação no SQLite</h4>
          ${renderDbSection(bundle.db, extraDirs)}
        </section>

        <section>
          <h4>Screenshots</h4>
          ${renderScreenshotsSection(bundle, extraDirs)}
        </section>

        <section>
          <h4>Arquivos do pacote</h4>
          ${renderLinksSection(bundle, extraDirs)}
        </section>
      </article>`;
}

export function generateEvidenceReport(
  options: GenerateEvidenceReportOptions,
): GenerateEvidenceReportResult {
  const evidenceDir = resolve(options.evidenceDir);
  const outputFilePath = resolve(options.outputFilePath ?? join(evidenceDir, "index.html"));
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const extraDirs = [evidenceDir, outputFilePath];
  if (options.workspaceRootDir) {
    extraDirs.push(options.workspaceRootDir);
  }

  const { valid, invalid, warnings } = loadEvidenceBundles(evidenceDir, extraDirs);

  const renderedBundles: LoadedEvidenceBundle[] = [];
  const renderedCards: string[] = [];
  const allInvalid: InvalidEvidenceBundle[] = [...invalid];

  for (const bundle of valid) {
    try {
      renderedCards.push(renderScenarioCard(bundle, extraDirs));
      renderedBundles.push(bundle);
    } catch {
      allInvalid.push({
        project: bundle.project,
        slug: bundle.slug,
        bundleRelDir: bundle.bundleRelDir,
        issues: ["Erro ao renderizar pacote com formato interno inesperado."],
      });
    }
  }

  const summary: EvidenceReportSummary = {
    generatedAt,
    totalBundles: renderedBundles.length + allInvalid.length,
    validBundles: renderedBundles.length,
    invalidBundles: allInvalid.length,
    byProject: {
      api: 0,
      e2e: 0,
      other: 0,
    },
    byStatus: {
      passed: 0,
      failed: 0,
      timedOut: 0,
      interrupted: 0,
      skipped: 0,
    },
    totalDurationMs: 0,
    dbVerifiedCount: 0,
    dbNotQueriedCount: 0,
    provesNoPersistenceCount: 0,
  };

  for (const bundle of renderedBundles) {
    if (bundle.index.project === "api") {
      summary.byProject.api += 1;
    } else if (bundle.index.project === "e2e") {
      summary.byProject.e2e += 1;
    } else {
      summary.byProject.other += 1;
    }

    summary.byStatus[bundle.index.status] += 1;
    summary.totalDurationMs += bundle.index.durationMs;

    if (bundle.db.verificationStatus === "verified") {
      summary.dbVerifiedCount += 1;
      if (bundle.db.provesNoPersistence === true) {
        summary.provesNoPersistenceCount += 1;
      }
    } else {
      summary.dbNotQueriedCount += 1;
    }
  }

  const html = renderHtml({
    summary,
    bundles: renderedBundles,
    renderedCards,
    invalid: allInvalid,
    warnings,
    extraDirs,
  });

  mkdirSync(resolve(outputFilePath, ".."), { recursive: true });
  writeFileSync(outputFilePath, html, "utf8");

  return {
    html,
    outputFilePath,
    summary,
    invalidBundles: allInvalid,
    warnings,
  };
}
