import { invoke, isTauri } from "@tauri-apps/api/core";
import { el } from "../dom";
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
  const register = el("button", { class: "btn", type: "button", hidden: true }, "Registrar no sistema");
  const global = el("div", { class: "stack shortcut-rows" });
  const local = el("div", { class: "stack shortcut-rows" });
  const buttons: HTMLButtonElement[] = [];
  const outcomes: HTMLElement[] = [];
  const render = (): void => {
    global.classList.toggle("unavailable", platform === "unavailable");
    register.hidden = platform !== "portal";
    register.disabled = busy;
    for (const [index, button] of buttons.entries()) {
      button.disabled = busy || platform === "unavailable";
      button.textContent = bindings[index]!;
    }
  };
  async function apply(candidate: string[], edited?: number): Promise<void> {
    if (busy || platform === "unavailable") return;
    busy = true;
    render();
    try {
      const statuses = await invoke<BindingState[]>("configure_live_shortcuts", { bindings: candidate });
      const unavailable = statuses.every(status => status === "unavailable");
      if (platform === "portal" && !(statuses.length === bindings.length && statuses.every(status => status === "registered"))) {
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
      if (statuses.some(status => status === "registered")) {
        portalRegistered = platform === "portal";
        note.textContent = "";
        const confirmed = bindings.map((binding, index) => statuses[index] === "registered" ? candidate[index]! : binding);
        try {
          localStorage.setItem(storageKey, JSON.stringify(confirmed));
          bindings = confirmed;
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
    const button = el("button", { class: "btn mono", type: "button", ariaLabel: `Alterar atalho: ${action}` });
    const status = el("span", { class: "small muted", role: "status" }, states.unavailable);
    buttons.push(button);
    outcomes.push(status);
    let recording = false;
    button.addEventListener("click", () => {
      recording = true;
      button.textContent = "Pressione a combinação · Esc cancela";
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
    global.append(el("div", { class: "shortcut-row" }, el("strong", {}, action), button, status));
  }
  const localActions: [WatchAction, string][] = [["mute", "Som da live"], ["fullscreen", "Tela cheia"],
    ["mix", "Alternar o som entre duas lives"], ["alongside", "Abrir outra ao lado"]];
  for (const [action, label] of localActions) {
    const key = el("button", { class: "btn mono", type: "button", ariaLabel: `Alterar atalho: ${label}` });
    const status = el("span", { class: "small muted", role: "status" }, "Disponível no player");
    const reset = (): void => { key.textContent = watchKey(action).toUpperCase(); };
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
        note.textContent = "O sistema guarda os atalhos. Registre e confirme no diálogo do sistema.";
        try { if (localStorage.getItem(storageKey) !== null) void apply(bindings); } catch { /* Sem armazenamento. */ }
      } else if (next === "unavailable") {
        note.textContent = "Atalhos dentro do jogo não funcionam nesta sessão. Use a bandeja ou o controle da live.";
      } else {
        note.textContent = "O madscreen não rouba atalhos.";
        void apply(bindings);
      }
    }).catch(() => { note.textContent = "Atalhos indisponíveis nesta sessão."; });
  }
  return el("div", { class: "card stack" }, el("h3", {}, "Atalhos"), el("h4", {}, "Durante a sua live"), note, register, global,
    el("h4", {}, "Assistindo (só com o madscreen em foco)"), local);
}
