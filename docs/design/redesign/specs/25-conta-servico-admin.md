# 25 · Conta: Serviço de transmissão (admin)

![Conta: Serviço de transmissão (admin)](../telas/25-conta-servico-admin.png)

**Objetivo:** Escolher o provedor das novas lives e ver a saúde do serviço.

## Estrutura
- Provedor: Automático (recomendado), Forçar Cloudflare, Forçar LiveKit; nota de que vale só para lives novas.
- Uso do mês em barra com fonte do dado.
- Sondas com latência em Geist tabular e estado em palavra ("Saudável", "Sem dado").

## Estados
- Sem permissão: a seção não aparece.

## Teclado
Setas no grupo de opções.

## Texto
Estados em palavra, nunca só cor.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas.

## Critério de aceite visual
Captura bate com `telas/25-conta-servico-admin.png`.
