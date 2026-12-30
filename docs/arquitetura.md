# Arquitetura — playwright-api-db-validation

Projeto sintético para provar, em código executável, um fluxo completo de QA com apoio de IA: o cenário declara a intenção, a configuração guarda o que é permitido, o resolver gera um pedido determinístico com manifesto, a API aplica a regra sem conhecer o teste, o SQLite comprova a persistência e o Playwright valida UI, API e banco juntos.

Nenhum dado real entra neste projeto. Domínio, clientes, produtos, cupons e valores são fictícios.

## Domínio sintético

Pedidos com desconto em centavos inteiros.

Um pedido tem cliente, itens, cupom opcional, forma de pagamento, data de referência e status (`CREATED`). A regra principal é o desconto: percentual, teto, valor mínimo, cupom inválido ou expirado e total final.

## Fluxo

```text
cenário declarado (intenção + seed + variante)
        ↓
config/catalog.json (clientes, produtos, cupons, pagamentos, faixas, placeholders)
        ↓
src/resolver/ (valida combinação, aplica seed/overrides, calcula via applyCouponDiscount e gera manifesto)
        ↓
src/web/index.html (tela mínima vanilla opcional: carrega /catalog e envia POST /orders sem conhecer cenário)
        ↓
src/api/ (recebe pedido resolvido sem conhecer cenário/variante/seed, aplica regra e persiste)
        ↓
src/db/ (SQLite local com CHECK, FOREIGN KEY e transação)
        ↓
tests/playwright/ (APIRequestContext + SELECT direto no SQLite)
tests/e2e/ (Chromium headless: UI + API + SELECT direto no SQLite)
        ↓
test-results/evidence/ (pacotes por cenário + relatório HTML estático index.html na raiz)
        ↓
.github/workflows/ci.yml (CI: typecheck + 82 testes em Node 22 + relatório + publicação de artefatos)
```

Nos testes de integração e E2E, a conversão entre manifesto resolvido e entrada da API fica fora de `src/api/`. Assim a aplicação continua sem conhecimento de cenário, variante, `seed` ou manifesto.

## Camadas

- `config/` guarda o catálogo sintético permitido: padrões, faixas, clientes, produtos, formas de pagamento, cupons e placeholders.
- `src/resolver/` valida a combinação declarada, randomiza valores com `seed`, expõe a fonte única `applyCouponDiscount` e gera o manifesto.
- `src/api/` expõe a API HTTP local para servir a tela e o catálogo público, criar e consultar pedidos e mapear erros em formato padronizado.
- `src/db/` define o schema SQLite (`CHECK`, `FOREIGN KEY` e transação) e o repositório de persistência e consulta.
- `src/web/` contém a tela única HTML/CSS/JS vanilla (`index.html`), sem framework nem etapa extra de build.
- `scripts/` reúne os utilitários locais: subir API e tela (`start.ts`), gerar manifesto de exemplo (`generate-sample-manifest.ts`) e gerar o relatório HTML estático de evidências (`evidence-report.ts` / `generate-evidence-report.ts`).
- `tests/unit/` valida catálogo, variantes, desconto, `seed`, manifesto, datas, limites, empacotador/sanitizador e gerador HTML de evidências sem subir API nem banco (39 testes).
- `tests/api/` valida persistência SQLite, contrato e erros HTTP da API e integração resolver → API → banco via `node:test` (22 testes).
- `tests/playwright/` valida API e `SELECT` direto no SQLite com Playwright (`APIRequestContext`, projeto `api`, sem navegador), gerando pacote de evidência por cenário (8 testes).
- `tests/e2e/` valida o fluxo completo pela tela em Chromium headless com Playwright (projeto `e2e`: UI + API + `SELECT` direto no SQLite), gerando pacote de evidência com screenshots (6 testes).
- `tests/evidence/` reúne os testes integrados que reexecutam Playwright (`api` + `e2e`), um cenário controlado de falha E2E e validação do relatório HTML/CLI em diretório isolado em `os.tmpdir()` (7 testes).
- `.github/workflows/` contém `ci.yml`, camada de prova contínua que executa `typecheck`, os 82 testes (`npm run test:all`) e `npm run report:evidence`, publicando evidências (com `index.html`) e relatório HTML como artefatos.
- `docs/` guarda a documentação viva e os registros históricos por fatia.
- `test-results/` guarda artefatos gerados por execução (pacotes e `index.html` em `evidence/`, manifestos, screenshots, traces, report HTML e banco local de `start.ts`), ignorados pelo Git.

