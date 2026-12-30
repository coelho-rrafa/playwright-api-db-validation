# Fatia 1 — configuração, resolver e manifesto

> **Registro histórico:** este documento registra o escopo e a lista de testes aprovados na entrega da Fatia 1. Para a referência atual do projeto, consulte [arquitetura.md](./arquitetura.md), [decisoes.md](./decisoes.md), os demais documentos vivos em `docs/` e o [README.md](../README.md).

Objetivo: provar que o cenário declara intenção, a configuração guarda opções e o resolver monta um pedido válido, determinístico e rastreável, sem API e sem banco ainda.

## Escopo

Entra:

- catálogo sintético em `config/catalog.json`;
- tipos do cenário declarado;
- resolver que valida combinação e monta pedido resolvido;
- randomização de quantidade/valor dentro de faixas configuradas, com seed;
- manifesto com cenário, escolhas, valores resolvidos e seed;
- testes unitários da lista abaixo.

Não entra:

- API;
- SQLite;
- tela;
- Playwright E2E;
- publicação no GitHub;
- dado real ou contexto corporativo.

## Lista de testes para aprovação

### Configuração e declaração

1. Aceita cenário com cliente, itens, cupom e pagamento existentes no catálogo.
2. Recusa cliente inexistente com erro claro.
3. Recusa produto inexistente com erro claro.
4. Recusa forma de pagamento inexistente com erro claro.
5. Usa padrão configurado quando o cenário omite pagamento.
6. Sobrescrita pontual permitida muda a saída resolvida.
7. Sobrescrita fora da lista permitida é recusada.

### Variantes e desconto

8. `sem_cupom` resolve desconto zero e total igual ao subtotal.
9. `cupom_valido` aplica desconto percentual esperado.
10. `cupom_com_teto` limita o desconto ao teto configurado.
11. `abaixo_do_minimo` recusa cupom quando subtotal não atinge o mínimo.
12. `cupom_invalido` recusa cupom inexistente ou expirado.
13. Variante desconhecida é recusada, sem cair em comportamento padrão escondido.

### Seed, manifesto e efeito de campo

14. Mesma entrada e mesma seed geram manifesto idêntico.
15. Seed diferente pode mudar valores randomizados dentro da faixa configurada.
16. Valor randomizado nunca sai da faixa configurada.
17. Manifesto registra nome do cenário, variante, escolhas, subtotal, desconto, total e seed.
18. Trocar cliente declarado muda o manifesto.
19. Trocar cupom declarado muda desconto e total quando a regra permite.
20. Campo declarado sem efeito na saída falha no teste ou é nomeado placeholder explícito.

## Critério de pronto da Fatia 1

- Lista de testes aprovada antes do código.
- Testes unitários escritos antes da implementação ou junto dela em TDD.
- Suíte da Fatia 1 verde localmente.
- Manifesto de exemplo gerado e conferido.
- Diff pequeno, sem API, banco, tela ou dado real.
- Checkpoint com o QA antes da Fatia 2.
