import { icon } from "@shared/icons";
import { el, svg } from "../dom";
import type { UpdateController, UpdateStatus } from "../updates";

export interface UpdateNotice {
  root: HTMLElement;
  /** Informa se há transmissão local em andamento, para avisar antes de reiniciar. */
  setLive(live: boolean): void;
  dispose(): void;
}

/**
 * Aviso flutuante de versão nova, no canto inferior direito, visível em qualquer aba.
 * "Depois" esconde até a próxima consulta automática (a cada hora) achar a versão de novo.
 * Nada é baixado ou instalado sem o clique em Atualizar e reiniciar.
 */
export function createUpdateNotice(updates: UpdateController): UpdateNotice {
  const root = el("aside", { class: "update-notice", hidden: true });
  root.setAttribute("aria-live", "polite");
  root.setAttribute("aria-label", "Atualização do madscreen");
  let live = false;
  let dismissed: UpdateStatus | null = null;
  let current: UpdateStatus = updates.status;
  let lastAvailable: Extract<UpdateStatus, { kind: "available" }> | null = current.kind === "available" ? current : null;

  const button = (label: string, kind: string, onClick: () => void): HTMLButtonElement => {
    const node = el("button", { class: kind ? `btn sm ${kind}` : "btn sm", type: "button", textContent: label });
    node.addEventListener("click", onClick);
    return node;
  };
  const activeStatus = (): UpdateStatus => current.kind === "downloading" && current.background && lastAvailable ? lastAvailable : current;
  const later = (): HTMLButtonElement => button("Depois", "", () => { dismissed = activeStatus(); render(); });
  const head = (iconName: "download" | "refresh", title: string, sub: string, closable: boolean): HTMLElement => {
    const close = closable ? button("", "ghost icon-only", () => { dismissed = activeStatus(); render(); }) : null;
    if (close) { close.append(svg(icon("x", "sm"))); close.setAttribute("aria-label", "Fechar aviso"); }
    return el("div", { class: "update-head" }, svg(icon(iconName)), el("div", { class: "grow" }, el("strong", { textContent: title }), el("span", { class: "muted small", textContent: sub })), close);
  };

  function render(): void {
    const status = activeStatus();
    root.classList.remove("error");
    if (status.kind === "available") {
      if (dismissed === status) { root.hidden = true; return; }
      root.replaceChildren(
        head("download", `madscreen ${status.version} disponível`,
          live ? "Você está ao vivo. A instalação espera você encerrar." : "Leva menos de 1 minuto. A janela reinicia.", true),
        el("div", { class: "update-actions" }, later(),
          live ? button("Instalar ao encerrar a live", "primary", () => updates.scheduleInstall())
            : button("Atualizar e reiniciar", "primary", () => { void updates.install(); })),
      );
      root.hidden = false;
      return;
    }
    if (status.kind === "scheduled") {
      root.replaceChildren(head("download", `Atualização ${status.version} agendada`, "O app será atualizado quando você encerrar a live.", false),
        el("div", { class: "update-actions" }, button("Cancelar", "ghost", () => updates.cancelInstall())));
      root.hidden = false;
      return;
    }
    if (status.kind === "downloading") {
      const label = status.percent === null ? `${status.megabytes.toFixed(1)} MB` : `${status.percent}%`;
      const bar = el("div", { class: "update-bar" }, el("span", {}));
      (bar.firstElementChild as HTMLElement).style.transform = `scaleX(${Math.max(0, Math.min(100, status.percent ?? 0)) / 100})`;
      root.replaceChildren(head("download", `Baixando a ${status.version}… ${label}`, "Você pode continuar usando o app.", false), bar);
      root.hidden = false;
      return;
    }
    if (status.kind === "installing") {
      root.replaceChildren(head("refresh", `Instalando a ${status.version}`, "O madscreen vai fechar e abrir de novo.", false));
      root.hidden = false;
      return;
    }
    if (status.kind === "error" && status.stage === "install") {
      root.classList.add("error");
      root.replaceChildren(
        head("download", "Não foi possível atualizar", `${status.message}. Nada foi instalado.`, true),
        el("div", { class: "update-actions" }, later(), button("Tentar de novo", "", () => { void updates.install(); })),
      );
      root.hidden = dismissed === status;
      return;
    }
    // Ocioso, consultando, já atualizado ou falha de consulta: sem aviso flutuante (a aba Conta mostra).
    root.hidden = true;
  }

  const unsubscribe = updates.subscribe(status => { if (status.kind === "available") lastAvailable = status; current = status; render(); });
  return {
    root,
    setLive(next) {
      if (next === live) return;
      live = next;
      render();
    },
    dispose() { unsubscribe(); root.remove(); },
  };
}
