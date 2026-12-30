import { isAbsolute, relative } from "node:path";
import { getEvidenceRootDir } from "../tests/playwright/evidence.js";
import { generateEvidenceReport } from "./evidence-report.js";

const evidenceDir = getEvidenceRootDir();
const result = generateEvidenceReport({ evidenceDir });

const relOut = relative(process.cwd(), result.outputFilePath);
const displayOut =
  relOut.length > 0 && !relOut.startsWith("..") && !isAbsolute(relOut)
    ? relOut.replace(/\\/g, "/")
    : "index.html";

console.log(`Relatório de evidências gerado em: ${displayOut}`);
console.log(
  `Cenários válidos: ${result.summary.validBundles} (api: ${result.summary.byProject.api}, e2e: ${result.summary.byProject.e2e}) | Pacotes inválidos: ${result.summary.invalidBundles}`,
);

for (const warning of result.warnings) {
  console.warn(`Aviso: ${warning}`);
}
