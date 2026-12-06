# 19 · Conta: Atualizações

![Conta: Atualizações](../telas/19-conta-atualizacoes.png)

**Objetivo:** Atualizar sem derrubar a live.

## Estrutura
- Cartão da versão nova: instalado, Ver novidades, barra de download (avança com `transform`, nunca largura) e porcentagem em Geist tabular, aviso quando ao vivo (tom `live-soft`), Instalar quando eu encerrar a live (principal) e Atualizar e reiniciar agora.
- Como atualizar: Procurar atualizações e Baixar sozinho.
- Aviso de atualização no canto (fora da Conta): título, frase, Depois e Atualizar e reiniciar.

## Estados
- Sem atualização: "Você está na versão mais nova" e quando conferiu.
- Falha: "Não foi possível baixar. Tentar de novo".
- Fora do ar: o aviso do ao vivo some e o principal vira Atualizar e reiniciar.

## Teclado
Tab normal; o aviso do canto não rouba foco.

## Texto
"Nada é instalado sem o seu clique."

## Windows e Linux
Windows: atualizador do Tauri (já existe). Linux: AppImage usa o mesmo atualizador; .deb/.rpm mostram o comando do gerenciador de pacotes e não baixam nada.

## Critério de aceite visual
Captura bate com `telas/19-conta-atualizacoes.png`.
