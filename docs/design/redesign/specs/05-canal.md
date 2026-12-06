# 05 · Canal

![Canal](../telas/05-canal.png)

**Objetivo:** Ver quem está ao vivo e começar a assistir com um clique.

## Estrutura
- Rail de servidores 72 px (`bg-rail`): marca m., Amigos, servidores em tint com traço à esquerda no atual e ponto `live` quando há live lá, + tracejado.
- Barra lateral 264 px (`bg-sidebar`): servidor com menu, Convidar pessoas, "Canais" com "3 ao vivo" em `live-text` (sem ponto), "Ao vivo no servidor" (pilha de avatares), cartão Sua live (fora do ar: "Você não está ao vivo" + jogo aberto detectado + Compartilhar tela), conta.
- Conteúdo: cabeçalho `# geral` em `title` + "3 ao vivo, 8 online" + Membros; live em destaque 704 × 396 (`r-lg`, 14 px) com selo, tempo, espectadores, avatar 48, nome `title`, resolução, título da live em `on-image-2`, Assistir (principal) e Abrir ao lado; outras lives do canal à direita (336 px); Em outros servidores (título da live em cima, "Gui em Ranqueada, # geral" embaixo); o cartão de convite só aparece quando não há live em destaque (v3.1); Online agora com a atividade de cada pessoa.
- Fundo ambiente feito da prévia da live em destaque (imagem parada).

## Estados
- Vazio: ver 20 ("Ninguém ao vivo no # geral").
- Carregando: ver 06 (esqueleto parado).
- Sem imagem nova há mais de 30 s: miniatura a 40 % e pílula "Sem imagem nova".
- Hover na miniatura: borda `border-on-image` e Assistir aparece; foco igual ao hover + anel.

## Teclado
F6 pula rail → barra lateral → conteúdo. Setas na lista de canais e de servidores. Enter abre/assiste.

## Texto
"Assistir", "Copiar convite", "Online agora — 4 fora de live" no padrão de contagem.

## Windows e Linux
Interface em `apps/madscreen-app/src`, igual nos dois sistemas: WebView2 no Windows, WebKitGTK no Linux. Fontes Geist e Geist Mono empacotadas em `public/fonts` (sem CDN). Barra de título própria (`titlebar.ts`) com minimizar, maximizar e fechar desenhados, nos dois sistemas. O fundo ambiente: reduzir a prévia para 32 × 18 e esticar com `image-rendering: auto` em vez de `filter: blur` (mais leve no WebKitGTK).

## Critério de aceite visual
Captura bate com `telas/05-canal.png` com no máximo 4 px de desvio de grade; vermelho só nos selos, pontos e anéis de ao vivo.
