import { createShortcutSettings } from "./shortcuts";
import { icon, type IconName } from "@shared/icons";
import { errorText, getSettings, listMonitors, saveSettings, type Settings } from "../api";
import { banner, el, segmented, svg, type View } from "../dom";
import { currentTheme, getAppearance, setAppearance, setTheme, type Appearance, type Theme } from "@shared/theme";
import { avatar, passwordInput } from "@shared/ui";
import { ApiFailure } from "@shared/client";
import { client, openExternal } from "../session";
import { createSfuAdminPanel } from "@shared/sfu-admin";
import { invoke } from "@tauri-apps/api/core";
import type { UpdateController, UpdateStatus } from "../updates";

export function createSettingsView(onLogout: () => Promise<void>, updates: UpdateController, onBack?: () => void): View {
  let disposed = false;
  let provider: string | null = null;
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
    scaleLabel.textContent = `${saved.text} %`;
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
  const themeMeta = [
    ["Cinema", "Escuro, o padrão."],
    ["Papel", "Claro. O vídeo e os controles sobre ele continuam escuros."],
    ["Alto contraste", "Preto e branco puros, bordas fortes, sem transparência."],
  ] as const;
  [...theme.root.querySelectorAll("button")].forEach((button, index) => {
    button.dataset.previewTheme = ["dark", "light", "contrast"][index]!;
    const [name, desc] = themeMeta[index]!;
    button.replaceChildren(
      el("span", { class: "theme-preview", ariaHidden: "true" }, el("i"), el("i"), el("i"), el("i"), el("i")),
      el("span", { class: "theme-card-head" }, el("span", { class: "theme-card-radio", ariaHidden: "true" }, svg(icon("check", "sm"))), name),
      el("span", { class: "theme-card-desc" }, desc),
    );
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

  let savedSettings: Settings | null = null;
  let av1Available = false;
  const videoFormatStatus = el("div", { class: "alerts" });
  const h264Input = el("input", { type: "radio", name: "video-format", value: "h264", checked: true });
  const av1Input = el("input", { type: "radio", name: "video-format", value: "av1", disabled: true });
  const h264Card = el("label", { class: "video-format-card is-selected" },
    h264Input,
    el("span", { class: "video-format-head" },
      el("span", { class: "video-format-radio", ariaHidden: "true" }, svg(icon("check", "sm"))),
      el("strong", {}, "H.264"),
      el("span", { class: "video-format-badge" }, "Padrão")),
    el("span", { class: "video-format-desc" }, "Funciona em qualquer PC e navegador."),
  );
  const av1Reason = el("span", { class: "video-format-reason", id: "video-format-av1-reason" },
    svg(icon("info", "sm")), "Precisa de placa NVIDIA RTX 40 ou mais nova");
  const av1Card = el("label", { class: "video-format-card is-disabled" },
    av1Input,
    el("span", { class: "video-format-head" },
      el("span", { class: "video-format-radio", ariaHidden: "true" }, svg(icon("check", "sm"))),
      el("strong", {}, "AV1")),
    el("span", { class: "video-format-desc" }, "Mesma imagem com cerca de metade da banda."),
    av1Reason,
  );
  const av1Note = el("p", { class: "settings-note video-format-note", hidden: true },
    svg(icon("info", "sm")), "Quem assiste num navegador sem AV1 vê um aviso pedindo para você trocar para H.264.");
  const syncVideoFormat = (): void => {
    const canUseAv1 = av1Available;
    const av1Checked = canUseAv1 && savedSettings?.av1_enabled === true;
    h264Input.checked = !av1Checked;
    av1Input.checked = av1Checked;
    av1Input.disabled = !canUseAv1;
    av1Input.setAttribute("aria-disabled", String(!canUseAv1));
    if (canUseAv1) {
      av1Input.removeAttribute("aria-describedby");
      av1Card.removeAttribute("aria-disabled");
    } else {
      av1Input.setAttribute("aria-describedby", "video-format-av1-reason");
      av1Card.setAttribute("aria-disabled", "true");
    }
    h264Card.classList.toggle("is-selected", !av1Checked);
    av1Card.classList.toggle("is-selected", av1Checked);
    av1Card.classList.toggle("is-disabled", !canUseAv1);
    av1Reason.hidden = canUseAv1;
    av1Note.hidden = !av1Checked;
  };
  syncVideoFormat();
  Promise.all([
    getSettings().then(settings => {
      if (disposed) return;
      savedSettings = settings;
      syncVideoFormat();
    }).catch(() => undefined),
    listMonitors().then(sources => {
      if (disposed) return;
      av1Available = sources.nvenc_av1_available === true;
      syncVideoFormat();
    }).catch(() => undefined),
  ]);
  const saveVideoFormat = async (nextAv1: boolean): Promise<void> => {
    if (!av1Available && nextAv1) { syncVideoFormat(); return; }
    const previous = savedSettings;
    const next: Settings = { ...(savedSettings ?? { quality_height: 1080, quality_fps: 60 }), av1_enabled: nextAv1 };
    savedSettings = next;
    videoFormatStatus.replaceChildren();
    syncVideoFormat();
    try {
      await saveSettings(next);
    } catch {
      if (disposed) return;
      savedSettings = previous;
      syncVideoFormat();
      videoFormatStatus.replaceChildren(banner("error", "Não foi possível salvar o formato de vídeo. Tente novamente."));
    }
  };
  h264Input.addEventListener("change", () => { if (h264Input.checked) void saveVideoFormat(false); });
  av1Input.addEventListener("change", () => { if (av1Input.checked) void saveVideoFormat(true); });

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

  const recovery = el("div", { class: "stack tight recovery-settings", hidden: true });
  function renderPassword(): void {
    const change = el("button", { class: "btn", type: "button" }, svg(icon("key", "sm")), "Trocar senha");
    change.addEventListener("click", () => {
      const current = passwordInput("ms-settings-current-password", "Senha atual", "current-password");
      const next = passwordInput("ms-settings-new-password", "Nova senha", "new-password");
      const currentError = el("p", { class: "auth-field-error", role: "alert", hidden: true },
        svg(icon("info", "sm")), "Não foi possível trocar a senha. A senha atual está incorreta.");
      current.field.append(currentError);
      const clearCurrentError = (): void => {
        currentError.hidden = true;
        current.input.classList.remove("invalid");
        current.input.removeAttribute("aria-invalid");
      };
      current.input.addEventListener("input", clearCurrentError);
      const cancel = el("button", { class: "btn", type: "button", textContent: "Cancelar" });
      const save = el("button", { class: "btn primary", type: "submit", textContent: "Salvar" });
      cancel.addEventListener("click", () => { renderPassword(); });
      const form = el("form", { class: "stack" },
        current.field,
        next.field,
        el("p", { class: "small muted", textContent: "Pelo menos 8 caracteres." }),
        el("div", { class: "row" }, cancel, save));
      form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true; cancel.disabled = true;
        clearCurrentError();
        accountAlerts.replaceChildren();
        try {
          await client.changePassword(current.input.value, next.input.value);
          if (disposed) return;
          renderPassword();
          accountAlerts.replaceChildren(banner("ok", "Senha trocada. Os outros aparelhos saem da conta."));
        } catch (error) {
          if (disposed) return;
          save.disabled = false; cancel.disabled = false;
          if (error instanceof ApiFailure && error.status === 401 && error.code === "senha_incorreta") {
            currentError.hidden = false;
            current.input.classList.add("invalid");
            current.input.setAttribute("aria-invalid", "true");
          } else {
            accountAlerts.replaceChildren(banner("error", `Não foi possível trocar a senha: ${errorText(error)}`));
          }
        }
      });
      recovery.replaceChildren(el("h4", {}, "Senha"), form);
      current.input.focus();
    });
    recovery.replaceChildren(el("h4", {}, "Senha"),
      el("p", { class: "small muted", textContent: "É com ela que você entra com o seu nome de usuário." }),
      el("div", { class: "row" }, change));
  }
  client.account().then(({ password: has, provider: nextProvider }) => {
    if (disposed) return;
    provider = nextProvider;
    renderNavFooter();
    if (!has) return;
    renderPassword();
    recovery.hidden = false;
  }).catch(() => { /* Sem a informação, a opção fica escondida. */ });

  const isLinuxDesktop = /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
  const formatSince = (date: string | null): string => {
    if (!date) return "Disponível. O app confere assinatura e versão antes de instalar.";
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) return "Disponível. O app confere assinatura e versão antes de instalar.";
    const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diff = Math.round((day(new Date()) - day(parsed)) / 86_400_000);
    const since = diff === 0 ? "desde hoje" : diff === 1 ? "desde ontem"
      : `desde ${String(parsed.getDate()).padStart(2, "0")}/${String(parsed.getMonth() + 1).padStart(2, "0")}`;
    return `Disponível ${since}. O app confere assinatura e versão antes de instalar.`;
  };
  let lastVersion = "";
  let lastCurrentVersion = "";
  let lastDate: string | null = null;
  let prevUpdateKind: UpdateStatus["kind"] | null = null;
  let checkedAt: Date | null = null;
  const updateStatus = el("div", { class: "alerts" });
  const install = el("button", { class: "btn primary", type: "button", textContent: "Atualizar e reiniciar", hidden: true });
  const check = el("button", { class: "btn", type: "button" }, svg(icon("refresh", "sm")), "Verificar atualizações");
  const deferInstall = el("button", { class: "btn primary", type: "button", hidden: true }, "Instalar quando eu encerrar a live");
  const cancelInstall = el("button", { class: "btn", type: "button", hidden: true }, "Cancelar agendamento");
  deferInstall.addEventListener("click", () => updates.scheduleInstall());
  cancelInstall.addEventListener("click", () => updates.cancelInstall());
  check.addEventListener("click", () => { void updates.check(true); });
  install.addEventListener("click", () => { void updates.install(); });
  const versionTitle = el("strong", {});
  const versionSince = el("p", { class: "small muted" });
  const installedInfo = el("span", { class: "muted" });
  const changelog = el("button", { class: "btn sm", type: "button", textContent: "Ver novidades" });
  changelog.addEventListener("click", () => { void openExternal("https://github.com/vitoradriao/madscreen/releases/latest"); });
  const progressFill = el("span", {});
  const progressPct = el("span", { class: "mono" });
  const progressMb = el("span", {});
  const updateProgress = el("div", { class: "update-progress", hidden: true },
    el("div", { class: "update-bar" }, progressFill), el("span", {}, "Baixando"), progressPct, progressMb);
  const updateLiveWarn = el("div", { class: "update-live-warn", hidden: true },
    svg(icon("radio", "sm")), "Você está ao vivo. Para não derrubar a live, a instalação espera você encerrar.");
  const versionBlock = el("div", { class: "stack tight update-version", hidden: true },
    versionTitle, versionSince,
    el("div", { class: "update-installed" }, installedInfo, changelog),
    updateProgress, updateLiveWarn,
    el("div", { class: "row wrap" }, deferInstall, install, cancelInstall));
  const checkRow = el("div", { class: "row wrap update-check-row" }, check);
  const autoCheck = el("input", { type: "checkbox", class: "settings-switch", role: "switch" });
  const autoDownload = el("input", { type: "checkbox", class: "settings-switch", role: "switch" });
  const syncPrefs = (): void => { const p = updates.prefs; autoCheck.checked = p.autoCheck; autoDownload.checked = p.autoDownload; };
  syncPrefs();
  const savePrefs = (next: { autoCheck: boolean; autoDownload: boolean }): void => {
    try { updates.setPrefs(next); }
    catch { syncPrefs(); updateStatus.replaceChildren(banner("error", "Não foi possível salvar a preferência. Tente novamente.")); }
  };
  autoCheck.addEventListener("change", () => savePrefs({ ...updates.prefs, autoCheck: autoCheck.checked }));
  autoDownload.addEventListener("change", () => savePrefs({ ...updates.prefs, autoDownload: autoDownload.checked }));
  const renderUpdate = (status: UpdateStatus): void => {
    if (status.kind === "current" && prevUpdateKind !== "current") checkedAt = new Date();
    prevUpdateKind = status.kind;
    if (status.kind === "available") { lastVersion = status.version; lastCurrentVersion = status.currentVersion; lastDate = status.date; }
    else if (status.kind === "downloading" && !lastVersion) lastVersion = status.version;
    const bgDownload = status.kind === "downloading" && status.background;
    const busy = status.kind === "checking" || (status.kind === "downloading" && !status.background) || status.kind === "installing";
    const showVersion = Boolean(lastVersion) && (status.kind === "available" || status.kind === "downloading" || status.kind === "scheduled" || (status.kind === "error" && status.stage === "install"));
    versionBlock.hidden = !showVersion;
    checkRow.hidden = showVersion;
    check.disabled = busy || status.kind === "scheduled" || status.kind === "system-package";
    install.disabled = busy;
    deferInstall.hidden = !updates.live || !(status.kind === "available" || bgDownload);
    cancelInstall.hidden = status.kind !== "scheduled";
    install.classList.toggle("primary", deferInstall.hidden);
    install.hidden = !(status.kind === "available" || bgDownload || (status.kind === "error" && status.stage === "install"));
    install.textContent = status.kind === "error" ? "Tentar atualizar de novo"
      : updates.live ? "Atualizar e reiniciar agora" : "Atualizar e reiniciar";
    if (showVersion) {
      versionTitle.textContent = `madscreen ${lastVersion}`;
      versionSince.textContent = formatSince(lastDate);
      installedInfo.textContent = `Instalado: ${lastCurrentVersion || "—"}, Canal estável`;
      const isDownloading = status.kind === "downloading";
      updateProgress.hidden = !isDownloading;
      if (isDownloading) {
        const pct = Math.max(0, Math.min(100, status.percent ?? 0));
        progressFill.style.transform = `scaleX(${pct / 100})`;
        progressPct.textContent = status.percent === null ? "" : `${status.percent} %`;
        progressMb.textContent = status.totalMegabytes !== null ? `${Math.round(status.megabytes)} de ${Math.round(status.totalMegabytes)} MB` : "";
      }
      updateLiveWarn.hidden = !updates.live;
    }
    const message = (() => {
      switch (status.kind) {
        case "idle":
        case "available":
        case "downloading": return null;
        case "checking": return banner("info", "Procurando atualizações…");
        case "current": {
          const when = checkedAt ?? new Date();
          const hhmm = `${String(when.getHours()).padStart(2, "0")}:${String(when.getMinutes()).padStart(2, "0")}`;
          return banner("ok", `Você está na versão mais nova. Conferido às ${hhmm}.`);
        }
        case "scheduled": return banner("info", `A versão ${status.version} será instalada quando você encerrar a live.`);
        case "system-package": return el("div", { class: "stack tight" },
          el("p", {}, "Atualize o madscreen pelo gerenciador de pacotes do sistema."),
          ...(status.packageType === "manual" ? [] : [el("code", { class: "mono" },
            status.packageType === "deb" ? "sudo apt install --only-upgrade madscreen" : "sudo dnf upgrade madscreen")]));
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
      el("p", { class: "settings-sub" }, "Como o madscreen aparece para você. Não muda nada para os outros."),
      el("div", { class: "card stack" }, el("h4", {}, "Tema"),
        el("p", { class: "small muted" }, "Muda na hora e fica salvo neste computador."), theme.root, themeStatus),
      el("div", { class: "card stack" }, el("h4", {}, "Efeitos"),
        el("label", { class: "settings-effect-row" }, el("span", { class: "settings-effect-copy" }, el("strong", {}, "Transparência e desfoque"), el("span", {}, "Os controles sobre o vídeo ficam de vidro. Desligue se o computador ficar lento ao assistir.")), glass),
        el("p", { class: "settings-note small muted", hidden: !/Linux/.test(navigator.userAgent) || /Android/.test(navigator.userAgent) }, svg(icon("info", "sm")), "No Linux o madscreen mede o custo na primeira live. Se pesar, troca sozinho para fundo sólido e avisa aqui."),
        el("label", { class: "settings-effect-row" }, el("span", { class: "settings-effect-copy" }, el("strong", {}, "Reduzir movimento"), el("span", {}, "Nada desliza nem pulsa. Segue a preferência do sistema por padrão.")), el("span", { class: "select-wrap" }, motion, svg(icon("chevronDown", "sm"))))),
      el("div", { class: "card stack" }, el("h4", {}, "Tamanho do texto"),
        el("label", { class: "row text-size" }, el("span", { ariaHidden: "true" }, "A"), scale,
          el("span", { ariaHidden: "true" }, "A"), scaleLabel)),
      appearanceStatus),
    createShortcutSettings(),
    el("div", { class: "card stack" }, el("h3", {}, "Avisos"),
      el("label", { class: "row" }, joinSound, "Tocar um som quando alguém entrar na minha transmissão"),
      el("p", { class: "small muted" }, "Um aviso curto por pessoa, após sua primeira interação com o app. Sua prévia e conexões adicionais da mesma pessoa não tocam o aviso."), soundStatus),
    el("div", { class: "settings-stream stack" }, el("h3", {}, "Minha transmissão"),
      el("p", { class: "settings-sub" }, "Como sua tela chega para quem assiste. Não muda o que você vê."),
      el("div", { class: "video-format-block stack" },
        el("h4", {}, "Formato de vídeo"),
        el("p", { class: "video-format-sub" }, "Vale a partir da próxima live. Quem assiste precisa de um navegador que reproduza o formato."),
        el("div", { class: "video-format-choices", role: "radiogroup", ariaLabel: "Formato de vídeo" }, h264Card, av1Card),
        av1Note,
        videoFormatStatus)),
    sfuAdmin.root,
    el("div", { class: "card stack" }, el("h3", {}, "Reprodução de vídeo"), compatibility,
      el("p", { class: "small muted" }, "Se a imagem congela enquanto a transmissão continua chegando, este modo usa a CPU para decodificar o vídeo. Pode aumentar o uso de CPU. Não muda a captura nem o codificador da sua transmissão. Requer fechar e abrir o app; as lives atuais continuam até você sair."), compatibilityStatus, retryCompatibility),
    el(
      "div",
      { class: "card stack settings-updates" },
      el("h3", {}, "Atualizações"),
      el("p", { class: "settings-sub" }, "Nada é instalado sem o seu clique."),
      versionBlock,
      checkRow,
      updateStatus,
      el("div", { class: "update-prefs" },
        el("h4", {}, "Como atualizar"),
        el("label", { class: "settings-effect-row" }, el("span", { class: "settings-effect-copy" }, el("strong", {}, "Procurar atualizações"), el("span", {}, "Ao abrir e a cada hora.")), autoCheck),
        el("label", { class: "settings-effect-row" }, el("span", { class: "settings-effect-copy" }, el("strong", {}, "Baixar sozinho"), el("span", {}, "Instala só quando você clicar.")), autoDownload),
        el("p", { class: "settings-note small muted", hidden: !isLinuxDesktop }, svg(icon("info", "sm")), "Linux: no AppImage o madscreen se atualiza como no Windows. Instalado por .deb ou .rpm, quem atualiza é o gerenciador de pacotes: este cartão mostra o comando e não baixa nada.")),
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
  const navIcons: Record<string, IconName> = { "Conta": "user", "Aparência": "palette", "Atalhos": "keyboard", "Avisos": "bell", "Minha transmissão": "radio", "Reprodução de vídeo": "monitor", "Atualizações": "download", "Serviço de transmissão": "server" };
  for (const section of Array.from(sections.children)) {
    const title = section.querySelector("h3, h2")?.textContent;
    if (!title) continue;
    const pick = el("button", { class: "btn ghost", type: "button", hidden: (section as HTMLElement).hidden }, ...(navIcons[title] ? [svg(icon(navIcons[title]!, "sm"))] : []), title);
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
  const backBtn = el("button", { class: "btn ghost sm settings-back", type: "button", hidden: !onBack }, svg(icon("arrowLeft", "sm")), "# geral");
  backBtn.addEventListener("click", () => onBack?.());
  const navFooter = el("div", { class: "settings-nav-footer" });
  const renderNavFooter = (): void => {
    const u = client.session?.user;
    const account = el("button", { class: "btn icon ghost", type: "button", ariaLabel: "Conta", title: "Conta" }, svg(icon("settings", "sm")));
    account.setAttribute("aria-current", "true");
    navFooter.replaceChildren(...(u ? [avatar(u, true), el("div", { class: "grow" }, el("strong", { class: "small" }, u.displayName), el("p", { class: "small muted" }, `${u.username}${provider ? `, ${({ discord: "Discord", google: "Google" } as Record<string, string>)[provider] ?? provider}` : ""}`)), account] : []));
  };
  const navCol = el("aside", { class: "settings-nav-col" }, backBtn, el("span", { class: "settings-nav-label" }, "Conta"), navigation,
    el("p", { class: "settings-nav-note" }, "Serviço de transmissão só aparece para quem administra o serviço."), navFooter);
  root.classList.add("settings-view");
  root.append(el("div", { class: "settings-layout" }, navCol, sections));
  return { root, show: () => { renderAccount(); renderNavFooter(); syncPrefs(); theme.set(currentTheme()); renderAppearance(); sfuAdmin.show(); }, hide: sfuAdmin.hide, dispose: () => { disposed = true; adminVisibility.disconnect(); sfuAdmin.dispose(); unsubscribeUpdates(); } };
}
