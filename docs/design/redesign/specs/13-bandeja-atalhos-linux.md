# 13 · Bandeja e atalhos no Linux

![Bandeja e atalhos no Linux](../telas/13-bandeja-atalhos-linux.png)

**Objetivo:** Mesmas ações da 12 quando o sistema não deixa posicionar o painel ou não tem bandeja.

## Estrutura
- Caso 1 (com bandeja, StatusNotifierItem): o clique abre o **menu nativo** com estado da live, Pausar imagem, Som do jogo (marcado), Encerrar live, os atalhos ao lado, Abrir controle da live e Sair.
- Caso 2 (sem bandeja ou sem posição): janela comum "Controle da live — madscreen" de 300 px, posicionada pelo sistema.
- Caso 3 (atalhos no Wayland): o portal GlobalShortcuts pede confirmação uma vez; sem portal, Conta > Atalhos avisa (18).

## Estados
- Sem bandeja no primeiro fechamento: diálogo da 22 com o texto do Linux.
- Atalho recusado pelo usuário no portal: Conta > Atalhos mostra "Recusado no sistema" e Registrar de novo.

## Teclado
O menu nativo segue o teclado do sistema.

## Texto
"Abrir controle da live".

## Windows e Linux
Dependência `libayatana-appindicator3` (ou `libappindicator3`) no pacote .deb/.rpm; o AppImage leva junto. Nesta máquina de teste (KDE Plasma, Wayland) existe `libappindicator3` e não existe a `libayatana-appindicator3`: o pacote precisa aceitar as duas. Atalhos: usar o portal `org.freedesktop.portal.GlobalShortcuts` (KDE Plasma 6 tem; alguns GNOME não). `tauri-plugin-global-shortcut` sozinho não funciona no Wayland: só vale como caminho no X11 e no Windows.

## Critério de aceite visual
No KDE Plasma (Wayland): o ícone aparece, o menu nativo tem as cinco ações e Abrir controle da live abre a janela da coluna 2.
