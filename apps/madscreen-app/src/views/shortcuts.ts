import { invoke, isTauri } from "@tauri-apps/api/core";
import { el, svg } from "../dom";
import { icon } from "@shared/icons";
import { setWatchKey, watchKey, type WatchAction } from "@shared/watch-keys";

const actions = ["Pausar e voltar a imagem", "Ligar e desligar o som do jogo", "Encerrar a live (desfaz em 5 s)"];
const defaults = ["Ctrl+Shift+P", "Ctrl+Shift+M", "Ctrl+Shift+E"];
const storageKey = "ms.live-shortcuts";
const states = {
  registered: "Registrado",
  in_use: "Em uso por outro app",
  refused: "Recusado no sistema",
  unavailable: "Indisponível nesta sessão",
} as const;
type BindingState = keyof typeof states;
type Platform = "native" | "portal" | "unavailable";
let activeBindings: (string | null)[] = [null, null, null];
export function registeredLiveShortcuts(): readonly (string | null)[] { return activeBindings; }
/** Combinações configuradas para mostrar no painel; usa o que já foi registrado quando existe. */
export function liveShortcutBindings(): readonly string[] {
  return savedBindings().map((saved, index) => activeBindings[index] ?? saved);
}

function savedBindings(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(saved) && saved.length === defaults.length && saved.every(key => typeof key === "string")) return saved;
  } catch { /* Preferência ausente ou inválida. */ }
  return defaults.slice();
}

