# Operação local

Este documento reúne pré-requisitos, scripts, execução manual e avisos conhecidos para rodar o projeto localmente no Windows (PowerShell).

## Pré-requisitos

- **Node.js `>= 22.13.0`** (definido em `engines.node` no [package.json](../package.json); testado com `v22.15.0`).
- **Windows PowerShell:** use `npm.cmd` e `npx.cmd` porque a `ExecutionPolicy` pode bloquear scripts `.ps1`.
- **Chromium do Playwright:** necessário para `test:e2e`, `test:evidence` e `test:all` (`test:evidence` reexecuta Playwright `api` + `e2e` e um cenário controlado de falha E2E). Os testes unitários, de API/banco e Playwright `api` não precisam de navegador.

## Instalação inicial

```powershell
# 1. Instalar dependências de desenvolvimento (typescript, @types/node, @playwright/test)
npm.cmd install

# 2. Instalar somente o Chromium (opcional se você não rodar E2E)
npx.cmd playwright install chromium
```

## Premissa de diretório raiz

Execute todos os comandos a partir da raiz do repositório. Os arquivos [start.ts](../scripts/start.ts), [generate-sample-manifest.ts](../scripts/generate-sample-manifest.ts), [server.ts](../src/api/server.ts) e [fixtures.ts](../tests/playwright/fixtures.ts) resolvem `config/catalog.json`, `src/web/index.html` e `test-results/` com base em `process.cwd()`.

## Scripts disponíveis (`package.json`)

| Comando | O que executa |
| --- | --- |
| `npm.cmd run typecheck` | `tsc --noEmit` (checagem estrita de tipos). |
| `npm.cmd run build` | `tsc` (compila TypeScript para `dist/`). |
| `npm.cmd start` | Compila e sobe API + tela em `http://127.0.0.1:3000`. |
| `npm.cmd run test:unit` | Compila e roda os 39 testes unitários (`node:test`), incluindo o empacotador e o gerador de relatório de evidências. |
| `npm.cmd run test:api` | Compila e roda os 22 testes de SQLite, API e integração (`node:test`). |
| `npm.cmd test` | Compila e roda os 61 testes `node:test` (`unit` + `api`). |
| `npm.cmd run test:pw` | Compila e roda os 8 testes Playwright de API + SQLite (`--project=api`, sem navegador). |
| `npm.cmd run test:e2e` | Compila e roda os 6 testes Playwright E2E (`--project=e2e`, Chromium headless). |
| `npm.cmd run test:evidence` | Compila e roda os 7 testes integrados de evidência e relatório (`node:test`); **reexecuta Playwright (`api` + `e2e`) e um cenário controlado de falha E2E (exige Chromium)** com saída e `PLAYWRIGHT_HTML_REPORT` isolados em `os.tmpdir()`. |
| `npm.cmd run test:all` | Compila e roda os 82 testes (61 `node:test` + 8 Playwright `api` + 6 Playwright `e2e` + 7 integrados de evidência). **Custa cerca de 2× nas partes Playwright/E2E** porque `test:evidence` reexecuta o Playwright. |
| `npm.cmd run report:evidence` | Compila e gera o relatório HTML estático em `test-results/evidence/index.html` a partir dos pacotes já existentes em `test-results/evidence/`. |
| `npm.cmd run manifest:sample` | Compila e gera `test-results/manifesto-exemplo.json`. |

## Subir API e tela localmente (`scripts/start.ts`)

```powershell
npm.cmd start
```

- Escuta em `127.0.0.1:3000` por padrão.
- Aceita a variável de ambiente `PORT` (precisa ser um inteiro entre `1` e `65535`; valores inválidos interrompem a inicialização).
- Grava os pedidos em `test-results/local-orders.sqlite` (cria `test-results/` se ainda não existir).
- Encerra servidor HTTP e conexão SQLite em `SIGINT` e `SIGTERM`.

Exemplo trocando a porta no PowerShell:

```powershell
$env:PORT = "3100"
npm.cmd start
```

## Gerar relatório HTML de evidências (`scripts/generate-evidence-report.ts`)

```powershell
npm.cmd run report:evidence
```

Lê os pacotes já gravados em `test-results/evidence/` (ou no diretório definido em `EVIDENCE_OUTPUT_DIR`) e gera um único arquivo HTML estático em `test-results/evidence/index.html` com links relativos `./<project>/<slug>/<arquivo>`, sem reexecutar testes e sem versionar artefatos brutos. Se não houver pacotes, gera um relatório vazio válido com aviso explícito. Pacotes locais antigos ou de testes renomeados continuam aparecendo até limpeza manual de `test-results/evidence/` (no CI o diretório começa limpo).

## Gerar manifesto de exemplo (`scripts/generate-sample-manifest.ts`)

```powershell
npm.cmd run manifest:sample
```

Executa `resolveScenario` para o cenário sintético `exemplo-fatia-1-cupom-com-teto` (`variant: "cupom_com_teto"`, `seed: "fatia-1-demo"`) e salva o JSON formatado em `test-results/manifesto-exemplo.json`.

## Diretórios gerados e `.gitignore`

O arquivo [.gitignore](../.gitignore) ignora: `node_modules/`, `dist/`, `test-results/`, `*.db*`, `*.sqlite*`, `*.log`, `.DS_Store` e `Thumbs.db`.

## Avisos conhecidos

- **`ExperimentalWarning` do `node:sqlite`:** ao rodar testes, `start` ou scripts que abrem o SQLite nativo do Node `22.13+`, o runtime exibe aviso de recurso experimental no console. Isso é esperado neste projeto.
- **Execução de `test:e2e`, `test:evidence` ou `test:all` sem Chromium:** falha indicando navegador ausente até que `npx.cmd playwright install chromium` seja executado.
- **Execução dupla de Playwright em `test:all`:** por incluir `test:evidence`, `test:all` executa as camadas Playwright/E2E duas vezes (~2× de custo nessas camadas).
- **Pacotes antigos locais em `test-results/evidence/`:** `evidence.ts` limpa apenas a pasta do próprio teste ao rodar; se quiser um relatório local sem sobras de testes renomeados ou removidos, apague `test-results/evidence/` antes de rodar a suíte e `report:evidence`.
- **Execução fora da raiz:** pode falhar ao abrir `config/catalog.json` ou `src/web/index.html` por depender de `process.cwd()`.

## Referências relacionadas

- [playwright-e-testes.md](./playwright-e-testes.md) — o que cada comando de teste valida, evidências e pipeline de CI.
- [sqlite.md](./sqlite.md) — arquivo `local-orders.sqlite` e bancos temporários dos testes.
- [api.md](./api.md) — rotas disponíveis quando o servidor sobe.
- [tela.md](./tela.md) — interface acessada em `http://127.0.0.1:3000`.
- [README.md](../README.md) — visão geral e quickstart.
