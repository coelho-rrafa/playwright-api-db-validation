import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createApiServer } from "../src/api/index.js";
import { createOrderRepository, openDatabase } from "../src/db/index.js";
import type { Catalog } from "../src/resolver/index.js";

const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Porta inválida em PORT: "${process.env.PORT}". Use um inteiro entre 1 e 65535.`);
}

const catalogPath = resolve(process.cwd(), "config", "catalog.json");
const dataDir = resolve(process.cwd(), "test-results");
const dbPath = resolve(dataDir, "local-orders.sqlite");

mkdirSync(dataDir, { recursive: true });

const catalog = JSON.parse(readFileSync(catalogPath, "utf8")) as Catalog;
const db = openDatabase(dbPath);
const repository = createOrderRepository(db);
const server = createApiServer({ catalog, repository });

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

server.listen(port, "127.0.0.1", () => {
  console.log(`Servidor local disponível em: http://127.0.0.1:${port}`);
  console.log(`Banco SQLite local (ignorado pelo Git): ${dbPath}`);
});
