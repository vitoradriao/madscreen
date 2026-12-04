# 12 · Bandeja e atalhos (Windows)

![Bandeja e atalhos (Windows)](../telas/12-bandeja-atalhos-windows.png)

**Objetivo:** Controlar a live sem abrir a janela e sem nada sobre o jogo.

## Estrutura
- Painel de 320 px ancorado ao ícone da bandeja: marca, prévia com selo e tempo, quem assiste, conexão, Som do jogo, Pausar imagem, Encerrar live.
- Ícone da bandeja com ponto `live` quando ao vivo.
- A anotação (atalhos) não é interface.

## Estados
- Fora do ar: painel mostra "Você não está ao vivo" e Compartilhar tela.
- Clique fora fecha o painel.

## Teclado
Enter/Espaço no ícone abre; Esc fecha.

## Texto
Igual à 11.

## Windows e Linux
Windows: ícone via `tray-icon` do Tauri; o painel é uma janela sem moldura posicionada pelo retângulo do ícone. Linux: ver 13.

## Critério de aceite visual
Captura no Windows bate com `telas/12-bandeja-atalhos-windows.png` (Windows não verificado neste PR).
