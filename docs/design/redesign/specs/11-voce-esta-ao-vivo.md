# 11 · Você está ao vivo

![Você está ao vivo](../telas/11-voce-esta-ao-vivo.png)

**Objetivo:** Controlar a própria live e ver a saúde dela.

## Estrutura
- Cabeçalho "Sua live" + canal e jogo; Voltar ao canal.
- Sua tela 704 × 396 com "O que o pessoal vê", selo e tempo; controles Som do jogo, Pausar imagem, Trocar fonte e Encerrar live (neutro com borda).
- Painel direito: Assistindo você (lista) e **Saúde da live** (Estável; Quadros, Envio, Atraso até o pessoal, Perdidos).
- Faixa "Pode voltar para o jogo. A live continua." com atalhos e Minimizar madscreen.
- Enquanto isso no # geral (três miniaturas) e **Registro** (eventos com hora, só você vê).

## Estados
- Encerrar: sem diálogo; toast "Live encerrada" com o botão Desfazer por 5 s.
- Pausada: prévia escurecida e "Imagem pausada"; Pausar vira Voltar a imagem.
- Conexão piorou: ver 20 (Baixar para 720p).

## Teclado
Ctrl+Shift+P/M/E globais (ver 18). Na tela: Tab normal.

## Texto
"Encerrar live", "Minimizar madscreen".

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. Minimizar: no Windows vai para a bandeja (12); no Linux segue 13.

## Critério de aceite visual
Captura bate com `telas/11-voce-esta-ao-vivo.png`; Encerrar não é vermelho.