## Fronteiras e contratos

- **Separação cenário vs aplicação:** o cenário declara a escolha; o spec não espalha valores mágicos. A API e a tela não conhecem cenário, variante, `seed` ou manifesto, e a API recusa campos de cenário ou totais calculados enviados pelo cliente.
- **Configuração e determinismo:** o catálogo guarda o que pode ser escolhido; o resolver decide a combinação final. Mesma entrada com a mesma `seed` gera o mesmo manifesto.
- **Fonte única de desconto:** a regra de cálculo de cupom mora em `applyCouponDiscount` (`src/resolver/discount.ts`) e é reutilizada pelo resolver e pela API.
- **Validação em camadas:** nos fluxos de integração e E2E, a validação não para na tela nem no status HTTP. Os testes conferem contrato, tipos estritos (incluindo `null` real vs texto/ausência) e `SELECT` direto no SQLite.
- **Sem campo silencioso:** campo declarado sem efeito falha explicitamente ou precisa constar como placeholder nomeado no catálogo e no manifesto.
- **Variante explícita:** cada variante tem comportamento validado em código, não apenas rótulo.
- **Placeholder explícito:** faixa, limite, política ou data sem fonte de negócio aprovada fica marcado como placeholder, nunca como regra escondida.
- **Evidência por cenário (sucesso e falha):** cada teste Playwright gera pacote autocontido e sanitizado (allowlist de headers e sem caminhos pessoais) com prova estrita de persistência ou ausência de gravação baseada em consulta real ao SQLite. O schema dos arquivos e detalhes das fixtures ficam em [playwright-e-testes.md](./playwright-e-testes.md).
- **CI como camada de prova e artefato:** o workflow em [ci.yml](../.github/workflows/ci.yml) executa os 82 testes em Node 22, gera `test-results/evidence/index.html` (`if: ${{ !cancelled() }}`) e publica os 2 artefatos (`evidence` e `playwright-report`) em sucesso e falha (`retention-days: 14`), sem prometer garantias além do escopo sintético local.

## Variantes cobertas

- `sem_cupom`: desconto zero e total igual ao subtotal; usa pagamento padrão quando omitido.
- `cupom_valido`: desconto percentual aplicado com `Math.round`, sem atingir o teto.
- `cupom_com_teto`: desconto limitado pelo teto configurado do cupom.
- `abaixo_do_minimo`: cupom recusado quando o subtotal não atinge o valor mínimo.
- `cupom_invalido`: cupom inexistente ou expirado (contra `referenceDate` fixa) recusado com erro claro.

## Fatias e regra de construção

1. Documentação, lista de testes, configuração, resolver e manifesto.
2. API local e SQLite criando pedido com desconto.
3. Playwright validando API e banco a partir do cenário declarado.
4. Tela simples somente depois da prova API/banco.
5. README público ligando método e prova executável.

Extensão posterior (Fatias E1–E4, R1 e R2): pacote de evidência por cenário em sucesso e falha, workflow de CI publicando evidências e relatório HTML como artefatos, endurecimento de `provesNoPersistence` e cenário controlado de falha E2E, atualização das actions do CI e gerador HTML estático consolidado (`test-results/evidence/index.html`) com CSP restritivo, validação interna tolerante e sanitização *best effort*.

Regra de construção: documentação e lista de testes aprovada antes do código, ciclo em fatia pequena, diff revisado e checkpoint entre fatias.

## Referências relacionadas

- [README.md](../README.md) — visão geral e comandos rápidos.
- [decisoes.md](./decisoes.md) — registro curto das decisões técnicas por fatia.
- [playwright-e-testes.md](./playwright-e-testes.md) — organização dos 82 testes, contrato do pacote/relatório de evidências e detalhes do CI.
- [operacao-local.md](./operacao-local.md) — pré-requisitos, scripts e execução local.
- [limites-e-licoes-ia.md](./limites-e-licoes-ia.md) — limites honestos do escopo sintético e lições práticas.
- [.github/workflows/ci.yml](../.github/workflows/ci.yml) — pipeline de CI e publicação de artefatos.
- Registros históricos de entrega: [fatia-1-testes.md](./fatia-1-testes.md), [fatia-2-testes.md](./fatia-2-testes.md), [fatia-3-testes.md](./fatia-3-testes.md) e [fatia-4-testes.md](./fatia-4-testes.md).
