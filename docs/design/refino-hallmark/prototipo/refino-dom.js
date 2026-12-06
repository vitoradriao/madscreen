// Só para capturas do protótipo: mantém o CSS do refino por último, troca " · " por espaço estruturado
// e, com PREVIAS, coloca imagens de exemplo nas miniaturas. Nada disso vai para o produto.
(() => {
  const CSS = __REFINO_CSS__;
  const PREVIEWS = __PREVIEWS__;
  const style = document.createElement("style");
  style.id = "refino-last";
  style.textContent = CSS;
  const keepLast = () => { if (document.head && document.head.lastElementChild !== style) document.head.append(style); };
  const SEP = /\s+·\s+/; // travessão em título é texto da pessoa: fica
  const skip = node => node.parentElement?.closest("script, style, textarea, input, [contenteditable], .refino-sep, video, canvas, .stage .center-note");
  const splitText = root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const hits = [];
    while (walker.nextNode()) { const n = walker.currentNode; if (SEP.test(n.nodeValue) && !skip(n)) hits.push(n); }
    for (const node of hits) {
      const parts = node.nodeValue.split(SEP);
      const host = node.parentElement;
      const discovery = host?.matches(".channel-discovery-name b, .channel-discovery-name > b");
      const frag = document.createDocumentFragment();
      parts.forEach((part, i) => {
        if (i > 0) {
          if (discovery) { const b = document.createElement("span"); b.className = "refino-break"; b.textContent = part; frag.append(b); return; }
          if (/\p{L}{2}/u.test(parts[i - 1]) && /\p{L}{2}/u.test(part)) { frag.append(document.createTextNode(", ")); frag.append(document.createTextNode(part)); return; }
          const s = document.createElement("span"); s.className = "refino-sep"; s.setAttribute("aria-hidden", "true"); frag.append(s);
        }
        frag.append(document.createTextNode(part));
      });
      node.replaceWith(frag);
    }
  };
  const nameOf = tile => {
    const card = tile.closest(".channel-discovery-card") || tile.closest(".channel-featured, .channel-live-pick") || tile;
    const who = card.querySelector(".who b, .channel-discovery-name b");
    return (who?.firstChild?.nodeValue || who?.textContent || "").trim().split(/\s/)[0];
  };
  const paint = () => {
    if (!PREVIEWS) return;
    for (const tile of document.querySelectorAll(".channel-live-card.tile, .channel-discovery-card .tile")) {
      if (tile.querySelector(":scope > .refino-preview")) continue;
      const url = PREVIEWS[nameOf(tile)];
      if (!url) continue;
      const layer = document.createElement("div");
      layer.className = "refino-preview";
      layer.style.cssText = `position:absolute;inset:0;z-index:0;background:linear-gradient(to top, rgb(7 8 11 / .78), rgb(7 8 11 / 0) 58%), linear-gradient(to bottom, rgb(7 8 11 / .45), rgb(7 8 11 / 0) 30%), url(${url}) center / cover no-repeat;`;
      if (getComputedStyle(tile).position === "static") tile.style.position = "relative";
      tile.prepend(layer);
      for (const child of tile.children) if (child !== layer && getComputedStyle(child).position !== "static") child.style.zIndex = "1";
    }
  };
  let queued = false;
  const run = () => { queued = false; keepLast(); if (document.body) { splitText(document.body); paint(); } };
  new MutationObserver(() => { if (!queued) { queued = true; queueMicrotask(run); } })
    .observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  document.addEventListener("DOMContentLoaded", run);
  run();
})();
