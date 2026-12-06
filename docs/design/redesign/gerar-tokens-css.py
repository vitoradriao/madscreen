#!/usr/bin/env python3
"""Gera tokens.css a partir de tokens.json. Uso: python3 gerar-tokens-css.py"""
import json, pathlib
aqui = pathlib.Path(__file__).parent
d = json.loads((aqui / "tokens.json").read_text(encoding="utf-8"))
temas = {"dark": ':root, [data-theme="dark"]', "light": '[data-theme="light"]', "contrast": '[data-theme="contrast"]'}
saida = ["/* madscreen v3.1 — gerado a partir de tokens.json por gerar-tokens-css.py. Não edite à mão. */", ""]
fam = d["type"]["families"]
for f in d["type"]["fonts"]:
    saida += ["@font-face {", f'  font-family: "{f["family"]}";', f'  src: url("/{f["file"]}") format("woff2");',
              f'  font-weight: {f["weight"]};', "  font-style: normal;", "  font-display: block;", "}", ""]
for tema, seletor in temas.items():
    saida.append(seletor + " {")
    for t in d["color"]["tokens"]:
        saida.append(f'  --{t["name"]}: {t["value"][tema]};')
    for t in d["shadow"]["tokens"]:
        saida.append(f'  --{t["name"]}: {t["value"][tema]};')
    saida += ["}", ""]
saida.append(":root {")
for t in d["color"]["identity"]["tokens"]:
    saida.append(f'  --{t["name"]}: {t["value"]};')
    saida.append(f'  --{t["name"]}-fg: {t["fg"]};')
saida += [f'  --font-sans: {fam["sans"]};', f'  --font-mono: {fam["mono"]};']
for s in d["type"]["styles"]:
    saida.append(f'  --fs-{s["name"]}: {s["fontSize"]};')
    saida.append(f'  --fw-{s["name"]}: {s["fontWeight"]};')
    saida.append(f'  --lh-{s["name"]}: {s["lineHeight"]};')
    if "letterSpacing" in s:
        saida.append(f'  --ls-{s["name"]}: {s["letterSpacing"]};')
for grupo in ("spacing", "radius", "blur", "motion", "size", "z", "opacity"):
    for t in d[grupo]["tokens"]:
        saida.append(f'  --{t["name"]}: {t["value"]};')
saida += ["}", "", "@media (prefers-reduced-motion: reduce) {", "  :root { --dur-fast: 0ms; --dur-base: 0ms; --dur-slow: 0ms; --dur-hover-in: 0ms; --dur-hover-out: 0ms; --dur-press: 0ms; --dur-image-in: 0ms; --dur-image-out: 0ms; --image-zoom: 1; }", "}", ""]
saida += ["/* Vidro: sempre com prefixo e fallback sólido (WebKitGTK no Linux, WebView2 no Windows). */",
          ".glass { background: var(--glass-solid); }",
          "@supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {",
          "  .glass { background: var(--glass); -webkit-backdrop-filter: blur(var(--blur-glass)); backdrop-filter: blur(var(--blur-glass)); }",
          "}",
          '[data-glass="solid"] .glass { background: var(--glass-solid); -webkit-backdrop-filter: none; backdrop-filter: none; }', ""]
(aqui / "tokens.css").write_text("\n".join(saida), encoding="utf-8", newline="\n")
