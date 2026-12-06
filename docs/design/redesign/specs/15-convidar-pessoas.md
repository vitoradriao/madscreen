# 15 · Convidar pessoas

![Convidar pessoas](../telas/15-convidar-pessoas.png)

**Objetivo:** Gerar e copiar um convite em um clique; dono e admin gerenciam os ativos.

## Estrutura
- Diálogo de 520 px sobre o canal com `backdrop`.
- Link em mono com Copiar (principal), confirmação com validade e limite, opções Vale por / Quantas pessoas / Entra no canal.
- Convites ativos (só dono e admin): quem criou, código, usos, validade e Revogar.
- Pronto (neutro).

## Estados
- Gerando: link em esqueleto.
- Revogado: a linha some com toast "Convite revogado" com o botão Desfazer.
- Erro ao gerar: frase + Tentar de novo.

## Teclado
O foco vai para Copiar ao abrir. Esc fecha. O diálogo não fecha sozinho.

## Texto
"Copiado. Vale por 7 dias, até 11/12, para 5 pessoas."

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Área de transferência via plugin `clipboard-manager` nos dois; no Wayland a cópia precisa de foco na janela (normal aqui).

## Critério de aceite visual
Captura bate com `telas/15-convidar-pessoas.png`.
