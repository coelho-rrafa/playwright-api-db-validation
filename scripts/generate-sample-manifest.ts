import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveScenario, type Catalog } from "../src/resolver/index.js";

const catalogPath = resolve(process.cwd(), "config", "catalog.json");
const outputDir = resolve(process.cwd(), "test-results");
const outputPath = resolve(outputDir, "manifesto-exemplo.json");

const catalog: Catalog = JSON.parse(readFileSync(catalogPath, "utf8"));

const manifest = resolveScenario(
  {
    name: "exemplo-fatia-1-cupom-com-teto",
    variant: "cupom_com_teto",
    customerId: "cust-vip",
    items: [
      {
        productId: "prod-tenis",
        quantity: 1,
      },
      {
        productId: "prod-meia",
        randomize: { quantity: true },
      },
    ],
    couponCode: "DESC20TETO",
    seed: "fatia-1-demo",
    referenceDate: "2026-12-30",
    placeholders: {
      observacaoPlaceholder: "registro-sintetico-sem-efeito-de-regra",
    },
  },
  catalog,
);

mkdirSync(outputDir, { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`Manifesto de exemplo gerado em: ${outputPath}`);