export function createShortcutSettings(): HTMLElement {
  let bindings = savedBindings();
  let platform: Platform = "unavailable";
  let busy = false;
  let portalRegistered = false;
  const note = el("p", { class: "small muted", role: "status" });
  const register = el("button", { class: "btn primary", type: "button", hidden: true }, "Registrar no sistema");
  const bannerTitle = el("strong");
  const bannerText = el("span", { class: "small muted" });
  const banner = el("div", { class: "shortcut-banner", hidden: true },
    svg(icon("keyboard")), el("div", { class: "grow" }, bannerTitle, bannerText), register);
  const cases = el("aside", { class: "shortcut-cases" },
    el("h5", {}, "Outros casos"),
    el("p", {}, "Windows: sem banner; os atalhos valem assim que você salva."),
    el("p", {}, "Linux X11: igual ao Windows."),
    el("p", {}, "Wayland sem o portal de atalhos (alguns GNOME): banner diz \u201cAtalhos dentro do jogo n\u00e3o funcionam nesta sess\u00e3o\u201d e sugere usar a bandeja ou o painel da live. Nada de prometer o que o sistema n\u00e3o deixa."));
  const warn = el("p", { class: "shortcut-warn", hidden: true });
  const global = el("div", { class: "stack shortcut-rows" });
  const local = el("div", { class: "stack shortcut-rows" });
  const rows: HTMLElement[] = [];
  const buttons: HTMLButtonElement[] = [];
  const outcomes: HTMLElement[] = [];
  const render = (): void => {
    global.classList.toggle("unavailable", platform === "unavailable");
    banner.hidden = platform !== "portal";
    register.hidden = platform !== "portal";
    register.disabled = busy;
    for (const [index, button] of buttons.entries()) {
      button.disabled = busy || platform === "unavailable";
      button.replaceChildren(...bindings[index]!.split("+").map(part => el("kbd", { class: "kbd" }, part)), svg(icon("pencil", "sm")));
    }
  };
  const clearConflict = (): void => {
    buttons.forEach(button => button.classList.remove("conflict"));
    warn.hidden = true;
  };
  async function apply(candidate: string[], edited?: number): Promise<void> {
    if (busy || platform === "unavailable") return;
    busy = true;
    render();
    try {
      const statuses = await invoke<BindingState[]>("configure_live_shortcuts", { bindings: candidate });
      const unavailable = statuses.every(status => status === "unavailable");
      if (platform === "portal" && !statuses.includes("in_use") && !(statuses.length === bindings.length && statuses.every(status => status === "registered"))) {
        clearConflict();
        if (portalRegistered) {
          note.textContent = "Recusado no sistema. Os atalhos anteriores foram mantidos.";
        } else if (unavailable) {
          platform = "unavailable";
          note.textContent = "Atalhos dentro do jogo não funcionam nesta sessão. Use a bandeja ou o controle da live.";
        } else {
          outcomes.forEach(outcome => { outcome.textContent = states.refused; });
          note.textContent = "Recusado no sistema. Registre novamente para ativar os três atalhos.";
        }
        return;
      }
      if (edited !== undefined && statuses[edited] !== "registered") {
        note.textContent = `${states[statuses[edited] ?? "unavailable"]}. O atalho anterior foi mantido.`;
        return;
      }
      outcomes.forEach((outcome, index) => { outcome.textContent = states[statuses[index] ?? "unavailable"]; });
      clearConflict();
      let shownWarn = false;
      statuses.forEach((status, index) => {
        if (status !== "in_use") return;
        buttons[index]?.classList.add("conflict");
        if (!shownWarn) {
          shownWarn = true;
          rows[index]?.after(warn);
          warn.replaceChildren(svg(icon("alert", "sm")), `${candidate[index]} já é de outro programa. Escolha outra tecla; o madscreen não rouba atalhos.`);
          warn.hidden = false;
        }
      });
      if (statuses.some(status => status === "registered")) {
        portalRegistered = platform === "portal";
        note.textContent = "";
        const confirmed = bindings.map((binding, index) => statuses[index] === "registered" ? candidate[index]! : binding);
        try {
          localStorage.setItem(storageKey, JSON.stringify(confirmed));
          bindings = confirmed;
          activeBindings = confirmed.map((binding, index) => statuses[index] === "registered" ? binding : null);
          window.dispatchEvent(new Event("live-shortcuts-changed"));
        } catch {
          await invoke("configure_live_shortcuts", { bindings });
          note.textContent = "Não foi possível salvar os atalhos. Tente novamente.";
        }
      }
    } catch {
      if (!portalRegistered) outcomes.forEach(outcome => { outcome.textContent = states.refused; });
      note.textContent = portalRegistered ? "Não foi possível registrar. Os atalhos anteriores foram mantidos."
        : "Não foi possível registrar os atalhos no sistema.";
    } finally { busy = false; render(); }
  }
  for (const [index, action] of actions.entries()) {
    const button = el("button", { class: "btn mono shortcut-key-btn", type: "button", ariaLabel: `Alterar atalho: ${action}` });
    const status = el("span", { class: "small muted", role: "status" }, states.unavailable);
    buttons.push(button);
    outcomes.push(status);
    let recording = false;
    button.addEventListener("click", () => {
      recording = true;
      button.textContent = "Pressione a combinação, Esc cancela";
    });
    button.addEventListener("blur", () => { if (recording) { recording = false; render(); } });
    button.addEventListener("keydown", event => {
      if (!recording || event.repeat) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        recording = false;
        render();
        return;
      }
      if (!/^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2]))$/.test(event.code)) return;
      event.preventDefault();
      event.stopPropagation();
      const keys = [event.ctrlKey ? "Ctrl" : "", event.shiftKey ? "Shift" : "",
        event.altKey ? "Alt" : "", event.metaKey ? "Super" : ""].filter(Boolean);
      if (!keys.length) {
        note.textContent = "Combine a tecla com Ctrl, Shift, Alt ou Super.";
        return;
      }
      const candidate = bindings.slice();
      candidate[index] = [...keys, event.code.replace(/^(Key|Digit)/, "")].join("+");
      recording = false;
      void apply(candidate, index).finally(() => button.focus());
    });
    const row = el("div", { class: "shortcut-row" }, el("strong", {}, action), button, status);
    rows.push(row);
    global.append(row);
  }
  const localActions: [WatchAction, string][] = [["mute", "Som da live"], ["fullscreen", "Tela cheia"],
    ["mix", "Alternar o som entre duas lives"], ["alongside", "Abrir outra ao lado"]];
  for (const [action, label] of localActions) {
    const key = el("button", { class: "btn mono shortcut-key-btn", type: "button", ariaLabel: `Alterar atalho: ${label}` });
    const status = el("span", { class: "small muted", role: "status" }, "Sempre disponível");
    const reset = (): void => { key.replaceChildren(el("kbd", { class: "kbd" }, watchKey(action).toUpperCase()), svg(icon("pencil", "sm"))); };
    reset();
    let recording = false;
    key.addEventListener("click", () => { recording = true; key.textContent = "Pressione uma letra"; });
    key.addEventListener("blur", () => { recording = false; reset(); });
    key.addEventListener("keydown", event => {
      if (!recording || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key !== "Escape" && !/^[a-z]$/i.test(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key !== "Escape") {
        try { status.textContent = setWatchKey(action, event.key.toLowerCase()) ? "Salvo" : "Tecla já em uso"; }
        catch { status.textContent = "Não foi possível salvar. A tecla anterior foi mantida."; }
      }
      recording = false;
      reset();
    });
    local.append(el("div", { class: "shortcut-row" }, el("strong", {}, label), key, status));
  }
  register.addEventListener("click", () => { void apply(bindings); });
  render();
  if (isTauri()) {
    void invoke<Platform>("shortcut_platform").then(next => {
      platform = next;
      render();
      if (next === "portal") {
        note.textContent = "";
        void invoke<string | null>("desktop_name").catch(() => null).then(desktop => {
          bannerTitle.textContent = `Linux${desktop ? `, ${desktop}` : ""} (Wayland): quem guarda os atalhos é o sistema`;
          bannerText.textContent = `Clique em Registrar no sistema e confirme na janela do ${desktop === "KDE Plasma" ? "Plasma" : "sistema"}. Para trocar uma tecla depois, use as Configurações do Sistema > Atalhos.`;
        });
        try { if (localStorage.getItem(storageKey) !== null) void apply(bindings); } catch { /* Sem armazenamento. */ }
      } else if (next === "unavailable") {
        note.textContent = "Atalhos dentro do jogo não funcionam nesta sessão. Use a bandeja ou o controle da live.";
      } else {
        note.textContent = "";
        void apply(bindings);
      }
    }).catch(() => { note.textContent = "Atalhos indisponíveis nesta sessão."; });
  }
  return el("div", { class: "card stack settings-shortcuts" },
    el("h3", {}, "Atalhos"),
    el("p", { class: "settings-sub" }, "Controle a live sem sair do jogo."),
    el("div", { class: "stack shortcut-section" },
      el("h4", {}, "Durante a sua live"),
      el("p", { class: "small muted" }, "Funcionam com o jogo em primeiro plano e não desenham nada na tela."),
      note,
      el("div", { class: "shortcut-live" }, banner, cases, global)),
    el("div", { class: "stack shortcut-section shortcut-watching" },
      el("h4", {}, "Assistindo (só com o madscreen em foco)"),
      local));
}
