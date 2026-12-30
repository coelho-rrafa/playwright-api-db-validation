# Decisões

## 2026-12-30 — Projeto sintético separado

O projeto nasce separado do template público e de qualquer contexto corporativo. O template guarda o método; este repositório guarda a prova executável.

## 2026-12-30 — Domínio de pedidos com desconto

Pedidos com desconto provam configuração, resolver, API, banco e assert de regra sem carregar contexto de trabalho real.

## 2026-12-30 — Stack enxuta

TypeScript, Node, SQLite local e Playwright. Sem framework pesado na primeira fatia.

## 2026-12-30 — Fatia 1 sem API

A primeira fatia prova configuração, declaração de cenário, resolver, seed e manifesto com testes unitários. API e banco entram na Fatia 2.

## 2026-12-30 — Valores monetários em centavos inteiros

Usei centavos inteiros neste projeto sintético em JavaScript/SQLite para evitar erro de ponto flutuante, manter soma e total exatos, permitir constraints `CHECK` simples no banco e deixar o arredondamento apenas na regra percentual do cupom. Em sistemas reais também se usa decimal fixo em banco/backend (`DECIMAL`, `BigDecimal`, `decimal`), então a massa e a validação devem seguir o padrão monetário oficial de cada projeto.
