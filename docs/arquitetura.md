# Arquitetura — playwright-api-db-validation

Projeto sintético para provar, em código executável, um método de QA com agente: cenário declara intenção, configuração guarda opções, código resolve e valida, API aplica regra, banco prova persistência e Playwright valida o resultado.

Nenhum dado real entra neste projeto. Domínio, clientes, produtos, cupons e valores são fictícios.

## Domínio sintético

Pedidos com desconto.

Um pedido tem cliente, itens, cupom opcional, forma de pagamento e status. A regra principal é o desconto: percentual, teto, valor mínimo, cupom inválido e total final.

## Fluxo

```text
cenário declara intenção
  cliente + itens + cupom + pagamento + variante
        ↓
configuração guarda opções
  clientes, produtos, cupons, pagamentos, faixas
        ↓
resolver valida e monta
  combinação válida, valores com seed, manifesto
        ↓
API local cria pedido
  aplica desconto e grava no SQLite
        ↓
Playwright valida
  resposta da API + registro no banco + total esperado
```

## Camadas

- `config/` guarda opções permitidas, padrões, faixas e restrições do domínio sintético.
- `src/resolver/` valida a combinação declarada, randomiza valores com seed e gera manifesto.
- `src/api/` expõe API local pequena para criar e consultar pedidos.
- `src/db/` persiste pedidos em SQLite e oferece consultas de validação.
- `tests/unit/` prova resolver, desconto e manifesto sem subir API.
- `tests/api/` prova contrato e regra pela API.
- `tests/e2e/` prova fluxo com Playwright a partir do cenário declarado.
- `docs/` guarda arquitetura, decisões e fatias.
- `test-results/` guarda manifesto e evidências geradas por execução. Não versionar resultado temporário.

## Contratos

- Cenário declara escolha; spec não espalha dado solto.
- Configuração guarda o que pode ser escolhido; resolver decide a combinação final.
- Resolver é determinístico: mesma entrada e mesma seed geram mesmo manifesto.
- API não conhece cenário de teste. Ela recebe pedido resolvido e aplica regra.
- Banco prova persistência. Assert final valida total, desconto, status e registro gravado.
- Campo declarado precisa mudar a saída. Campo sem efeito é placeholder nomeado.
- Variante tem comportamento explícito, não só rótulo.
- Faixa ou limite sem fonte aprovada é placeholder, nunca regra escondida.

## Variantes iniciais

- `sem_cupom`: pedido sem desconto.
- `cupom_valido`: desconto percentual aplicado.
- `cupom_com_teto`: desconto limitado pelo teto do cupom.
- `abaixo_do_minimo`: cupom recusado por valor mínimo não atingido.
- `cupom_invalido`: cupom inexistente ou expirado recusado com erro claro.

## Fatias

1. Documentação, lista de testes, configuração, resolver e manifesto.
2. API local e SQLite criando pedido com desconto.
3. Playwright validando API e banco a partir do cenário declarado.
4. Tela simples somente depois da prova API/banco.
5. README público ligando método e prova executável.

## Regra de construção

Documentação e testes antes do código. Lista de testes aprovada pelo QA antes da implementação. Fatia pequena, diff revisado e checkpoint entre fatias.
