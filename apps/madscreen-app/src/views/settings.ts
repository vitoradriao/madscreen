import { createShortcutSettings } from "./shortcuts";
import { recoveryFile } from "./login";
import { icon } from "@shared/icons";
import { errorText, getSettings } from "../api";
import { banner, el, segmented, svg, type View } from "../dom";
import { currentTheme, getAppearance, setAppearance, setTheme, type Appearance, type Theme } from "@shared/theme";
import { avatar, createRecoveryNotice } from "@shared/ui";
import { client } from "../session";
import { createSfuAdminPanel } from "@shared/sfu-admin";
import { invoke } from "@tauri-apps/api/core";
import type { UpdateController, UpdateStatus } from "../updates";

export function createSettingsView(onLogout: () => Promise<void>, updates: UpdateController): View {
  let disposed = false;
  const account = el("div", { class: "stack tight" });
  const themeStatus = el("div", { class: "alerts", role: "status" });
  const appearanceStatus = el("p", { class: "small muted", role: "status" });
  const glass = el("input", { type: "checkbox", class: "settings-switch", role: "switch" });
  const motion = el("select", { class: "input" },
    el("option", { value: "system" }, "Seguir o sistema"),
    el("option", { value: "reduce" }, "Sempre"),
    el("option", { value: "allow" }, "Nunca"));
  const scale = el("input", { type: "range", min: "90", max: "130", step: "5", ariaLabel: "Tamanho do texto" });
  const scaleLabel = el("output", { class: "mono" });
  const renderAppearance = (): void => {
    const saved = getAppearance();
    glass.checked = saved.glass && currentTheme() !== "contrast";
    glass.disabled = currentTheme() === "contrast";
    motion.value = saved.motion;
    scale.value = String(saved.text);
    scaleLabel.textContent = `${saved.text}%`;
    scale.setAttribute("aria-valuetext", scaleLabel.textContent);
  };
  const saveAppearance = (change: Partial<Appearance>): void => {
    try { setAppearance({ ...getAppearance(), ...change }); appearanceStatus.textContent = "Preferência salva."; }
    catch { appearanceStatus.textContent = "Não foi possível salvar a aparência. Tente novamente."; }
    renderAppearance();
  };
  glass.addEventListener("change", () => saveAppearance({ glass: glass.checked }));
  motion.addEventListener("change", () => {
    const choice = motion.value;
    if (choice === "system" || choice === "reduce" || choice === "allow") saveAppearance({ motion: choice });
  });
  scale.addEventListener("input", () => saveAppearance({ text: Number(scale.value) }));
  renderAppearance();
  const theme = segmented<Theme>([
    { value: "dark", label: "Cinema" },
    { value: "light", label: "Papel" },
    { value: "contrast", label: "Alto contraste" },
  ], currentTheme(), value => {
    try { setTheme(value); themeStatus.replaceChildren(); renderAppearance(); }
    catch { theme.set(currentTheme()); themeStatus.replaceChildren(banner("error", "Não foi possível salvar o tema. Tente novamente.")); }
  });
  theme.root.setAttribute("aria-label", "Tema da interface");
  theme.root.classList.add("appearance-choices");
  [...theme.root.querySelectorAll("button")].forEach((button, index) => {
    button.dataset.previewTheme = ["dark", "light", "contrast"][index]!;
  });
  const joinSound = el("input", { type: "checkbox", checked: true });
  try { joinSound.checked = localStorage.getItem("ms.join-sound") !== "off"; } catch { /* preferência opcional */ }
  const soundStatus = el("div", { class: "alerts" });
  joinSound.addEventListener("change", () => {
    try {
      localStorage.setItem("ms.join-sound", joinSound.checked ? "on" : "off");
      soundStatus.replaceChildren();
    } catch {
      joinSound.checked = !joinSound.checked;
      soundStatus.replaceChildren(banner("error", "Não foi possível salvar o aviso sonoro. Tente novamente."));
    }
  });
  const accountAlerts = el("div", { class: "alerts" });
  const sfuAdmin = createSfuAdminPanel(client);
  const compatibilityStatus = el("div", { class: "alerts" });
  const softwareDecode = el("input", { type: "checkbox", disabled: true });
  const compatibility = el("label", { class: "row" }, softwareDecode, "Modo de compatibilidade para vídeo travando");
  const retryCompatibility = el("button", { class: "btn sm", type: "button", textContent: "Consultar modo de vídeo novamente", hidden: true });
  async function loadCompatibility() {
    retryCompatibility.disabled = true;
    try {
      const settings = await getSettings();
      if (!disposed) { softwareDecode.checked = settings.software_video_decode === true; softwareDecode.disabled = false; retryCompatibility.hidden = true; compatibilityStatus.replaceChildren(); }
    } catch {
      if (!disposed) { retryCompatibility.hidden = false; compatibilityStatus.replaceChildren(banner("error", "Não foi possível consultar o modo de vídeo. Tente novamente.")); }
    } finally { if (!disposed) retryCompatibility.disabled = false; }
  }
  retryCompatibility.addEventListener("click", () => { void loadCompatibility(); });
  void loadCompatibility();
  softwareDecode.addEventListener("change", async () => {
    const enabled = softwareDecode.checked;
    softwareDecode.disabled = true;
    try {
      await invoke<void>("set_software_video_decode", { enabled });
      if (!disposed) compatibilityStatus.replaceChildren(banner("info", "Preferência salva. Pare as transmissões quando for conveniente, saia pelo menu da bandeja e abra o aplicativo novamente para aplicar."));
    } catch {
      if (!disposed) { softwareDecode.checked = !enabled; compatibilityStatus.replaceChildren(banner("error", "Não foi possível salvar. Tente novamente.")); }
    } finally { if (!disposed) softwareDecode.disabled = false; }
  });

  function renderAccount() {
    const user = client.session?.user;
    const out = el("button", { class: "btn", type: "button" }, svg(icon("logout", "sm")), "Sair da conta");
    out.addEventListener("click", async () => {
      out.disabled = true;
      accountAlerts.replaceChildren();
      try {
        await onLogout();
      } catch (error) {
        accountAlerts.replaceChildren(banner("error", `Não foi possível sair: ${errorText(error)}`));
      } finally {
        out.disabled = false;
      }
    });
    account.replaceChildren(
      ...(user ? [el("div", { class: "identity" }, avatar(user, true), el("div", { class: "who" }, el("b", { textContent: user.displayName }), el("span", { textContent: `@${user.username}` })))] : []),
      recovery,
      el("div", { class: "row mt" }, out),
    );
  }

  // Chave de recuperação: só para contas criadas com nome de usuário (Discord/Google não usam).
  const recovery = el("div", { class: "stack tight recovery-settings", hidden: true });
  function renderRecovery(): void {
    const generate = el("button", { class: "btn", type: "button" }, svg(icon("key", "sm")), "Gerar nova chave");
    generate.addEventListener("click", () => {
      const confirm = el("button", { class: "btn primary", type: "button", textContent: "Gerar nova chave" });
      const cancel = el("button", { class: "btn", type: "button", textContent: "Cancelar" });
      cancel.addEventListener("click", () => { renderRecovery(); generate.focus(); });
      confirm.addEventListener("click", async () => {
        confirm.disabled = true; cancel.disabled = true;
        try {
          const { recoveryKey } = await client.rotateRecoveryKey();
          if (disposed) return;
          recovery.replaceChildren(createRecoveryNotice(recoveryKey, () => { renderRecovery(); }, { ...recoveryFile, title: "Sua nova chave de recuperação", doneLabel: "Concluir" }));
        } catch (error) {
          if (disposed) return;
          confirm.disabled = false; cancel.disabled = false;
          accountAlerts.replaceChildren(banner("error", `Não foi possível gerar a chave: ${errorText(error)}`));
        }
      });
      recovery.replaceChildren(
        el("h4", {}, "Gerar nova chave?"),
        el("p", { class: "small muted", textContent: "A chave atual deixa de funcionar na hora. Guarde a nova antes de sair da conta." }),
        el("div", { class: "row" }, cancel, confirm),
      );
      cancel.focus();
    });
    recovery.replaceChildren(
      el("h4", {}, "Chave de recuperação"),
      el("p", { class: "small muted", textContent: "É com ela que você entra de novo com o seu nome de usuário. Perdeu ou acha que alguém viu? Gere outra." }),
      el("div", { class: "row" }, generate),
    );
  }
  client.hasRecoveryKey().then(has => {
    if (disposed || !has) return;
    renderRecovery();
    recovery.hidden = false;
  }).catch(() => { /* Sem a informação, a opção fica escondida. */ });

  const updateStatus = el("div", { class: "alerts" });
  const install = el("button", { class: "btn primary", type: "button", textContent: "Atualizar e reiniciar", hidden: true });
  const check = el("button", { class: "btn", type: "button" }, svg(icon("refresh", "sm")), "Verificar atualizações");
  const deferInstall = el("button", { class: "btn primary", type: "button", hidden: true }, "Instalar quando eu encerrar a live");
  const cancelInstall = el("button", { class: "btn", type: "button", hidden: true }, "Cancelar agendamento");
  deferInstall.addEventListener("click", () => updates.scheduleInstall());
  cancelInstall.addEventListener("click", () => updates.cancelInstall());
  check.addEventListener("click", () => { void updates.check(true); });
  install.addEventListener("click", () => { void updates.install(); });
  const renderUpdate = (status: UpdateStatus): void => {
    const busy = status.kind === "checking" || status.kind === "downloading" || status.kind === "installing";
    check.disabled = busy || status.kind === "scheduled" || status.kind === "system-package";
    install.disabled = busy;
    deferInstall.hidden = !updates.live || status.kind !== "available";
    cancelInstall.hidden = status.kind !== "scheduled";
    install.classList.toggle("primary", deferInstall.hidden);
    install.hidden = !(status.kind === "available" || (status.kind === "error" && status.stage === "install"));
    install.textContent = status.kind === "error" ? "Tentar atualizar de novo"
      : updates.live ? "Atualizar e reiniciar agora" : "Atualizar e reiniciar";
    const message = (() => {
      switch (status.kind) {
        case "idle": return null;
        case "checking": return banner("info", "Procurando atualizações…");
        case "current": return banner("ok", "Você já está na versão mais recente.");
        case "scheduled": return banner("info", `A versão ${status.version} será instalada quando você encerrar a live.`);
        case "system-package": return el("div", { class: "stack tight" },
          el("p", {}, "Atualize o madscreen pelo gerenciador de pacotes do sistema."),
          ...(status.packageType === "manual" ? [] : [el("code", { class: "mono" },
            status.packageType === "deb" ? "sudo apt install --only-upgrade madscreen" : "sudo dnf upgrade madscreen")]));
        case "available": return banner("info", `Versão ${status.version} disponível. A instalação encerra a transmissão e reinicia o aplicativo.`);
        case "downloading": {
          const label = status.percent === null ? `${status.megabytes.toFixed(1)} MB` : `${status.percent}%`;
          const progress = el("progress", { class: "usage-meter", max: 100, ariaLabel: "Progresso do download" });
          if (status.percent !== null) progress.value = status.percent;
          return el("div", { class: "stack tight" }, banner("info", `Baixando a versão ${status.version}: ${label}`), progress);
        }
        case "installing": return banner("info", "Instalando. O aplicativo será reiniciado…");
        case "error": return banner("error", status.stage === "check"
          ? `Não foi possível verificar: ${status.message}`
          : `Não foi possível instalar: ${status.message}. Tente novamente.`);
      }
    })();
    updateStatus.replaceChildren(...(message ? [message] : []));
  };
  const unsubscribeUpdates = updates.subscribe(status => { if (!disposed) renderUpdate(status); });

  const root = el(
    "section",
    { class: "view" },
    el("header", { class: "view-head" }, el("div", { class: "grow" }, el("h1", {}, "Conta"), el("p", { class: "muted" }, "Sua identidade no madscreen e atualizações do app."))),
    el("div", { class: "card stack" }, el("h3", {}, "Conta"), account, accountAlerts),
    el("div", { class: "settings-appearance stack" }, el("h3", {}, "Aparência"),
      el("div", { class: "card stack" }, el("h4", {}, "Tema"),
        el("p", { class: "small muted" }, "Muda na hora e fica salvo neste computador."), theme.root, themeStatus),
      el("div", { class: "card stack" }, el("h4", {}, "Efeitos"),
        el("label", { class: "row between" }, el("span", {}, "Transparência e desfoque"), glass),
        el("label", { class: "row between" }, el("span", {}, "Reduzir movimento"), motion)),
      el("div", { class: "card stack" }, el("h4", {}, "Tamanho do texto"),
        el("label", { class: "row text-size" }, el("span", { ariaHidden: "true" }, "A"), scale,
          el("span", { ariaHidden: "true" }, "A"), scaleLabel)),
      appearanceStatus),
    createShortcutSettings(),
    el("div", { class: "card stack" }, el("h3", {}, "Avisos"),
      el("label", { class: "row" }, joinSound, "Tocar um som quando alguém entrar na minha transmissão"),
      el("p", { class: "small muted" }, "Um aviso curto por pessoa, após sua primeira interação com o app. Sua prévia e conexões adicionais da mesma pessoa não tocam o aviso."), soundStatus),
    sfuAdmin.root,
    el("div", { class: "card stack" }, el("h3", {}, "Reprodução de vídeo"), compatibility,
      el("p", { class: "small muted" }, "Se a imagem congela enquanto a transmissão continua chegando, este modo usa a CPU para decodificar o vídeo. Pode aumentar o uso de CPU. Não muda a captura nem o codificador da sua transmissão. Requer fechar e abrir o app; as lives atuais continuam até você sair."), compatibilityStatus, retryCompatibility),
    el(
      "div",
      { class: "card stack" },
      el("h3", {}, "Atualizações"),
      el("p", { class: "muted small" }, "O app procura versões novas ao abrir e a cada hora, sem interromper o uso. A instalação só começa ao escolher Atualizar e reiniciar."),
      el("div", { class: "row wrap" }, check, deferInstall, install, cancelInstall),
      el("a", { href: "https://github.com/vitoradriao/madscreen/releases/latest", target: "_blank", rel: "noreferrer", class: "small" }, "Ver novidades"),
      updateStatus,
    ),
  );
  const sections = el("div", { class: "settings-sections" });
  for (const section of Array.from(root.children).slice(1)) sections.append(section);
  // Administração continua aparecendo somente quando autorizada pelo serviço.
  sections.append(sfuAdmin.root);
  const navigation = el("nav", { class: "settings-nav snav", ariaLabel: "Seções da conta" });
  const entries = new Map<Element, HTMLButtonElement>();
  const panels = new Map<Element, HTMLElement>();
  let activeSection: Element | null = null;
  const activate = (section: Element, focus = false): void => {
    activeSection = section;
    for (const [item, panel] of panels) panel.hidden = item !== section;
    for (const [item, button] of entries) button.setAttribute("aria-current", String(item === section));
    if (focus) {
      root.scrollIntoView({ block: "start", behavior: "instant" });
      const heading = section.querySelector<HTMLElement>("h3, h2");
      if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
    }
  };
  for (const section of Array.from(sections.children)) {
    const title = section.querySelector("h3, h2")?.textContent;
    if (!title) continue;
    const pick = el("button", { class: "btn ghost", type: "button", textContent: title, hidden: (section as HTMLElement).hidden });
    const panel = el("section", { class: "settings-panel", hidden: true, ariaLabel: title });
    section.replaceWith(panel);
    panel.append(section);
    panels.set(section, panel);
    pick.addEventListener("click", () => activate(section, true));
    entries.set(section, pick);
    navigation.append(pick);
  }
  const firstSection = entries.keys().next().value;
  if (firstSection) activate(firstSection);
  const adminVisibility = new MutationObserver(() => {
    const pick = entries.get(sfuAdmin.root);
    if (pick) pick.hidden = sfuAdmin.root.hidden;
    if (sfuAdmin.root.hidden && activeSection === sfuAdmin.root && firstSection) {
      // Sem autorização, a seção some: o foco não pode ficar perdido no corpo da página.
      const focusLost = !document.activeElement || document.activeElement === document.body || sfuAdmin.root.contains(document.activeElement);
      activate(firstSection, focusLost);
    }
  });
  adminVisibility.observe(sfuAdmin.root, { attributes: true, attributeFilter: ["hidden"] });
  for (const input of [joinSound, softwareDecode]) { input.classList.add("settings-switch"); input.setAttribute("role", "switch"); }
  root.classList.add("settings-view");
  root.append(el("div", { class: "settings-layout" }, navigation, sections));
  return { root, show: () => { renderAccount(); theme.set(currentTheme()); renderAppearance(); sfuAdmin.show(); }, hide: sfuAdmin.hide, dispose: () => { disposed = true; adminVisibility.disconnect(); sfuAdmin.dispose(); unsubscribeUpdates(); } };
}
