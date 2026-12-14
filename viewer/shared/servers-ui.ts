import { clearInvite, inviteCodeFrom, type FriendView, type InviteDestination, type MadClient, type ServerChannel, type ServerView, type Snapshot } from "./client";
import { ago, banner, copyText, el, setTint, svg } from "./dom";
import { avatar, createFriends } from "./ui";
import { createInviteManager, confirmInvite } from "./invite-ui";
import { icon, type IconName } from "./icons";
import { isAlerting, setAlerting } from "./live-alerts";
import { isMutedForMe, setMutedForMe } from "./muted-users";

interface ServerOptions {
  onWatch(stream: FriendView, alongside?: boolean): void;
  watchCount?(): number;
  watchingName?(): string | null;
  watchLabel?(username: string): string;
  onShare?(destination: InviteDestination): void;
  onDirectShare?(friend: FriendView): void;
  onSnapshot?(snapshot: Snapshot): void;
  onSettings?(): void;
  onOpenDirectory?(): void;
  onOpenShare?(): void;
  /** Controles rápidos da própria transmissão no painel lateral (só no app). */
  onShareControl?(action: "pause" | "mute" | "stop" | "undo" | "retry"): void;
}

/** Estado da própria transmissão que o painel lateral mostra. */
export interface ShareDockStatus { endAction?: "stop" | "undo" | "retry" | "pending" | null; paused: boolean; muted: boolean; audio: boolean; privacy: boolean; detectedGame?: string | null; preview?: string | null }

const liveBadge = () => el("span", { class: "badge live" }, "Ao vivo");

/** Quanto o aviso de live nova fica na tela antes de sumir sozinho. */
const liveAlertMs = 8000;

function viewerCount(stream: FriendView): HTMLElement {
  const viewers = stream.live?.viewers ?? 0;
  return el("span", { class: "tr pill", ariaLabel: `${viewers} espectadores` }, svg(icon("eye", "sm")), String(viewers));
}

function streamAvatar(stream: FriendView): HTMLElement {
  const portrait = avatar(stream);
  portrait.classList.add("channel-live-avatar");
  portrait.ariaHidden = "true";
  return portrait;
}

function elapsed(since: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - since));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

function streamName(stream: FriendView, showQuality = false): HTMLElement {
  const head = showQuality && stream.live?.quality
    ? el("span", { class: "channel-live-head" }, el("b", {}, stream.displayName), el("span", { class: "channel-live-quality" }, stream.live.quality))
    : el("b", {}, stream.displayName);
  return el("div", { class: "who" }, head, el("span", {}, stream.live?.title || "Tela compartilhada"));
}

function channelSection(title: string, count: string, content: HTMLElement, action?: HTMLElement | null): HTMLElement {
  return el("section", { class: "channel-section" },
    el("div", { class: "channel-section-heading" }, el("h2", {}, title), el("span", {}, count), action ?? null), content);
}

