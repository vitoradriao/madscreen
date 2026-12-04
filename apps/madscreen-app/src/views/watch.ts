import type { FriendView, InviteDestination } from "@shared/client";
import { icon } from "@shared/icons";
import { createWatchLayout, type WatchLayout } from "@shared/ui";
import { el, svg, type View } from "../dom";
import { client } from "../session";
import { exitNativeFullscreen, toggleFullscreen } from "./fullscreen";
import { openMiniPlayer } from "../mini-player";

export interface WatchView extends View {
  watch(friend: Pick<FriendView, "username" | "displayName">, chooseAnother?: boolean): void;
  panel: WatchLayout;
  compact: HTMLElement;
}

/** Até duas transmissões pelo provedor selecionado no Worker, também em segundo plano. */
export function createWatchView(onExpand: () => void, onAdd: () => void, onBack: (destination: InviteDestination | null, friendId: string | undefined) => void): WatchView {
  const expand = el("button", { class: "btn ghost sm", type: "button", textContent: "Voltar para Assistir" });
  expand.addEventListener("click", () => {
    onExpand();
    panel.root.focus({ preventScroll: true });
  });
  const collapse = el("button", { class: "btn ghost sm", type: "button", textContent: "Recolher player" });
  collapse.setAttribute("aria-expanded", "true");
  const compact = el("aside", { class: "watch-compact", hidden: true }, el("div", { class: "watch-compact-head row" }, expand, collapse));
  function setCollapsed(folded: boolean): void {
    compact.classList.toggle("collapsed", folded);
    collapse.textContent = folded ? "Mostrar vídeo" : "Recolher player";
    collapse.setAttribute("aria-expanded", String(!folded));
  }
  collapse.addEventListener("click", () => setCollapsed(!compact.classList.contains("collapsed")));
  compact.setAttribute("aria-label", "Transmissão em reprodução");
  const panel = createWatchLayout(client, {
    onAdd,
    toggleFullscreen,
    exitNativeFullscreen,
    popout: openMiniPlayer,
    onLeave: clear,
    onBack: (destination, friendId) => { clear(); onBack(destination, friendId); },
  });
  panel.root.tabIndex = -1;
  const empty = el(
    "div",
    { class: "empty-main fade-in" },
    svg(icon("monitor")),
    el("h2", {}, "Escolha uma transmissão ao vivo"),
    el("p", { class: "small", textContent: "Escolha um canal na barra de cima e use Assistir na live de um amigo." }),
  );
  const browse = el("button", { class: "btn primary", type: "button", textContent: "Explorar canais" });
  browse.addEventListener("click", onAdd);
  empty.append(browse);
  const root = el("section", { class: "view view-wide watch-view" }, empty);
  let started = false;
  let visible = false;
  function clear(): void {
    started = false;
    compact.hidden = true;
    root.replaceChildren(empty);
  }
  return {
    root,
    panel,
    compact,
    dispose: () => {
      compact.hidden = true;
      panel.dispose();
    },
    watch(friend, chooseAnother) {
      started = true;
      if (chooseAnother && panel.count === 1) setCollapsed(true);
      (visible ? root : compact).append(panel.root);
      if (visible) empty.remove();
      compact.hidden = visible;
      panel.watch(friend);
      if (visible) panel.root.focus({ preventScroll: true });
    },
    show: () => {
      visible = true;
      compact.hidden = true;
      if (started) root.replaceChildren(panel.root);
      panel.setExpanded(true);
    },
    hide: () => {
      visible = false;
      panel.setExpanded(false);
      if (started) {
        for (const help of panel.root.querySelectorAll<HTMLDetailsElement>(".watch-diagnostics")) help.open = false;
        compact.append(panel.root);
        compact.hidden = false;
      }
    },
  };
}
