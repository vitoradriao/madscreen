# 02 · Entrar sem Discord

![Entrar sem Discord](../telas/02-entrar-sem-discord.png)

**Objetivo:** Criar conta com convite ou entrar com nome e chave. Mesma tela, trocada por segmentado.

## Estrutura
- Cartão igual ao da 01, com voltar (←) no título.
- Segmentado "Criar conta com convite / Entrar com chave".
- Criar conta: Convite (obrigatório, exceto para a primeira conta do serviço) com o destino confirmado em `online-text`; Nome de usuário com a regra visível antes do envio; botão Criar conta; "ou"; Continuar com Discord neutro.
- Entrar com chave: Nome de usuário, Chave (campo oculto em mono, botão mostrar), ajuda para quem perdeu a chave, Entrar.

## Estados
- Erro de chave: borda 2 px em `text` + ícone + frase ("Nome ou chave não conferem…"). Nada de vermelho.
- Nome em uso: "Esse nome já existe. Tente outro." abaixo do campo.
- Enviando: botão em carregando, campos desabilitados.
- Desabilitado: Criar conta fica a 40 % até haver convite e nome válidos, com a regra visível.

## Teclado
Setas trocam a aba do segmentado. A ordem do DOM segue a ordem visual.

## Texto
Botões dizem a ação: "Criar conta", "Entrar".

## Windows e Linux
Sem diferença. O campo de chave não pode ir para o histórico do autocompletar (`autocomplete="off"`, `spellcheck=false`).

## Critério de aceite visual
Os dois estados da captura batem com `telas/02-entrar-sem-discord.png`; o erro não usa vermelho.