export function createServers(client: MadClient, options: ServerOptions) {
  const storageKey = `ms.servers.${client.session?.user.id ?? "anonymous"}`;
  let serverId = "";
  let channelId = "";
  let friendsHome = true;
  let otherLivesOpen = false;
  let savedChannelScroll = 0;
  try { const saved = JSON.parse(localStorage.getItem(storageKey) ?? "{}"); serverId = saved.serverId ?? ""; channelId = saved.channelId ?? ""; } catch { /* Preferência corrompida. */ }
  let snapshot: Snapshot | null = null;
  let emptyWatching: string | null | undefined;
  let firstUsePage = false;
  let disposed = false;
  let busy = false;
  let loadingDirectory = false;
  let directoryLoadFailed = false;
  let showSkeleton = false;
  let channelBodyLoading = false;
  // Quem estava ao vivo em cada canal no último snapshot visto: só a live que aparece depois dele é novidade.
  let knownLives: Map<string, Set<string>> | null = null;
  let announced: Snapshot | null = null;
  let skeletonTimer = 0;
  let operationFocusKey: string | undefined;
  let filterValue = "";
  let filterServerId = "";
  let joinValue = "";
  // Em janela estreita a lista de membros sobrepõe o canal: fica fechada (abre pelo botão) e volta a coluna ao alargar.
  const narrowMembers = typeof matchMedia === "function" ? matchMedia("(max-width: 960px)") : null;
  let membersExpanded = !narrowMembers?.matches;
  const onNarrowMembers = (event: MediaQueryListEvent): void => { if (disposed) return; membersExpanded = !event.matches; applyPage(); };
  narrowMembers?.addEventListener("change", onNarrowMembers);
  let watchMembersExpanded = false;
  let shareMembersExpanded = false;
  let joinPreview = "";
  let joinTarget = "";
  let joinVersion = 0;
  let joinTimer = 0;
  const dialogs = new Set<HTMLDialogElement>();
  const closeMenus = (event: Event): void => {
    if (dialogs.size) return;
    for (const menu of root.querySelectorAll<HTMLDetailsElement>("details[data-action-menu][open]")) {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : event.target instanceof Node && !menu.contains(event.target)) {
        menu.open = false;
        if (event instanceof KeyboardEvent) { menu.querySelector("summary")?.focus(); event.preventDefault(); }
      }
    }
  };
  const alerts = el("div", { class: "stack tight" });
  // Região fixa e sempre presente: o leitor de tela anuncia o que entra nela.
  const liveAlerts = el("div", { class: "live-alerts", role: "status" });
  const liveAlertTimers = new Set<number>();
  const liveNotifications = new Set<Notification>();
  document.body.append(liveAlerts);
  const operationStatus = el("div", { class: "small", role: "status", hidden: true });
  const connection = banner("info", "Conectando ao servidor…");
  const navigation = el("aside", { class: "server-navigation", tabIndex: -1 });
  navigation.setAttribute("aria-label", "Servidores e canais");
  const content = el("div", { class: "server-content stack", tabIndex: -1 });
  const pageHost = el("div", { class: "server-page", tabIndex: -1, hidden: true });
  let activePage = "servers";
  let sharing = false;
  let shareStatus: ShareDockStatus = { paused: false, muted: false, audio: false, privacy: false };
  const serverRail = el("aside", { class: "directory-rail" });
  const topbar = el("header", { class: "channel-topbar" });
  const root = el("section", { class: "stack server-view" }, connection, alerts, operationStatus, el("div", { class: "server-workspace" }, serverRail, navigation, content, pageHost, topbar));
  const skip = el("button", { type: "button", class: "skip-lives btn", textContent: "Pular para as lives" });
  skip.addEventListener("click", () => {
    const firstWatch = content.querySelector<HTMLElement>('[data-focuskey^="watch-"]:not([disabled])');
    if (activePage === "servers") (firstWatch ?? content).focus();
    else pageHost.focus();
  });
  root.prepend(skip);
  const friends = createFriends(client, { onWatch: options.onWatch, ...(options.onDirectShare ? { onShare: options.onDirectShare } : {}), onSnapshot: next => {
    snapshot = next;
    if (next.destination) {
      friendsHome = false;
      serverId = next.destination.serverId;
      channelId = next.destination.channelId;
      remember();
    }
    options.onSnapshot?.(next);
    render();
  } });
  let menuFrame = 0;
  const menuObserver = new ResizeObserver(queueMenuLayout);
  function queueMenuLayout(): void {
    if (disposed || menuFrame || !root.querySelector("details[data-action-menu][open]")) return;
    menuFrame = requestAnimationFrame(() => {
      menuFrame = 0;
      for (const menu of root.querySelectorAll<HTMLDetailsElement>("details[data-action-menu][open]")) {
        const trigger = menu.querySelector("summary")?.getBoundingClientRect();
        const panel = menu.querySelector<HTMLElement>(".context-actions");
        if (!trigger || !panel || !menu.isConnected) continue;
        const gap = parseFloat(getComputedStyle(root).getPropertyValue("--sp-2")) || 8;
        const box = panel.getBoundingClientRect();
        const width = document.documentElement.clientWidth;
        const height = document.documentElement.clientHeight;
        const beside = menu.classList.contains("server-add-menu");
        // O menu de um canal abre alinhado à linha, dentro da barra lateral, e não ao ⋯ que fica na ponta dela.
        const anchor = menu.closest(".channel-row")?.getBoundingClientRect() ?? trigger;
        const preferredLeft = beside ? trigger.right + gap : anchor.left;
        const left = preferredLeft + box.width <= width - gap ? preferredLeft
          : beside ? trigger.left - gap - box.width : trigger.right - box.width;
        // O menu do servidor abre abaixo do cabeçalho inteiro, para não cobrir a linha de membros e lives.
        const below = (menu.closest(".side-server")?.getBoundingClientRect() ?? trigger).bottom + gap;
        const top = beside ? trigger.top : below + box.height <= height - gap ? below : trigger.top - gap - box.height;
        panel.style.left = `${Math.max(gap, Math.min(left, width - box.width - gap))}px`;
        panel.style.top = `${Math.max(gap, Math.min(top, height - box.height - gap))}px`;
      }
    });
  }
  const onMenuToggle = (event: Event): void => {
    const menu = event.target;
    if (!(menu instanceof HTMLDetailsElement) || !menu.matches("[data-action-menu]") || !menu.open) return;
    for (const other of root.querySelectorAll<HTMLDetailsElement>("details[data-action-menu][open]")) if (other !== menu) other.open = false;
    queueMenuLayout();
  };
  document.addEventListener("pointerdown", closeMenus);
  const railItems = ".server-rail > button, .server-add-menu > summary";
  const channelItems = ".channel-pick:not([hidden], :disabled)";
  const channelFilter = ".channel-filter input";
  const updateFilter = (input: HTMLInputElement) => {
    filterValue = input.value;
    const normalize = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    const query = normalize(filterValue.trim());
    let matches = 0;
    for (const item of navigation.querySelectorAll<HTMLButtonElement>(".channel-pick")) {
      item.hidden = !normalize(item.querySelector(".grow")!.textContent ?? "").includes(query);
      // A linha inteira some junto, senão o ⋯ ficaria sozinho.
      item.parentElement!.hidden = item.hidden;
      if (!item.hidden) matches++;
    }
    const empty = navigation.querySelector<HTMLElement>(".channel-filter-empty")!;
    empty.hidden = matches > 0;
    empty.querySelector("span")!.textContent = matches ? "" : "Nenhum canal com '" + filterValue.trim() + "'";
  };
  const onKeyDown = (event: KeyboardEvent) => {
    closeMenus(event);
    if (event.defaultPrevented || event.isComposing || dialogs.size || !(event.target instanceof HTMLElement)) return;
    const active = event.target;
    const filter = navigation.querySelector<HTMLInputElement>(channelFilter);
    if (event.key === "F6" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const rail = serverRail.querySelector<HTMLElement>('[tabindex="0"]') ?? serverRail.querySelector<HTMLElement>(railItems);
      const side = filter ?? navigation.querySelector<HTMLElement>('.channel-pick[aria-current="true"]:not([hidden], :disabled)') ?? navigation;
      const area = content.hidden ? pageHost : content;
      const notice = !pageHost.hidden
        ? [...pageHost.querySelectorAll<HTMLElement>("[data-focus-notice]")].find(node => !node.closest("[hidden]") && !node.matches(":disabled"))
        : undefined;
      const regions = notice ? [rail, side, area, notice] : [rail, side, area];
      const current = serverRail.contains(active) ? 0 : navigation.contains(active) ? 1 : notice?.contains(active) ? 3 : 2;
      event.preventDefault();
      regions[(current + (event.shiftKey ? regions.length - 1 : 1)) % regions.length]?.focus();
      return;
    }
    if (event.key === "Escape" && filter && filterValue && (active === filter || active.matches(".channel-pick, .channel-filter-empty button"))) {
      event.preventDefault();
      filter.value = "";
      updateFilter(filter);
      filter.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const inRail = active.matches(railItems) && serverRail.contains(active);
    if (!inRail && active !== filter && !active.matches(".channel-pick")) return;
    const items = [...(inRail ? serverRail.querySelectorAll<HTMLElement>(railItems) : navigation.querySelectorAll<HTMLElement>(channelItems))]
      .filter(item => !item.matches(":disabled"));
    if (!items.length) return;
    const index = items.indexOf(active);
    const next = index < 0 ? (event.key === "ArrowDown" ? 0 : items.length - 1)
      : (index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
    event.preventDefault();
    const target = items[next];
    target?.focus();
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  // A barra de título do app está fora do diretório.
  const onFilterShortcut = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.isComposing || !event.ctrlKey || event.altKey || event.metaKey || event.key.toLowerCase() !== "k") return;
    if (dialogs.size || (event.target instanceof Element && event.target.closest("dialog[open]"))) return;
    const filter = navigation.querySelector<HTMLInputElement>(channelFilter);
    if (!filter?.getClientRects().length || getComputedStyle(filter).visibility !== "visible") return;
    event.preventDefault();
    filter.focus();
  };
  document.addEventListener("keydown", onFilterShortcut);
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("toggle", onMenuToggle, true);
  window.addEventListener("resize", queueMenuLayout);
  window.addEventListener("scroll", queueMenuLayout, true);
  const liveTimes = new Map<HTMLElement, number>();
  const watchButtons = new Map<HTMLButtonElement, FriendView>();
  let featuredWatchLabel: HTMLElement | null = null;
  let alongsideButton: HTMLButtonElement | null = null;
  function refreshWatchActions(): void {
    for (const [watch, stream] of watchButtons) {
      const label = options.watchLabel?.(stream.username) ?? "Assistir";
      if (featuredWatchLabel?.parentElement === watch) featuredWatchLabel.textContent = label;
      watch.title = `${label}: ${stream.displayName}`;
      watch.setAttribute("aria-label", watch.title);
    }
    if (alongsideButton) alongsideButton.disabled = busy || options.watchCount?.() === 2;
  }
  const ageTimer = setInterval(() => {
    if (document.hidden || root.closest("[hidden]")) return;
    for (const [label, since] of liveTimes) label.textContent = label.classList.contains("channel-live-age") ? elapsed(since) : ago(since);
  }, 30_000);

  function startDirectoryLoad(): void {
    loadingDirectory = true;
    skeletonTimer = window.setTimeout(() => {
      showSkeleton = true;
      render();
    }, 300);
  }

  function stopDirectoryLoad(): void {
    clearTimeout(skeletonTimer);
    loadingDirectory = false;
    showSkeleton = false;
  }

  function loadingChannel(): HTMLElement {
    const tile = () => el("div", { class: "skel skel-tile" });
    const row = el("div", { class: "channel-discovery-grid" });
    for (let index = 0; index < 4; index++) {
      row.append(el("div", { class: "channel-skeleton-tile" }, tile(),
        el("div", { class: "channel-skeleton-meta" }, el("span", { class: "skel circle" }), el("span", { class: "skel line" }))));
    }
    return el("div", { class: "channel-main channel-skeleton", ariaHidden: "true" },
      el("div", { class: "channel-live-grid" }, tile(), el("div", { class: "channel-live-more" }, tile(), tile())),
      el("section", { class: "channel-section" }, el("span", { class: "skel line channel-skeleton-heading" }), row));
  }

  function remember(): void {
    try { localStorage.setItem(storageKey, JSON.stringify({ serverId, channelId })); } catch { /* Sem armazenamento. */ }
  }

  /** `buttons.confirm` troca o rótulo do botão (padrão: o título sem "?"); `cancel: false` deixa só ele, para avisos sem ação. */
  function ask(title: string, initial?: string, detail?: string, label = "Nome", requiredName?: string, buttons?: { confirm?: string; cancel?: boolean }): Promise<string | null> {
    return new Promise(resolve => {
      const openerKey = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.focuskey : undefined;
      // O menu que abriu o diálogo some enquanto ele está aberto e volta depois, com o foco na mesma ação.
      const openerMenu = document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLDetailsElement>("details[data-action-menu]")?.dataset.actionMenu : undefined;
      for (const menu of root.querySelectorAll<HTMLDetailsElement>("details[data-action-menu][open]")) menu.open = false;
      const dialog = el("dialog", { class: "server-dialog ask-dialog" });
      const input = initial === undefined ? null : el("input", { class: "input", value: initial, required: true, maxLength: 40 });
      const captionId = `server-dialog-${crypto.randomUUID()}`;
      const caption = el("h2", { id: captionId, textContent: title });
      dialog.setAttribute("aria-labelledby", captionId);
      const description = detail ? el("p", { id: `${captionId}-detail`, class: "small muted", textContent: detail }) : null;
      if (description) dialog.setAttribute("aria-describedby", description.id);
      let inputField: HTMLElement | null = null;
      if (input) {
        input.id = `${captionId}-input`;
        const caption = el("label", { textContent: label });
        caption.htmlFor = input.id;
        inputField = el("div", { class: "field" }, caption, input);
      }
      const validation = el("p", { id: `${captionId}-validation`, class: "small", role: "status" });
      const cancel = el("button", { class: "btn", type: "button", textContent: "Cancelar" });
      const verb = title.replace(/\?$/, "");
      const save = el("button", { class: "btn primary", type: "submit", textContent: buttons?.confirm ?? (verb.startsWith("Renomear") ? "Renomear" : verb) });
      const withCancel = buttons?.cancel !== false;
      const syncConfirm = () => {
        if (requiredName !== undefined) save.disabled = !input?.value.trim() || input.value.trim() !== requiredName;
      };
      syncConfirm();
      if (input) {
        input.setAttribute("aria-describedby", validation.id);
        input.addEventListener("input", () => { input.setCustomValidity(""); input.removeAttribute("aria-invalid"); validation.textContent = ""; syncConfirm(); });
      }
      let result: string | null = null;
      const form = el("form", { class: "stack" }, caption, description, inputField, input ? validation : null, el("div", { class: "row" }, withCancel ? cancel : null, save));
      form.addEventListener("submit", event => {
        event.preventDefault();
        if (input && (!input.value.trim() || (requiredName !== undefined && input.value.trim() !== requiredName))) {
          validation.textContent = requiredName === undefined ? "Digite um nome que não contenha apenas espaços."
            : `Digite ${requiredName} para confirmar.`;
          input.setCustomValidity(validation.textContent);
          input.setAttribute("aria-invalid", "true");
          input.reportValidity();
          input.focus();
          return;
        }
        result = input?.value.trim() ?? "yes"; dialog.close();
      });
      cancel.addEventListener("click", () => dialog.close());
      dialog.addEventListener("close", () => {
        dialogs.delete(dialog);
        dialog.remove();
        if (!disposed && openerMenu) {
          const menu = [...root.querySelectorAll<HTMLDetailsElement>("details[data-action-menu]")].find(node => node.dataset.actionMenu === openerMenu);
          if (menu) menu.open = true;
        }
        if (!disposed && openerKey) restoreFocus(openerKey);
        resolve(result);
      }, { once: true });
      dialog.append(form);
      dialogs.add(dialog);
      document.body.append(dialog);
      dialog.showModal();
      (input ?? (withCancel ? cancel : save)).focus();
    });
  }

  const button = (text: string, label: string, key: string, action: () => void) => {
    const node = el("button", { class: "btn sm", type: "button", textContent: text, title: label, disabled: busy });
    node.setAttribute("aria-label", label);
    node.dataset.focuskey = key;
    node.addEventListener("click", action);
    return node;
  };
  const menuButton = (text: string, label: string, key: string, action: () => void, leadingIcon?: IconName) => {
    const node = button(text, label, key, action);
    node.className = "menu-item";
    if (leadingIcon) node.prepend(svg(icon(leadingIcon, "sm")));
    return node;
  };

  async function run(operation: () => Promise<Snapshot | void>): Promise<void> {
    if (busy || disposed) return;
    const openerKey = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.focuskey : undefined;
    operationFocusKey = openerKey;
    busy = true;
    alerts.replaceChildren();
    operationStatus.textContent = "Concluindo operação…";
    operationStatus.hidden = false;
    render();
    try {
      const next = await operation();
      if (!disposed && next) {
        snapshot = next;
        if (next.destination) { friendsHome = false; serverId = next.destination.serverId; channelId = next.destination.channelId; remember(); }
        options.onSnapshot?.(next);
      }
    } catch (error) {
      if (!disposed) alerts.replaceChildren(banner("error", error instanceof Error ? error.message : "Não foi possível concluir a operação."));
    } finally {
      busy = false;
      operationFocusKey = undefined;
      if (!disposed) {
        operationStatus.textContent = "";
        operationStatus.hidden = true;
        render();
        if (!dialogs.size && openerKey) restoreFocus(openerKey);
      }
    }
  }

  /** Convite do servidor; com `live`, o link abre direto a live dessa pessoa no navegador. */
  async function invite(server: ServerView, target = channelId, live?: FriendView, copyOnOpen = false): Promise<void> {
    const openerKey = operationFocusKey;
    const initialInvite = await client.createInvite(server.id, target);
    if (disposed) return;
    const formatLink = (data: { link: string }): string =>
      live ? `${data.link}?u=${encodeURIComponent(live.username)}` : data.link;
    const daysFrom = (expiresAt: number): number =>
      Math.max(1, Math.round((expiresAt * 1000 - Date.now()) / 86_400_000));
    const clampOption = (value: number, min: number, max: number, fallback: number): number =>
      Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
    const formatShortDate = (expiresAt: number): string => {
      const date = new Date(expiresAt * 1000);
      return `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;
    };
    const formatValidity = (data: { expiresAt: number; maxUses: number }): string => {
      const days = daysFrom(data.expiresAt);
      return `Vale por ${days} ${days === 1 ? "dia" : "dias"}, até ${formatShortDate(data.expiresAt)}, para ${data.maxUses} ${data.maxUses === 1 ? "pessoa" : "pessoas"}.`;
    };
    const formatTerms = (data: { expiresAt: number; maxUses: number; destination?: InviteDestination }): string => {
      if (!live) {
        return `Quem abrir o link entra no servidor${data.destination ? ` e cai no # ${data.destination.channelName}` : ""}. Funciona no app e no navegador.`;
      }
      const days = daysFrom(data.expiresAt);
      return `A pessoa abre o link no navegador, entra com Discord ou com um nome e cai direto na sua live, sem instalar nada. Vale por ${days} ${days === 1 ? "dia" : "dias"} e para até ${data.maxUses} ${data.maxUses === 1 ? "pessoa" : "pessoas"}. Quem entrar passa a fazer parte de ${server.name}.`;
    };
    let currentInvite = initialInvite;
    let currentLink = formatLink(initialInvite);
    let requestVersion = 0;
    let closed = false;
    const titleId = `invite-dialog-${crypto.randomUUID()}`;
    const input = el("input", { class: "input", id: `${titleId}-link`, value: currentLink, readOnly: true });
    const linkLabel = el("label", { textContent: live ? "Link para assistir" : "Link do convite" });
    linkLabel.htmlFor = input.id;
    const terms = el("p", { class: "small muted", textContent: formatTerms(initialInvite) });
    const copyStatus = el("p", { class: "small invite-confirm", role: "status", textContent: live ? "" : formatValidity(initialInvite) });
    const showLink = (full: boolean): void => {
      input.value = live || full ? currentLink : currentLink.replace(/^https:\/\//, "");
    };
    input.addEventListener("focus", () => showLink(true));
    input.addEventListener("blur", () => showLink(false));
    showLink(false);
    const copy = button(live ? "Copiar link" : "Copiar", live ? "Copiar link para assistir" : "Copiar link de convite", "copy-invite", () => {
      const targetLink = currentLink;
      const inviteData = currentInvite;
      const version = requestVersion;
      if (!targetLink) return;
      void copyText(targetLink).then(copied => {
        if (!dialog.open || closed || disposed || version !== requestVersion) return;
        if (live) copy.textContent = copied ? "Link copiado" : "Copiar link";
        if (!copied) {
          copyStatus.textContent = "Não foi possível copiar. O link foi selecionado; use Ctrl+C para copiar.";
          input.focus(); input.select();
          return;
        }
        if (live) {
          copyStatus.textContent = "Cole o link no WhatsApp, no Discord ou onde seus amigos estiverem.";
          return;
        }
        copyStatus.replaceChildren(svg(icon("checkCircle", "sm")), document.createTextNode(`Copiado. ${formatValidity(inviteData)}`));
      });
    });
    copy.disabled = false;
    if (!live) copy.prepend(svg(icon("copy", "sm")));
    let channelField: HTMLElement | null = null;
    let channelSelect: HTMLSelectElement | null = null;
    let optionsRow: HTMLElement | null = null;
    let daysSelect: HTMLSelectElement | null = null;
    let usesSelect: HTMLSelectElement | null = null;
    let activeChannel: string | null = initialInvite.destination?.channelId ?? target;
    let activeDays: number | null = daysFrom(initialInvite.expiresAt);
    let activeUses: number | null = initialInvite.maxUses;
    let requestedChannel = activeChannel ?? "";
    let requestedDays = clampOption(activeDays, 1, 7, 7);
    let requestedUses = clampOption(activeUses, 1, 10, 5);
    if (!live && server.channels.length) {
      channelSelect = el("select", { class: "input", id: `${titleId}-channel` },
        ...server.channels.map(room => el("option", { value: room.id, textContent: `# ${room.name}` })));
      channelSelect.dataset.focuskey = "invite-channel";
      if (activeChannel && server.channels.some(room => room.id === activeChannel)) {
        channelSelect.value = activeChannel;
      }
      activeChannel = channelSelect.value;
      requestedChannel = activeChannel;
      const channelLabel = el("label", { textContent: "Entra no canal" });
      channelLabel.htmlFor = channelSelect.id;
      channelField = el("div", { class: "field invite-option" }, channelLabel, channelSelect);
    }
    if (!live) {
      daysSelect = el("select", { class: "input", id: `${titleId}-days` },
        ...[1, 2, 3, 4, 5, 6, 7].map(n => el("option", { value: String(n), textContent: n === 1 ? "1 dia" : `${n} dias` })));
      daysSelect.dataset.focuskey = "invite-days";
      daysSelect.value = String(requestedDays);
      const daysLabel = el("label", { textContent: "Vale por" });
      daysLabel.htmlFor = daysSelect.id;
      usesSelect = el("select", { class: "input", id: `${titleId}-uses` },
        ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => el("option", { value: String(n), textContent: String(n) })));
      usesSelect.dataset.focuskey = "invite-uses";
      usesSelect.value = String(requestedUses);
      const usesLabel = el("label", { textContent: "Quantas pessoas" });
      usesLabel.htmlFor = usesSelect.id;
      optionsRow = el("div", { class: "invite-options" },
        el("div", { class: "field invite-option" }, daysLabel, daysSelect),
        el("div", { class: "field invite-option" }, usesLabel, usesSelect),
        channelField);
    }
    const dialog = el("dialog", { class: live ? "server-dialog" : "server-dialog invite-dialog" });
    dialog.setAttribute("aria-labelledby", titleId);
    const close = button(live ? "Fechar" : "Pronto", "Fechar convite", "close-invite", () => dialog.close());
    close.disabled = false;
    const dialogAbort = new AbortController();
    let refreshActiveInvites: (() => Promise<void>) | null = null;
    const activeInvites = !live && server.role !== "member"
      ? createInviteManager(client, server.id, {
          embedded: true,
          signal: dialogAbort.signal,
          onRefreshReady(refresh) { refreshActiveInvites = refresh; },
        })
      : null;
    const retry = button("Tentar de novo", "Tentar gerar o convite novamente", "retry-invite", () => {
      void loadInvite(requestedChannel, requestedDays, requestedUses);
    });
    retry.disabled = false;
    retry.hidden = true;
    const setControlsDisabled = (disabled: boolean): void => {
      if (channelSelect) channelSelect.disabled = disabled;
      if (daysSelect) daysSelect.disabled = disabled;
      if (usesSelect) usesSelect.disabled = disabled;
    };
    async function loadInvite(nextChannel: string, nextDays: number, nextUses: number): Promise<void> {
      const version = ++requestVersion;
      requestedChannel = nextChannel;
      requestedDays = nextDays;
      requestedUses = nextUses;
      activeChannel = null;
      activeDays = null;
      activeUses = null;
      currentLink = "";
      input.value = "";
      input.placeholder = "Gerando novo link…";
      if (live) copy.textContent = "Copiar link";
      copy.disabled = true;
      setControlsDisabled(true);
      retry.hidden = true;
      copyStatus.textContent = "Gerando novo convite…";
      try {
        const next = await client.createInvite(server.id, nextChannel || undefined,
          live ? undefined : { expiresInDays: nextDays, maxUses: nextUses });
        if (closed || disposed || !dialog.open || version !== requestVersion) return;
        currentInvite = next;
        activeChannel = next.destination?.channelId ?? nextChannel;
        const effectiveDays = daysFrom(next.expiresAt);
        activeDays = effectiveDays;
        activeUses = next.maxUses;
        currentLink = formatLink(next);
        showLink(document.activeElement === input);
        input.placeholder = "";
        terms.textContent = formatTerms(next);
        copy.disabled = false;
        setControlsDisabled(false);
        copyStatus.textContent = live ? "" : formatValidity(next);
        if (channelSelect && server.channels.some(room => room.id === activeChannel)) channelSelect.value = activeChannel;
        if (daysSelect && effectiveDays >= 1 && effectiveDays <= 7) daysSelect.value = String(effectiveDays);
        if (usesSelect && next.maxUses >= 1 && next.maxUses <= 10) usesSelect.value = String(next.maxUses);
        void refreshActiveInvites?.();
      } catch (error) {
        if (closed || disposed || !dialog.open || version !== requestVersion) return;
        activeChannel = null;
        activeDays = null;
        activeUses = null;
        currentLink = "";
        input.value = "";
        input.placeholder = "";
        copy.disabled = true;
        setControlsDisabled(false);
        retry.hidden = false;
        copyStatus.textContent = `${error instanceof Error ? error.message : "Não foi possível gerar o convite."} Tente de novo ou ajuste as opções.`;
      }
    }
    const onSelectChange = (): void => {
      const nextChannel = channelSelect ? channelSelect.value : requestedChannel;
      const nextDays = daysSelect ? Number(daysSelect.value) : requestedDays;
      const nextUses = usesSelect ? Number(usesSelect.value) : requestedUses;
      if (nextChannel === activeChannel && nextDays === activeDays && nextUses === activeUses) return;
      void loadInvite(nextChannel, nextDays, nextUses);
    };
    channelSelect?.addEventListener("change", onSelectChange);
    daysSelect?.addEventListener("change", onSelectChange);
    usesSelect?.addEventListener("change", onSelectChange);
    copy.classList.add("primary");
    const heading = el("h2", { id: titleId, textContent: live ? "Convidar para assistir à sua live" : `Convidar pessoas para ${server.name}` });
    let header: HTMLElement = heading;
    if (!live) {
      const closeX = button("", "Fechar convite", "close-invite-x", () => dialog.close());
      closeX.classList.add("ghost", "invite-close-x");
      closeX.disabled = false;
      closeX.append(svg(icon("x", "sm")));
      header = el("div", { class: "invite-head" }, heading, closeX);
    }
    dialog.append(el("div", { class: "stack" },
      header,
      terms,
      el("div", { class: "field invite-link-field" }, linkLabel, el("div", { class: "invite-link" }, input, copy)),
      copyStatus,
      optionsRow,
      activeInvites,
      el("div", { class: "row" }, close, retry)));
    dialog.addEventListener("close", () => {
      closed = true;
      requestVersion++;
      dialogAbort.abort();
      dialogs.delete(dialog);
      dialog.remove();
      if (!disposed && openerKey) restoreFocus(openerKey);
    }, { once: true });
    dialogs.add(dialog);
    document.body.append(dialog);
    dialog.showModal();
    copy.focus();
    if (copyOnOpen) copy.click();
  }

  function createServer(): void {
    void ask("Criar servidor", "", "Você será o dono e poderá convidar amigos, criar canais e renomear o servidor.", "Nome do servidor")
      .then(name => { if (name) void run(() => client.createServer(name)); });
  }

  /** Campo de convite com prévia do destino, igual ao da entrada. Os campos visíveis compartilham o valor. */
  function joinWidget(key: string, emptyLabel = "Entrar", label?: string): HTMLElement {
    const input = el("input", {
      id: `ms-join-${key}`,
      class: "input",
      placeholder: label ? "Cole o link do convite" : "Código ou link do convite",
      maxLength: 512,
      disabled: busy,
      value: joinValue,
      spellcheck: false,
      autocomplete: "off",
    });
    input.dataset.focuskey = key;
    const status = el("p", { id: `ms-join-status-${key}`, class: "small muted join-status", role: "status", textContent: joinPreview });
    input.setAttribute("aria-describedby", status.id);
    const fieldLabel = label ? el("label", { class: "small", htmlFor: input.id, textContent: label }) : null;
    if (!label) input.setAttribute("aria-label", "Código ou link do convite");
    const submit = el("button", { class: "btn primary sm join-submit", type: "submit", textContent: joinTarget ? `Entrar em ${joinTarget}` : emptyLabel, disabled: busy || !joinValue.trim() });
    submit.dataset.idleLabel = emptyLabel;
    const form = el("form", { class: "stack tight join-form" }, fieldLabel, input, status, submit);
    const paint = (): void => {
      for (const node of root.querySelectorAll<HTMLElement>(".join-status")) node.textContent = joinPreview;
      for (const node of root.querySelectorAll<HTMLButtonElement>(".join-submit")) {
        node.textContent = joinTarget ? `Entrar em ${joinTarget}` : node.dataset.idleLabel ?? "Entrar";
        node.disabled = busy || !joinValue.trim();
      }
      for (const node of root.querySelectorAll<HTMLInputElement>(".join-form input")) if (node !== document.activeElement) node.value = joinValue;
    };
    input.addEventListener("input", () => {
      joinValue = input.value;
      joinTarget = "";
      const version = ++joinVersion;
      clearTimeout(joinTimer);
      joinPreview = joinValue.trim() ? "Conferindo o convite…" : "";
      paint();
      if (!joinValue.trim()) return;
      joinTimer = window.setTimeout(() => {
        client.previewInvite(joinValue).then(preview => {
          if (version !== joinVersion || disposed) return;
          joinTarget = preview.server?.name ?? "";
          joinPreview = preview.server
            ? `Convite de ${preview.inviter.displayName} para ${preview.server.name}${preview.channel ? `, # ${preview.channel.name}` : ""}.`
            : `Convite de ${preview.inviter.displayName}.`;
          paint();
        }).catch((error: unknown) => {
          if (version !== joinVersion || disposed) return;
          joinPreview = `${error instanceof Error ? error.message : "Convite inválido."} Confira o convite ou peça um novo link a quem convidou.`;
          paint();
        });
      }, 400);
    });
    form.addEventListener("submit", event => {
      event.preventDefault();
      const value = input.value;
      joinValue = value;
      if (!value.trim()) { input.focus(); return; }
      void run(async () => {
        const session = client.session;
        if (!await confirmInvite(await client.previewInvite(value))) return;
        if (disposed || client.session !== session) return;
        const next = await client.redeemInvite(inviteCodeFrom(value, client.base));
        joinValue = ""; joinPreview = ""; joinTarget = ""; joinVersion++;
        clearInvite();
        return next;
      });
    });
    return form;
  }

  /** Painel fixo da própria transmissão: entrar ao vivo, convidar para assistir e os controles rápidos. */
  function shareDock(target: InviteDestination | null): HTMLElement | null {
    if (!options.onShare && !options.onOpenShare) return null;
    const me = snapshot?.me?.id;
    const mine = sharing && me ? (snapshot?.servers ?? []).flatMap(item => item.channels.flatMap(room =>
      room.live.filter(stream => stream.id === me).map(stream => ({ server: item, channel: room, stream }))))[0] : undefined;
    const dock = el("section", { class: `share-dock${sharing ? " on" : ""}`, ariaLabel: "Sua transmissão" });
    if (!sharing) {
      const share = button("Compartilhar tela", target ? `Compartilhar tela em ${target.channelName}` : "Escolher o que compartilhar", "share-here",
        () => target && options.onShare ? options.onShare(target) : options.onOpenShare?.());
      share.classList.add("primary", "block");
      share.prepend(svg(icon("screenShare", "sm")));
      dock.append(el("div", { class: "dock-head" },
        el("span", { class: "dock-icon" }, svg(icon("screenShare", "sm"))),
        el("div", { class: "grow" }, el("strong", {}, "Você não está ao vivo"),
          el("p", { class: "small muted" }, shareStatus.detectedGame ? `${shareStatus.detectedGame} está aberto` : "Janela ou tela com som."))), share);
      return dock;
    }
    const viewers = mine?.stream.live?.viewers ?? 0;
    const age = el("span", { class: "dock-age channel-live-age" });
    if (mine?.stream.live) { age.textContent = elapsed(mine.stream.live.since); liveTimes.set(age, mine.stream.live.since); }
    const thumbSrc = shareStatus.preview ?? mine?.stream.live?.preview ?? null;
    const thumb = thumbSrc ? el("img", { class: "dock-live-thumb", src: thumbSrc, alt: "" }) : el("span", { class: "dock-live-thumb dock-live-thumb-empty", ariaHidden: "true" }, svg(icon("screenShare", "sm")));
    const openBtn = button("", "Abrir sua live", "open-share", () => options.onOpenShare?.());
    openBtn.className = "dock-live-card";
    const action = shareStatus.endAction;
    const canEnd = !!options.onShareControl && !!action;
    const compact = canEnd && (action === "undo" || action === "retry");
    const title = !canEnd || action === "stop" ? "Você está ao vivo"
      : action === "retry" ? "Falha ao encerrar" : "Encerrando…";
    openBtn.append(...(compact ? [] : [thumb]),
      el("span", { class: "dock-live-info" },
        el("strong", {}, title),
        el("span", { class: "small muted dock-live-meta" }, age, mine?.stream.live ? " · " : "", shareStatus.paused ? "Pausada" : `${viewers} assistindo`)),
      ...(canEnd ? [] : [svg(icon("arrowRight", "sm"))]));
    dock.append(openBtn);
    if (canEnd && action) {
      dock.classList.add("with-stop");
      const pending = action === "pending";
      const label = action === "undo" ? "Desfazer encerramento" : action === "retry" ? "Tentar encerrar novamente"
        : pending ? "Encerrando transmissão" : "Encerrar minha transmissão";
      const stop = button(action === "undo" ? "Desfazer" : action === "retry" ? "Repetir" : "", label, "dock-end", () => {
        if (action !== "pending" && sharing && action === shareStatus.endAction) options.onShareControl?.(action);
      });
      stop.disabled = pending;
      stop.classList.add("dock-end");
      if (action === "stop" || pending) {
        stop.classList.add("live", "icon");
        stop.append(svg(icon("stop")));
      }
      dock.append(stop);
    }
    return dock;
  }

  function showLiveAlert(stream: FriendView, channelName: string): void {
    const message = `${stream.displayName} entrou ao vivo em #${channelName}`;
    const toast = el("div", { class: "live-alert" }, streamAvatar(stream), el("span", { class: "live-alert-text", textContent: message }));
    const timer = window.setTimeout(() => { liveAlertTimers.delete(timer); toast.remove(); }, liveAlertMs);
    liveAlertTimers.add(timer);
    const dismiss = (): void => { clearTimeout(timer); liveAlertTimers.delete(timer); toast.remove(); };
    const watch = el("button", { class: "btn sm primary", type: "button", textContent: "Assistir" });
    watch.addEventListener("click", () => { dismiss(); options.onWatch(stream); });
    const close = el("button", { class: "btn ghost sm live-alert-close", type: "button", ariaLabel: "Fechar aviso" }, svg(icon("x", "sm")));
    close.addEventListener("click", dismiss);
    toast.append(watch, close);
    liveAlerts.append(toast);
    // A notificação do sistema é um extra: sem permissão, ou se o navegador não deixar criá-la (Chrome no celular lança erro), vale o aviso no app.
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    try {
      const note = new Notification(message);
      liveNotifications.add(note);
      note.onclose = () => { liveNotifications.delete(note); };
      note.onclick = () => { window.focus(); note.close(); liveNotifications.delete(note); options.onWatch(stream); };
    } catch { /* Sem notificação do sistema: o aviso no app já foi mostrado. */ }
  }

  /** Avisa das lives que apareceram desde o snapshot anterior nos canais com aviso ligado. O primeiro snapshot só serve de ponto de partida. */
  function announceNewLives(): void {
    const current = snapshot;
    if (!current?.servers || current === announced) return;
    announced = current;
    const previous = knownLives;
    knownLives = new Map(current.servers.flatMap(item => item.channels.map(room => [room.id, new Set(room.live.map(stream => stream.id))] as const)));
    if (!previous) return;
    for (const item of current.servers) for (const room of item.channels) {
      const before = previous.get(room.id);
      // Canal que acabou de aparecer (entrei no servidor agora) não tem "antes": as lives dele já estavam no ar.
      if (!before || !isAlerting(room.id)) continue;
      for (const stream of room.live) if (!before.has(stream.id) && stream.id !== current.me?.id) showLiveAlert(stream, room.name);
    }
  }

  function render(): void {
    if (disposed) return;
    announceNewLives();
    emptyWatching = undefined;
    firstUsePage = false;
    if (snapshot) {
      if (loadingDirectory) stopDirectoryLoad();
      if (directoryLoadFailed) {
        alerts.replaceChildren();
        directoryLoadFailed = false;
      }
    }
    const previousMain = content.querySelector<HTMLElement>(".channel-main[data-channel]");
    const previousChannel = previousMain?.dataset.channel;
    const channelScrollTop = previousMain?.scrollTop;
    menuObserver.disconnect();
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const hadRootFocus = !active || active === document.body || root.contains(active);
    const focusKey = active && root.contains(active) ? active.dataset.focuskey : undefined;
    const selection = active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] as const : null;
    const railScrollTop = serverRail.querySelector<HTMLElement>(".server-rail")?.scrollTop ?? 0;
    const oldScroll = navigation.querySelector<HTMLElement>(".side-channel-scroll");
    const scrollTop = oldScroll?.scrollTop ?? 0;
    const openMenus = new Set([...root.querySelectorAll<HTMLDetailsElement>("details[data-action-menu][open]")].map(menu => menu.dataset.actionMenu));
    const actionMenu = (label: string, key: string) => {
      const summary = el("summary", { class: "btn ghost sm", textContent: label });
      summary.dataset.focuskey = `${key}-menu`;
      const items = el("div", { class: "context-actions menu" });
      const menu = el("details", { class: "action-menu", open: openMenus.has(key) }, summary, items);
      menu.dataset.actionMenu = key;
      menuObserver.observe(items);
      return { menu, items };
    };
    const servers = snapshot?.servers ?? [];
    const server = servers.find(item => item.id === serverId) ?? servers[0];
    const channel = server?.channels.find(item => item.id === channelId) ?? server?.channels[0];
    if (snapshot?.servers) { serverId = server?.id ?? ""; channelId = channel?.id ?? ""; remember(); }
    const rail = el("nav", { class: "server-rail" });
    const home = button("Amigos", "Abrir Amigos", "friends-home", () => { otherLivesOpen = false; friendsHome = true; render(); options.onOpenDirectory?.(); });
    home.prepend(svg(icon("users")));
    if (snapshot?.serverInvites?.some(invite => invite.incoming && invite.expiresAt * 1000 > Date.now())) {
      home.append(el("span", { class: "friend-invite-badge", ariaHidden: "true" }));
      home.title = home.ariaLabel = "Abrir Amigos, há convites de servidor";
    }
    rail.append(home);
    rail.setAttribute("aria-label", "Escolher servidor");
    for (const item of servers) {
      const pick = button("", item.name, `server-${item.id}`, () => { otherLivesOpen = false; friendsHome = false; serverId = item.id; channelId = ""; render(); options.onOpenDirectory?.(); });
      // "Galera do Tiro" vira GT: iniciais das duas primeiras palavras, ignorando as curtas como "de" e "do".
      const words = item.name.trim().split(/\s+/).filter(word => word.length > 2);
      pick.append((words.length > 1 ? [...words[0]!][0]! + [...words[1]!][0]! : item.name.trim().slice(0, 2)).toUpperCase());
      pick.classList.add("server-pick");
      setTint(pick, item.id);
      const liveCount = item.channels.reduce((total, channel) => total + channel.live.length, 0);
      if (liveCount && (friendsHome || item.id !== serverId)) pick.append(el("span", { class: "server-live-dot", ariaLabel: `${liveCount} transmissões em outro servidor` }));
      rail.append(pick);
    }
    const addServer = actionMenu("+", "add-server");
    addServer.menu.classList.add("server-add-menu");
    const addSummary = addServer.menu.querySelector("summary")!;
    addSummary.setAttribute("aria-label", "Adicionar servidor");
    addSummary.replaceChildren(svg(icon("plus")));
    addSummary.title = "Adicionar servidor";
    addServer.items.append(menuButton("Criar servidor", "Criar servidor", "server-create", createServer, "plus"));
    rail.append(addServer.menu);
    const stops = [...rail.querySelectorAll<HTMLElement>(railItems)].filter(node => !node.matches(":disabled"));
    const railStop = stops.find(node => node.dataset.focuskey === focusKey)
      ?? stops.find(node => node.dataset.focuskey === (friendsHome ? "friends-home" : "server-" + serverId))
      ?? stops[0];
    for (const node of stops) node.tabIndex = node === railStop ? 0 : -1;
    rail.addEventListener("focusin", event => {
      if (!(event.target instanceof HTMLElement) || !stops.includes(event.target)) return;
      for (const node of stops) node.tabIndex = node === event.target ? 0 : -1;
    });
    serverRail.replaceChildren(el("div", { class: "directory-brand", role: "img", ariaLabel: "madscreen" }, "m."), rail);
    rail.scrollTop = railScrollTop;
    const serverChannels = server?.channels ?? [];
    if (filterServerId !== serverId) {
      filterServerId = serverId;
      filterValue = "";
    }
    // O ⋯ de cada canal reúne o que se faz com ele: renomear e apagar são de quem administra, o aviso de live nova é de todos.
    // As chaves de foco precisam ser únicas por linha; o canal aberto mantém as curtas (channel-rename, channel-remove) que a captura de fidelidade e os testes procuram.
    const channelMenu = (item: ServerChannel): HTMLDetailsElement | null => {
      if (!server) return null;
      const { menu, items } = actionMenu("⋯", `channel-${item.id}`);
      menu.querySelector("summary")!.setAttribute("aria-label", `Opções de #${item.name}`);
      const focusKey = (action: string) => item.id === channelId ? `channel-${action}` : `channel-${action}-${item.id}`;
      const administers = server.role !== "member";
      if (administers) items.append(menuButton("Renomear canal", "Renomear canal", focusKey("rename"), () => {
        void ask("Renomear canal", item.name, undefined, "Nome do canal").then(name => { if (name) void run(() => client.renameChannel(server.id, item.id, name)); });
      }, "pencil"));
      const alerting = isAlerting(item.id);
      const alertText = alerting ? "Parar de avisar" : "Avisar quando alguém entrar ao vivo";
      items.append(menuButton(alertText, `${alerting ? "Parar de avisar em" : "Avisar quando alguém entrar ao vivo em"} #${item.name}`, focusKey("alert"), () => {
        const turnOn = !isAlerting(item.id);
        setAlerting(item.id, turnOn);
        // O navegador só aceita o pedido de permissão num gesto da pessoa: é aqui, ao ligar, e nunca antes.
        if (turnOn && typeof Notification !== "undefined" && Notification.permission === "default") {
          try { void Notification.requestPermission()?.catch(() => { /* Negada: fica só o aviso no app. */ }); } catch { /* Sem pedido de permissão: fica só o aviso no app. */ }
        }
        render();
      }, alerting ? "bellOff" : "bell"));
      if (administers && server.channels.length > 1) {
        const remove = menuButton("Apagar canal", "Apagar canal e encerrar suas transmissões", focusKey("remove"), () => {
          void ask("Apagar canal?", "", `O canal ${item.name} será removido e suas transmissões serão encerradas.`, `Digite ${item.name}`, item.name).then(ok => { if (ok) void run(() => client.removeChannel(server.id, item.id)); });
        }, "trash");
        remove.classList.add("destructive");
        items.append(el("hr", { class: "menu-sep" }), remove);
      }
      return menu;
    };
    const channelList = el("nav", { class: "stack tight", ariaLabel: "Canais do servidor" });
    for (const item of serverChannels) {
      const count = item.live.length;
      const pick = button("", "Abrir canal " + item.name + (count ? ", " + count + " ao vivo" : ""), "channel-" + item.id, () => {
        otherLivesOpen = false; channelId = item.id; remember(); render(); options.onOpenDirectory?.();
      });
      pick.append(el("span", { class: "channel-symbol", ariaHidden: "true" }, "#"), el("span", { class: "grow" }, item.name));
      if (count) pick.append(el("span", { class: "channel-live-count count", ariaHidden: "true" }, count + " ao vivo"));
      pick.classList.add("channel-pick");
      pick.setAttribute("aria-current", String(item.id === channelId));
      channelList.append(el("div", { class: "channel-row" }, pick, channelMenu(item)));
    }
    const filter = serverChannels.length >= 9
      ? el("input", { type: "text", class: "input", ariaLabel: "Filtrar canais", placeholder: "Filtrar canais", value: filterValue, autocomplete: "off" })
      : null;
    const filterWrap = filter ? el("label", { class: "channel-filter" }, svg(icon("search", "sm")), filter,
      el("span", { class: "filter-shortcut", ariaHidden: "true" }, el("kbd", {}, "Ctrl"), el("kbd", {}, "K"))) : null;
    let filterEmpty: HTMLElement | null = null;
    if (filter) {
      filter.dataset.focuskey = "channel-filter";
      filter.setAttribute("aria-keyshortcuts", "Control+k");
      filter.addEventListener("input", () => updateFilter(filter));
      const clear = button("Limpar", "Limpar filtro de canais", "clear-channel-filter", () => {
        filter.value = "";
        updateFilter(filter);
        filter.focus();
      });
      clear.classList.add("ghost");
      filterEmpty = el("div", { class: "channel-filter-empty", hidden: true }, el("span", { role: "status" }), clear);
    }
    const serverLives = serverChannels.flatMap(item => item.live.map(stream => ({ item, stream })));
    const visibleLives = serverLives.slice(0, 3);
    const liveStack = el("div", { class: "side-live-stack" });
    for (const { item, stream } of visibleLives) {
      const watch = button("", "Assistir à transmissão de " + stream.displayName + " em " + item.name, "side-live-" + stream.id, () => {
        otherLivesOpen = false; channelId = item.id; remember(); render(); options.onWatch(stream);
      });
      watch.className = "side-live-avatar";
      watch.append(avatar(stream));
      liveStack.append(watch);
    }
    if (serverLives.length > visibleLives.length) {
      const extra = serverLives.length - visibleLives.length;
      liveStack.append(el("span", { class: "side-live-more", ariaLabel: extra + " outras transmissões" }, "+" + extra));
    }
    const liveSection = serverLives.length ? el("section", { class: "side-live", ariaLabel: "Ao vivo no servidor" },
      el("h2", { class: "side-label" }, "Ao vivo no servidor"),
      el("div", { class: "side-live-row" }, liveStack, el("span", { class: "side-live-names", title: visibleLives.map(({ stream }) => stream.displayName).join(", ") },
        new Intl.ListFormat("pt-BR").format(visibleLives.map(({ stream }) => stream.displayName))))) : null;
    addServer.items.append(el("hr", { class: "menu-sep" }), el("div", { class: "server-join stack tight" },
      el("span", { class: "menu-label" }, svg(icon("link", "sm")), "Entrar com convite"), joinWidget("join-code")));
    // Quem administra cria canal direto do "+", sem menu no meio.
    const createChannel = server && server.role !== "member" ? button("", "Criar canal", "channel-create", () => {
      void ask("Criar canal", "", undefined, "Nome do canal").then(name => { if (name) void run(() => client.createChannel(server.id, name)); });
    }) : null;
    createChannel?.classList.add("ghost");
    createChannel?.prepend(svg(icon("plus", "sm")));
    const user = client.session?.user;
    const liveMine = sharing && user ? servers.flatMap(item => item.channels.filter(room => room.live.some(s => s.id === user.id)))[0] : undefined;
    const profile = el("div", { class: "channel-profile" }, user ? avatar(user, true) : null,
      el("div", { class: "grow" }, el("strong", {}, user?.displayName ?? "Conta"), el("p", { class: "small muted" }, liveMine ? `Ao vivo em # ${liveMine.name}` : "Online")));
    if (options.onSettings) { const settings = button("", "Abrir configurações da conta", "account-settings", options.onSettings); settings.append(svg(icon("settings"))); profile.append(settings); }
    let serverTitle: HTMLElement = el("h2", { class: "server-name", textContent: server?.name ?? "Seus servidores" });
    content.replaceChildren();
    liveTimes.clear();
    watchButtons.clear();
    featuredWatchLabel = null;
    alongsideButton = null;
    let memberToggle: HTMLButtonElement | null = null;
    const emptyStartCard = (): HTMLElement => {
      const create = button("Criar um servidor", "Criar um servidor", "empty-create", createServer);
      return el("aside", { class: "card stack empty-main empty-start", ariaLabel: "Sem servidor" },
        el("p", { class: "eyebrow" }, "Sem servidor"),
        el("h2", {}, "Você ainda não está em nenhum servidor"),
        joinWidget("empty-join", "Entrar com convite", "Convite"),
        create);
    };
    let autoClosedOtherLives = false;
    if (snapshot && !snapshot.servers) {
      content.append(banner("info", "O servidor de sinalização precisa ser atualizado para oferecer servidores e canais."));
    } else if (!snapshot) {
      if (showSkeleton) content.append(loadingChannel());
    } else if (!server || !channel) {
      if (!friendsHome) content.append(emptyStartCard());
    } else if (channelBodyLoading) {
      content.append(loadingChannel());
    } else {
      const target: InviteDestination = { serverId: server.id, serverName: server.name, channelId: channel.id, channelName: channel.name };
      const makeShare = (key: string) => {
        const share = button("Compartilhar tela", `Compartilhar tela em ${channel.name}`, key, () => sharing ? options.onOpenShare?.() : options.onShare?.(target));
        share.classList.add("live", "channel-share");
        share.prepend(svg(icon("screenShare", "sm")));
        return share;
      };
      const main = el("div", { class: `channel-main${channel.live.length ? " has-featured" : ""}` });
      main.dataset.channel = JSON.stringify([server.id, channel.id]);
      const [featured, ...otherLives] = channel.live;
      if (featured) {
        const watch = button("Assistir", "", "watch-" + featured.id, () => options.onWatch(featured));
        watch.classList.add("primary");
        featuredWatchLabel = el("span", {}, "Assistir");
        watch.replaceChildren(svg(icon("play", "sm")), featuredWatchLabel);
        watchButtons.set(watch, featured);
        if (options.watchCount) {
          alongsideButton = button("", "Abrir ao lado: " + featured.displayName, "alongside-" + featured.id, () => {
            if (options.watchCount?.() !== 2) options.onWatch(featured, true);
          });
          alongsideButton.append(svg(icon("columns", "sm")));
        }
        const age = el("span", { class: "pill channel-live-age" });
        if (featured.live) { age.textContent = elapsed(featured.live.since); liveTimes.set(age, featured.live.since); }
        const heroPreview = featured.live?.preview ? el("img", { class: "frame", src: featured.live.preview, alt: "" }) : null;
        const hero = el("article", { class: `channel-live-card tile channel-featured${heroPreview ? " has-preview" : ""}` },
          heroPreview, el("div", { class: "tl channel-live-stats" }, liveBadge(), age), viewerCount(featured),
          el("div", { class: "info" }, streamAvatar(featured), streamName(featured, true), watch, alongsideButton));
        if (featured.live?.preview) {
          const amb = el("canvas", { class: "channel-ambient", width: 32, height: 18, ariaHidden: "true" });
          const drawAmb = () => { if (heroPreview && heroPreview.naturalWidth) amb.getContext("2d")?.drawImage(heroPreview, 0, 0, 32, 18); };
          if (heroPreview) { if (heroPreview.complete) drawAmb(); else heroPreview.addEventListener("load", drawAmb, { once: true }); }
          main.append(amb);
        }
        const more = el("div", { class: "channel-live-more" });
        for (const stream of otherLives) {
          const pick = button("", "", "watch-" + stream.id, () => options.onWatch(stream));
          const thumb = stream.live?.preview ? el("img", { class: "frame", src: stream.live.preview, alt: "" }) : null;
          pick.className = `channel-live-card channel-live-pick tile${thumb ? " has-preview" : ""}`;
          pick.append(thumb ?? "", el("span", { class: "tl" }, liveBadge()), viewerCount(stream),
            el("div", { class: "info" }, streamAvatar(stream), streamName(stream), svg(icon("play", "sm"))));
          watchButtons.set(pick, stream);
          more.append(pick);
        }
        main.append(el("section", { class: "channel-live-grid", ariaLabel: "Ao vivo neste canal" }, hero, more));
      }
      const firstUse = !featured && server.members.length <= 1 && server.role !== "member";
      firstUsePage = firstUse;
      if (firstUse) {
        // Conta nova: o servidor só tem você. Sem amigos não há quem assista, então convidar vem antes.
        const inviteNow = button("Convidar amigos", "Criar convite deste canal", "empty-invite", () => { void run(() => invite(server)); });
        inviteNow.classList.add("primary");
        inviteNow.prepend(svg(icon("userPlus", "sm")));
        const shareAlone = options.onShare ? makeShare("empty-share") : null;
        shareAlone?.classList.remove("live");
        shareAlone?.classList.add("first-use-secondary");
        const rename = server.role === "owner" ? button("Trocar o nome", "Renomear servidor", "empty-rename", () => {
          void ask("Renomear servidor", server.name, "Todo mundo vê o nome novo na hora.", "Nome do servidor").then(name => { if (name) void run(() => client.renameServer(server.id, name)); });
        }) : null;
        rename?.classList.add("ghost");
        rename?.prepend(svg(icon("pencil", "sm")));
        main.append(el("div", { class: "first-use" },
          el("p", { class: "eyebrow" }, "Primeiro uso"),
          el("h1", {}, "Chame seus amigos para cá"),
          el("p", { class: "small first-use-lead", textContent: `${server.name} está pronto. Quando alguém entrar e compartilhar a tela, a live aparece aqui como imagem.` }),
          el("div", { class: "row first-use-actions" }, inviteNow, shareAlone, rename),
          el("ol", { class: "first-use-checklist" },
            el("li", { class: "done" }, el("span", { class: "first-use-step" }, "1"), "Servidor criado"),
            el("li", {}, el("span", { class: "first-use-step" }, "2"), "Convidar pelo menos 1 amigo"),
            el("li", {}, el("span", { class: "first-use-step" }, "3"), "Ir ao vivo pela primeira vez")),
          el("div", { class: "first-use-slots", ariaHidden: "true" }, el("div"), el("div"), el("div"))));
      } else if (!featured) {
        const watching = options.watchingName?.() ?? null;
        emptyWatching = watching;
        if (watching) {
          main.append(el("div", { class: "empty-main channel-empty" }, svg(icon("radio")), el("h2", {}, `Ninguém ao vivo no # ${channel.name}`),
            el("p", { class: "small" }, `A live de ${watching} continua no canto enquanto você navega.`)));
        } else {
          const shareFirst = options.onShare ? makeShare("empty-share") : null;
          if (shareFirst) {
            shareFirst.classList.remove("live");
            shareFirst.classList.add("primary");
          }
          main.append(el("div", { class: "empty-main channel-empty" }, svg(icon("monitor")), el("h2", {}, `Ninguém ao vivo no # ${channel.name}`),
            el("p", { class: "small" }, "Quando alguém compartilhar, aparece aqui."), shareFirst));
        }
      }
      const otherServers = el("div", { class: "channel-discovery-grid" });
      const liveIds = new Set(serverLives.map(({ stream }) => stream.id));
      for (const item of servers) for (const room of item.channels) {
        if (room === channel) continue;
        for (const stream of room.live) {
          liveIds.add(stream.id);
          if (item === server) continue;
          const go = button("", `Assistir à transmissão de ${stream.displayName} em ${item.name}, # ${room.name}`, `also-${item.id}-${room.id}-${stream.id}`, () => {
            otherLivesOpen = false; friendsHome = false; serverId = item.id; channelId = room.id; remember(); render(); options.onWatch(stream);
          });
          go.className = "channel-discovery-card";
          const otherThumb = stream.live?.preview ? el("img", { class: "frame", src: stream.live.preview, alt: "" }) : null;
          go.append(el("span", { class: `tile channel-live-card${otherThumb ? " has-preview" : ""}`, ariaHidden: "true" }, otherThumb, el("span", { class: "tl" }, liveBadge()),
            otherThumb ? null : el("span", { class: "info" }, el("span", { class: "who" }, el("b", {}, stream.displayName), el("span", {}, stream.live?.title || "Tela compartilhada")))),
            el("span", { class: "channel-discovery-meta" }, streamAvatar(stream),
              el("span", { class: "channel-discovery-name" }, el("b", {}, stream.live?.title || "Tela compartilhada"),
                el("small", {}, `${stream.displayName} em ${item.name}, # ${room.name}`))));
          otherServers.append(go);
        }
      }
      const otherCount = otherServers.childElementCount;
      const seeAll = otherCount ? button("Ver tudo", "Ver todas as lives em outros servidores", "other-servers-all", () => { savedChannelScroll = main.scrollTop; otherLivesOpen = true; render(); root.querySelector<HTMLElement>('[data-focuskey="other-lives-back"]')?.focus({ preventScroll: true }); }) : null;
      seeAll?.classList.add("ghost", "sm", "channel-see-all");
      if (otherCount) main.append(channelSection("Em outros servidores", `${otherCount} ao vivo`, otherServers, seeAll));
      const online = server.members.filter(person => person.online && !liveIds.has(person.id));
      if (online.length && !firstUse) {
        const people = el("ul", { class: "channel-online" });
        for (const person of online) people.append(el("li", {}, avatar(person, true),
          el("div", {}, el("b", {}, person.displayName + (person.id === user?.id ? " (você)" : "")), el("small", {}, person.watching ? `Assistindo ${person.watching}` : "Online"))));
        main.append(channelSection("Online agora", `${online.length} fora de live`, people));
      }
      const members = el("aside", { class: "server-members", hidden: !membersExpanded, ariaLabel: "Membros do servidor" });
      const toggleMembers = () => {
        if (activePage === "watch") watchMembersExpanded = !watchMembersExpanded;
        else if (activePage === "share") shareMembersExpanded = !shareMembersExpanded;
        else membersExpanded = !membersExpanded;
        applyPage();
      };
      memberToggle = button("Membros", "Mostrar ou ocultar membros", "toggle-members", toggleMembers); memberToggle.prepend(svg(icon("users", "sm"))); memberToggle.setAttribute("aria-expanded", String(membersExpanded));
      memberToggle.classList.add("ghost");
      const closeMembers = button("", "Ocultar membros", "close-members", toggleMembers); closeMembers.append(svg(icon("x", "sm")));
      members.append(el("div", { class: "row" }, el("span", { class: "eyebrow grow" }, `Membros, ${server.members.length}`), closeMembers));
      const roster = el("div", { class: "stack tight mt" });
      const liveMembers = new Map(server.channels.flatMap(item => item.live.map(stream => [stream.id, stream] as const)));
      const group = (person: typeof server.members[number]) => liveMembers.has(person.id) ? "Transmitindo" : person.online ? "Online" : "Offline";
      const order = ["Transmitindo", "Online", "Offline"];
      let lastGroup = "";
      for (const person of [...server.members].sort((a, b) => order.indexOf(group(a)) - order.indexOf(group(b)))) {
        const heading = group(person);
        if (heading !== lastGroup) {
          roster.append(el("span", { class: "eyebrow roster-group" }, `${heading} — ${server.members.filter(member => group(member) === heading).length}`));
          lastGroup = heading;
        }
        const live = liveMembers.get(person.id);
        const portrait = avatar(person, person.online);
        if (live) {
          const presence = portrait.querySelector<HTMLElement>(".presence");
          presence?.classList.add("live");
          presence?.replaceChildren(svg(icon("radio", "sm")));
          presence?.setAttribute("title", "Ao vivo");
        }
        const name = el("span", { class: "name" }, el("span", { class: "member-name", textContent: person.displayName, title: person.displayName }));
        if (person.role !== "member") name.append(el("span", { class: "role" }, person.role === "owner" ? "Dono" : "Admin"));
        const row = el("div", { class: `member member-row${person.online ? "" : " offline"}` }, portrait,
          el("div", { class: "text member-identity" }, name, el("span", { class: "activity", textContent: live ? `Ao vivo, ${live.live?.title || "Tela compartilhada"}` : person.online ? "Online" : "Offline" })));
        const isMe = person.id === snapshot?.me?.id;
        const canKick = !isMe && person.role !== "owner" && (server.role === "owner" || server.role === "admin" && person.role === "member");
        // As ações ficam no ⋯: um botão fixo na linha cortava o nome no painel de 248 px.
        const actions = actionMenu("⋯", `member-${person.id}`);
        actions.menu.querySelector("summary")!.setAttribute("aria-label", `Opções de ${person.displayName}`);
        // Grupos da prancha 22 (pessoa, permissões, remover): o separador só entra entre grupos que existem.
        const separate = () => { if (actions.items.childElementCount) actions.items.append(el("hr", { class: "menu-sep" })); };
        if (!isMe) {
          if (live) {
            const watchText = `Assistir live de ${person.displayName}`;
            actions.items.append(menuButton(watchText, watchText, `live-${person.id}`, () => { actions.menu.open = false; options.onWatch(live); }, "play"));
          }
          const muted = isMutedForMe(person.id);
          const muteText = muted ? "Ouvir de novo" : "Silenciar para mim";
          actions.items.append(menuButton(muteText, `${muteText}: ${person.displayName}`, `mute-${person.id}`, () => { setMutedForMe(person.id, !isMutedForMe(person.id)); render(); }, muted ? "volume" : "volumeOff"));
        }
        // O dono muda qualquer papel; o admin só promove um membro comum. Remover admin e transferir continuam sendo do dono.
        const canRole = person.role !== "owner" && (server.role === "owner" || (server.role === "admin" && person.role === "member"));
        if (canRole) {
          separate();
          actions.items.append(menuButton(person.role === "admin" ? "Remover admin" : "Tornar admin", `Alterar permissão de ${person.displayName}`, `role-${person.id}`, () => { void run(() => client.setMemberRole(server.id, person.id, person.role === "admin" ? "member" : "admin")); }, "shield"));
          if (server.role === "owner") actions.items.append(menuButton("Transferir propriedade", `Transferir propriedade para ${person.displayName}`, `transfer-${person.id}`, () => { void ask("Transferir propriedade?", undefined, `${person.displayName} será o novo dono. Você ficará como administrador.`).then(ok => { if (ok) void run(() => client.transferServer(server.id, person.id)); }); }, "crown"));
        }
        if (canKick) {
          // Para o admin, Tornar admin e Remover do servidor ficam no mesmo grupo da prancha.
          if (!(server.role === "admin" && person.role === "member")) separate();
          const kick = menuButton("Remover do servidor", `Remover ${person.displayName} do servidor`, `kick-${person.id}`, () => { void ask("Remover membro?", undefined, `${person.displayName} perderá acesso aos canais e às transmissões deste servidor.`).then(ok => { if (ok) void run(() => client.removeMember(server.id, person.id)); }); }, "userMinus");
          kick.classList.add("destructive");
          actions.items.append(kick);
        }
        if (actions.items.childElementCount) row.append(actions.menu);
        roster.append(row);
      }
      members.append(roster);
      autoClosedOtherLives = otherLivesOpen && otherCount === 0;
      if (autoClosedOtherLives) otherLivesOpen = false;
      if (otherLivesOpen) {
        const back = button("Voltar", "Voltar para o canal", "other-lives-back", () => {
          otherLivesOpen = false;
          render();
          const restored = content.querySelector<HTMLElement>(".channel-main[data-channel]");
          if (restored) restored.scrollTop = savedChannelScroll;
          const returnTarget = root.querySelector<HTMLElement>('[data-focuskey="other-servers-all"]')
            ?? topbar.querySelector<HTMLElement>(".topbar-title h1")
            ?? restored;
          returnTarget?.focus({ preventScroll: true });
        });
        back.classList.add("ghost", "other-lives-back");
        otherServers.classList.add("other-lives-grid");
        const heading = el("div", { class: "other-lives-heading" }, el("h1", {}, "Lives em outros servidores"), el("span", {}, `${otherCount} ao vivo`));
        main.replaceChildren(back, heading, otherServers);
        main.classList.add("other-lives-page");
      }
      content.append(el("div", { class: "channel-body" }, main, members));
    }
    const openInvite = () => { if (server) void run(() => invite(server)); };
    if (server) {
      const serverMenu = actionMenu(server.name, `server-${server.id}`);
      serverMenu.menu.classList.add("server-title-menu");
      const serverSummary = serverMenu.menu.querySelector("summary")!;
      serverSummary.setAttribute("aria-label", "Opções do servidor");
      serverSummary.title = server.name;
      serverSummary.replaceChildren(el("span", { class: "server-title", textContent: server.name }), svg(icon("chevronDown", "sm")));
      serverTitle = serverMenu.menu;
      if (server.role === "owner") {
        // Como a escolha de um item, o menu fecha antes do diálogo e o foco volta ao acionador quando ele fecha.
        serverMenu.items.append(menuButton("Convidar pessoas", `Convidar pessoas para ${server.name}`, "server-invite", () => { serverMenu.menu.open = false; serverSummary.focus(); openInvite(); }, "userPlus"));
      }
      if (server.role !== "member") {
        const invites = createInviteManager(client, server.id);
        const invitesSummary = invites.querySelector("summary")!;
        invitesSummary.className = "menu-item";
        invitesSummary.prepend(svg(icon("ticket", "sm")));
        serverMenu.items.append(invites);
      }
      const leaveServer = menuButton("Sair do servidor", "Sair do servidor", "server-leave", () => {
        if (server.role === "owner") {
          // O Hub recusa a saída do dono: o diálogo só explica o caminho, sem chamar a API.
          void ask(`Sair de ${server.name}?`, undefined, "Você é o dono. Passe a propriedade a outro membro, no menu ⋯ dele, ou apague o servidor antes de sair.", undefined, undefined, { confirm: "Entendi", cancel: false });
          return;
        }
        void ask("Sair do servidor?", undefined, "Suas transmissões neste servidor serão encerradas. Você precisará de um novo convite para voltar.").then(ok => { if (ok) void run(() => client.leaveServer(server.id)); });
      }, "logout");
      if (server.role === "owner") {
        serverMenu.items.append(menuButton("Renomear servidor", "Renomear servidor", "server-rename", () => { void ask("Renomear servidor", server.name, "Todo mundo vê o nome novo na hora.", "Nome do servidor").then(name => { if (name) void run(() => client.renameServer(server.id, name)); }); }, "pencil"));
      }
      if (server.role === "owner") serverMenu.items.append(el("hr", { class: "menu-sep" }));
      serverMenu.items.append(leaveServer);
      if (server.role === "owner") {
        const remove = menuButton("Apagar servidor", "Apagar servidor", "server-remove", () => { void ask(`Apagar ${server.name}?`, "", `${server.members.length === 1 ? "O único membro sai" : `Os ${server.members.length} membros saem`}, os canais e convites somem e as lives no ar caem. Não dá para desfazer.`, `Escreva ${server.name} para confirmar`, server.name, { confirm: "Apagar servidor" }).then(ok => { if (ok) void run(() => client.removeServer(server.id)); }); }, "trash");
        remove.classList.add("destructive");
        serverMenu.items.append(remove);
      }
    }
    // As regiões do canal e dos membros continuam no conteúdo.
    const workspace = root.querySelector<HTMLElement>(".server-workspace")!;
    workspace.querySelector(":scope > .server-members")?.remove();
    const members = content.querySelector<HTMLElement>(".server-members");
    if (members) workspace.append(members);
    // Qualquer membro convida; listar e revogar convites continua no menu do servidor, para dono e admins.
    const inviteButton = server && channel ? button("Convidar pessoas", `Convidar pessoas para ${server.name}`, "invite", openInvite) : null;
    inviteButton?.classList.add("side-invite");
    inviteButton?.prepend(svg(icon("userPlus", "sm")));
    const channelScroll = el("div", { class: "side-channel-scroll" }, channelList, filterEmpty, liveSection);
    const channels = el("div", { class: "side-channels" },
      server ? el("div", { class: "side-label" }, el("span", {}, "Canais"),
        server.channels.length >= 9 ? el("span", { class: "side-channel-count" }, String(server.channels.length)) : null, createChannel) : null,
      filterWrap, channelScroll);
    const target = server && channel ? { serverId: server.id, serverName: server.name, channelId: channel.id, channelName: channel.name } : null;
    const dock = shareDock(target);
    const back = button(channel && !friendsHome ? `# ${channel.name}` : "Voltar", "Voltar para o canal", "back-channel", () => options.onOpenDirectory?.());
    back.classList.add("back-channel", "ghost");
    back.prepend(svg(icon("arrowLeft", "sm")));
    const liveHere = channel?.live.length ?? 0;
    const memberCount = server?.members.length ?? 0;
    const onlineTotal = server?.members.filter(person => person.online).length ?? 0;
    const title = channel ? el("div", { class: "topbar-title" },
      el("h1", { tabIndex: -1 }, el("span", { class: "channel-hash", ariaHidden: "true" }, "#"), el("span", { class: "channel-title-name" }, channel.name)),
        el("p", {}, channelBodyLoading ? "carregando..." : `${liveHere ? `${liveHere} ao vivo` : "ninguém ao vivo"}, ${onlineTotal} online`))
      : showSkeleton ? el("div", { class: "topbar-title", role: "status" }, el("h1", {}, "Carregando canais…")) : null;
    topbar.replaceChildren(back, ...(title ? [title] : []), el("div", { class: "topbar-actions" }, friendsHome ? null : memberToggle));
    const liveTotal = serverLives.length;
    const serverStatus = server ? el("p", { class: "side-server-status" },
      memberCount === 1 ? "só você por enquanto" : `${memberCount} membros, ${liveTotal} ao vivo`) : null;
    navigation.replaceChildren(el("div", { class: "side-head" }, el("div", { class: "side-server" }, serverTitle, serverStatus), inviteButton),
      channels, el("div", { class: "side-footer" }, dock, profile));
    if (filter) updateFilter(filter);
    if (oldScroll?.dataset.serverId === serverId) channelScroll.scrollTop = scrollTop;
    channelScroll.dataset.serverId = serverId;
    content.classList.toggle("friends-content", friendsHome && !loadingDirectory);
    if (friendsHome) {
      workspace.querySelector(":scope > .server-members")?.remove();
      navigation.replaceChildren(el("div", { class: "side-head" }, el("h1", { textContent: "Amigos" })), el("div", { class: "side-channels" }), el("div", { class: "side-footer" }, dock, profile));
      if (!loadingDirectory) {
        content.replaceChildren(friends.root, ...(snapshot?.servers?.length === 0 ? [emptyStartCard()] : []));
      }
      if (snapshot) friends.update(snapshot);
    }
    applyPage();
    const nextMain = content.querySelector<HTMLElement>(".channel-main[data-channel]");
    if (autoClosedOtherLives && nextMain) nextMain.scrollTop = savedChannelScroll;
    else if (!otherLivesOpen && nextMain && nextMain.dataset.channel === previousChannel && channelScrollTop) nextMain.scrollTop = channelScrollTop;
    queueMenuLayout();
    refreshWatchActions();
    for (const region of [serverRail, navigation, topbar]) region.setAttribute("aria-busy", String(busy));
    content.setAttribute("aria-busy", String(busy || loadingDirectory));
    let focusRestored = false;
    if (focusKey && (!busy || focusKey === "channel-filter")) for (const node of root.querySelectorAll<HTMLElement>("[data-focuskey]")) if (node.dataset.focuskey === focusKey && !node.closest("[hidden]") && !node.matches(":disabled")) {
      focusDirectoryControl(node);
      focusRestored = true;
      if (node instanceof HTMLInputElement && selection) node.setSelectionRange(...selection);
      break;
    }
    if (autoClosedOtherLives && !focusRestored && !busy && activePage === "servers" && hadRootFocus) {
      (topbar.querySelector<HTMLElement>(".topbar-title h1") ?? nextMain)?.focus({ preventScroll: true });
    } else if (focusKey && !focusRestored && !busy) restoreFocus(focusKey);
  }

  function focusDirectoryControl(node: HTMLElement): void {
    node.focus({ preventScroll: true });
    const panel = node.closest<HTMLElement>(".channel-main[data-channel]");
    if (!panel) return;
    const outline = getComputedStyle(node);
    const outset = outline.outlineStyle === "none" ? 0
      : Math.max(0, parseFloat(outline.outlineWidth) + parseFloat(outline.outlineOffset));
    const panelTop = panel.getBoundingClientRect().top + panel.clientTop;
    const card = node.getBoundingClientRect();
    const top = card.top - outset - panelTop;
    const bottom = card.bottom + outset - panelTop - panel.clientHeight;
    if (top < 0) panel.scrollTop += Math.floor(top);
    else if (bottom > 0) panel.scrollTop += Math.ceil(bottom);
  }

  function restoreFocus(key: string): void {
    const candidates = [...root.querySelectorAll<HTMLElement>("[data-focuskey]")];
    const available = (node: HTMLElement) => !node.closest("[hidden]") && !node.matches(":disabled") && node.getClientRects().length > 0;
    const target = candidates.find(node => node.dataset.focuskey === key && available(node))
      ?? candidates.find(node => node.matches('.channel-pick[aria-current="true"]') && available(node))
      ?? candidates.find(node => node.matches("summary") && available(node));
    if (target) focusDirectoryControl(target);
  }

  function applyPage(): void {
    content.hidden = activePage !== "servers";
    pageHost.hidden = activePage === "servers";
    pageHost.classList.toggle("watching", activePage === "watch");
    root.dataset.page = activePage;
    const workspace = root.querySelector<HTMLElement>(".server-workspace")!;
    const members = workspace.querySelector<HTMLElement>(":scope > .server-members");
    // Sem servidor não há membros: a coluna não fica reservada vazia.
    const showMembers = !(otherLivesOpen && activePage === "servers") && !firstUsePage && !!members && (activePage === "watch" ? watchMembersExpanded : activePage === "share" ? shareMembersExpanded : membersExpanded && activePage === "servers");
    workspace.classList.toggle("members-collapsed", !showMembers);
    // Na página do canal o cabeçalho só existe com canal; nas outras páginas ele oferece a volta.
    topbar.hidden = (otherLivesOpen && activePage === "servers") || firstUsePage || (activePage === "servers" && !showSkeleton && (friendsHome || !topbar.querySelector(".topbar-title")));
    if (members) members.hidden = !showMembers;
    root.querySelector('[data-focuskey="toggle-members"]')?.setAttribute("aria-expanded", String(showMembers));
    // Em Conta o destaque fica só no avatar: um destaque por região.
    for (const node of serverRail.querySelectorAll<HTMLElement>('[data-focuskey="friends-home"], .server-pick')) {
      node.setAttribute("aria-pressed", String(activePage !== "settings" && (node.dataset.focuskey === "friends-home" ? friendsHome : !friendsHome && node.dataset.focuskey === `server-${serverId}`)));
    }
    for (const [key, page] of [["open-share", "share"], ["account-settings", "settings"]]) {
      root.querySelector(`[data-focuskey="${key}"]`)?.setAttribute("aria-current", String(activePage === page));
    }
  }

  function showError(error: unknown): void {
    if (disposed) return;
    if (!snapshot) {
      stopDirectoryLoad();
      directoryLoadFailed = true;
      if (!busy) render();
    }
    const retry = button("Tentar novamente", "Carregar servidores novamente", "retry-directory", () => {
      if (busy) return;
      const previous = snapshot;
      if (!previous) startDirectoryLoad();
      void run(async () => {
        try {
          const next = await client.servers();
          if (snapshot === previous) return next;
        } catch (retryError) {
          if (snapshot === previous) showError(retryError);
        }
      });
    });
    retry.disabled = false;
    alerts.replaceChildren(banner("error", error instanceof Error ? error.message : "Não foi possível entrar no servidor."), retry);
  }

  startDirectoryLoad();
  render();
  return {
    pageHost,
    setPage(page: string) {
      if (page === "watch" && activePage !== "watch") watchMembersExpanded = false;
      if (page === "share" && activePage !== "share") shareMembersExpanded = false;
      activePage = page;
      applyPage();
    },
    setSharing(active: boolean, status?: ShareDockStatus) {
      const next = status ?? shareStatus;
      if (sharing === active && JSON.stringify(next) === JSON.stringify(shareStatus)) return;
      sharing = active; shareStatus = next; render();
    },
    root,
    show() { if (emptyWatching !== undefined && emptyWatching !== (options.watchingName?.() ?? null)) render(); else refreshWatchActions(); },
    focusWatchReturn(friendId?: string) { restoreFocus(friendId ? "watch-" + friendId : ""); },
    showChannelLoading(next: Snapshot) {
      if (disposed) return;
      snapshot = next;
      channelBodyLoading = true;
      if (next.destination) { friendsHome = false; serverId = next.destination.serverId; channelId = next.destination.channelId; }
      stopDirectoryLoad();
      render();
    },
    update(next: Snapshot) { if (disposed) return; snapshot = next; channelBodyLoading = false; if (next.destination) { friendsHome = false; serverId = next.destination.serverId; channelId = next.destination.channelId; } render(); },
    select(target: InviteDestination) { otherLivesOpen = false; friendsHome = false; serverId = target.serverId; channelId = target.channelId; remember(); render(); },
    setConnected(connected: boolean) { friends.setConnected(connected); connection.hidden = connected; connection.textContent = "Sem conexão. Tentando reconectar…"; },
    showError,
    dispose() { friends.dispose(); disposed = true; for (const timer of liveAlertTimers) clearTimeout(timer); liveAlertTimers.clear(); for (const note of liveNotifications) { try { note.close(); } catch { /* O navegador já pode ter encerrado a notificação. */ } } liveNotifications.clear(); liveAlerts.remove(); stopDirectoryLoad(); narrowMembers?.removeEventListener("change", onNarrowMembers); clearTimeout(joinTimer); menuObserver.disconnect(); cancelAnimationFrame(menuFrame); window.removeEventListener("resize", queueMenuLayout); window.removeEventListener("scroll", queueMenuLayout, true); root.removeEventListener("toggle", onMenuToggle, true); document.removeEventListener("pointerdown", closeMenus); document.removeEventListener("keydown", onFilterShortcut); root.removeEventListener("keydown", onKeyDown); clearInterval(ageTimer); liveTimes.clear(); watchButtons.clear(); for (const dialog of dialogs) dialog.close(); dialogs.clear(); },
  };
}
