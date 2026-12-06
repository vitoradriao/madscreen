# 22 · Menus e diálogos

![Menus e diálogos](../telas/22-menus-e-dialogos.png)

**Objetivo:** Menus curtos e diálogos que dizem a consequência. Título de diálogo e de menu em `h2` (17 px).

## Estrutura
- Menu do servidor (dono), menu de um membro (admin), opções do canal.
- Apagar servidor: pergunta, consequência, digitar o nome, Apagar servidor só habilita com o nome certo.
- Renomear servidor.
- Primeiro fechamento (bandeja) com a variante do Linux.
- Limite de 2 lives com Trocar.

## Estados
- Itens que a pessoa não pode usar não aparecem (só o dono vê Apagar servidor).

## Teclado
Setas no menu, Enter escolhe, Esc fecha e devolve o foco.

## Texto
Destrutivo: pergunta + consequência + mesmo verbo no botão.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Menus são HTML (não nativos), iguais nos dois.

## Critério de aceite visual
Capturas batem com `telas/22-menus-e-dialogos.png`.
