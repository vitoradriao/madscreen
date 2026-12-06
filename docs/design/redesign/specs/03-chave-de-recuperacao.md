# 03 · Chave de recuperação

![Chave de recuperação](../telas/03-chave-de-recuperacao.png)

**Objetivo:** Mostrar a chave uma única vez e garantir que a pessoa guardou.

## Estrutura
- Cartão central de 600 px: ícone, título em `title` (24 px, cartão de entrada), consequência de perder a chave.
- Caixa tracejada (`border-strong`, traço 6/4) com a chave em Geist Mono 22 px; clique seleciona tudo.
- Copiar chave e Salvar em arquivo (neutros), caixa "Guardei a chave em um lugar seguro", Continuar (principal).

## Estados
- Continuar desabilitado até marcar a caixa.
- Copiado: o botão vira "Copiada" com check por 2 s.
- Salvar em arquivo: diálogo nativo do sistema; nome padrão `madscreen-chave.txt`.

## Teclado
O foco vai para o título ao abrir. Tab: Copiar → Salvar → caixa → Continuar.

## Texto
"Guarde sua chave de recuperação".

## Windows e Linux
Diálogo de salvar nativo nos dois (plugin `dialog` do Tauri). No Linux, o diálogo usa o portal de arquivos quando disponível.

## Critério de aceite visual
Captura bate com `telas/03-chave-de-recuperacao.png`; Continuar começa a 40 %.
