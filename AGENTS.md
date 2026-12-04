# Trabalhar no madscreen

Leia [CONTRIBUTING.md](CONTRIBUTING.md) e execute os testes do componente alterado.
Envie contribuições por pull request neste repositório. O mantenedor incorpora cada
mudança aceita à árvore de desenvolvimento antes da próxima sincronização pública.
Preserve o histórico, os autores e as tags já publicadas.

As releases do app usam a tag `vX.Y.Z` do código correspondente. Consulte as
[releases oficiais](https://github.com/vitoradriao/madscreen/releases) para obter
o instalador, as assinaturas e as fontes. O canal antigo atende instalações até a 0.1.25.

## Verificação

Rode localmente o que cobre a área alterada antes de abrir o PR e cole os comandos e o
resultado na descrição. Os workflows do GitHub Actions são só manuais (limite de gastos):
não dependa deles nem os dispare.

| Área | Comandos |
|---|---|
| Workspace Rust (`crates/`, `apps/` exceto o app) | `cargo fmt --all --check`; `cargo clippy --workspace --all-targets -- -D warnings`; `cargo test --workspace` |
| Dependências (`Cargo.toml`, `Cargo.lock`) | `cargo deny check` |
| App Tauri (`apps/madscreen-app/src-tauri`, workspace próprio) | `cargo fmt --check`; `cargo clippy --all-targets --features diagnostic-lab -- -D warnings`; `cargo test` |
| Interface do app (`apps/madscreen-app`) | `npm ci`; `npm run build` |
| Viewer (`viewer/`) | `npm test --prefix viewer` |
| Worker (`tools/cloudflare/worker`) | `npm ci`; `npm run typecheck`; `npm test` |
| Só documentação | nenhum |

Captura (WGC, Desktop Duplication), encoders de GPU e o instalador só são verificados no
Windows (máquina Windows ou execução manual dos workflows `CI` e `App`). Fora do Windows,
diga isso em "O que NÃO foi coberto" no PR.

## Limites

- Trabalhe numa branch própria; nunca faça push em `main`, merge, tag ou release.
- Siga as regras de [CONTRIBUTING.md](CONTRIBUTING.md#regras-do-projeto): o jogo vem primeiro,
  sem `unwrap()`/`expect()` em caminho de quadro, `unsafe` só com `// SAFETY:`.
- Preencha o [modelo de PR](.github/PULL_REQUEST_TEMPLATE.md) e não afirme desempenho não medido.
- Nunca adicione segredos, tokens, `.dev.vars` ou perfis de navegador.
