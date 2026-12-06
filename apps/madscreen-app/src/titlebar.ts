import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauri } from "@tauri-apps/api/core";

const SVG_NS = "http://www.w3.org/2000/svg";

function glyph(kind: "min" | "max" | "restore" | "close"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 10 10");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1");
  const shape = (tag: string, attrs: Record<string, string>): void => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    svg.append(node);
  };
  if (kind === "min") shape("path", { d: "M0 5.5h10" });
  else if (kind === "max") shape("rect", { x: "0.5", y: "0.5", width: "9", height: "9" });
  else if (kind === "restore") {
    shape("rect", { x: "0.5", y: "2.5", width: "7", height: "7" });
    shape("path", { d: "M2.5 2.5V0.5h7v7h-2" });
  } else shape("path", { d: "M0 0l10 10M10 0L0 10" });
  return svg;
}

/** Barra de título própria: a janela nativa fica sem moldura e tudo se conecta à interface. */
export function installTitlebar(beforeMinimize?: () => Promise<boolean>): void {
  const host = document.querySelector<HTMLElement>("#titlebar");
  if (!host || !isTauri()) {
    host?.remove();
    return;
  }
  document.documentElement.dataset.titlebar = "custom";
  const win = getCurrentWindow();

  const button = (cls: string, label: string, icon: SVGSVGElement, action: () => Promise<void>): HTMLButtonElement => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `titlebar-btn ${cls}`;
    b.ariaLabel = label;
    b.title = label;
    b.append(icon);
    b.addEventListener("click", () => void action().catch(() => undefined));
    return b;
  };

  const drag = document.createElement("div");
  drag.className = "titlebar-drag";
  drag.dataset.tauriDragRegion = "";

  const controls = document.createElement("div");
  controls.className = "titlebar-controls";
  const maxButton = button("", "Maximizar", glyph("max"), () => win.toggleMaximize());
  controls.append(
    button("", "Minimizar", glyph("min"), async () => {
      if (!beforeMinimize || await beforeMinimize()) await win.minimize();
    }),
    maxButton,
    button("close", "Fechar", glyph("close"), () => win.close()),
  );

  const syncMaximized = async (): Promise<void> => {
    const maximized = await win.isMaximized().catch(() => false);
    maxButton.replaceChildren(glyph(maximized ? "restore" : "max"));
    maxButton.title = maxButton.ariaLabel = maximized ? "Restaurar" : "Maximizar";
  };
  void win.onResized(() => void syncMaximized());
  void syncMaximized();

  host.replaceChildren(drag, controls);
}
