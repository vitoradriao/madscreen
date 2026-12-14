import {
  changeShare, errorText, estimateBitrate, getPublisherDiagnostics, getSettings, getState, listMonitors, listSources, outputOptions, probeConnection, setSharePrivacy, startShareCloudflare, stopShare, requestEnd, cancelEnd, retryEnd,
  type ConnectionProbe, type EncoderLimits, type OutputOption, type Phase, type PickedSource, type Settings, type ShareState, type TrayViewers,
} from "../api";
import { connectStreamEvents, type StreamEvent, type InviteDestination, type FriendView, type Snapshot } from "@shared/client";
import { avatar, createWatchPanel, type WatchPanel } from "@shared/ui";
import { icon } from "@shared/icons";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { banner, el, segmented, svg, type View } from "../dom";
import { client, WORKER_URL } from "../session";
import { pickSource } from "./picker";
import { toggleFullscreen } from "./fullscreen";
import { createJoinNotice, createJoinSound } from "../join-sound";
import { defaultFps,historyKey,parseHistory,confirmedPreferenceFor,rememberApp,validateWindow } from "../share-history";
import { endingDisplay, type EndingSnapshot } from "../share-ending";
import { liveShortcutBindings, registeredLiveShortcuts } from "./shortcuts";

const PHASE_LABEL: Record<Phase, string> = {
  idle: "Parado",
  starting: "Iniciando…",
  picking: "Escolha o que compartilhar",
  live: "Ao vivo",
  stopping: "Parando…",
};

type ShareTarget = InviteDestination | { sessionId: string; peerId: string; peerName: string };
const targetKey = (target: ShareTarget | null): string => target ? "sessionId" in target ? target.sessionId : target.channelId : "";
const targetLabel = (target: ShareTarget): string => "sessionId" in target ? `Com ${target.peerName}, Somente ${target.peerName} poderá assistir` : `${target.serverName} / ${target.channelName}`;

/** Presets do desenho; `0` (Nativa) só aparece quando não duplica um preset e a fonte cabe em 1440p. */
const HEIGHT_CHOICES = [720, 1080, 1440, 0];
const PRESET_HEIGHTS = [720, 1080, 1440] as const;
/** Megabits por segundo com vírgula decimal, como o restante do app em pt-BR. */
const mbps = (bps: number): string => (bps / 1_000_000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** 10u/10v: 16,0 Mb/s em 1080p60 Ultra, escalado sobre REFERENCE_BITRATE_BPS (14,0 Mb/s de resolution.rs) enquanto ultra_overrides não expõe bitrate próprio. */
const ULTRA_REFERENCE_BITRATE_BPS = 16_000_000;
/** Mesma referência de `REFERENCE_BITRATE_BPS` em `crates/madscreen-ipc/src/resolution.rs:275` e `ultra_bitrate_bps` em `apps/madscreen-encode-test/src/ipc.rs`. */
const REFERENCE_BITRATE_BPS = 14_000_000;

export function ultraBitrateBps(plannedBitrateBps: number): number {
  return Math.min(40_000_000, Math.max(2_000_000, Math.round((plannedBitrateBps * ULTRA_REFERENCE_BITRATE_BPS) / REFERENCE_BITRATE_BPS / 100_000) * 100_000));
}

function fallbackOptions(): OutputOption[] {
  return PRESET_HEIGHTS.map((choice) => ({
    choice, label: `${choice}p`, available: true,
    width: 0, height: 0, reduced: false, ultrawide: false, note: null,
  }));
}

function optionTitle(option: OutputOption): string {
  return option.label.replace(/\s+\d+\s*[x×]\s*\d+\s*$/i, "");
}

export interface ShareView extends View {
  update(state: ShareState): void;
  cancelPending(): void;
  updateDirectory(snapshot: Snapshot): void;
  startInChannel(target: InviteDestination): void;
  startWithFriend(friend: FriendView): void;
  /** Pausa/retoma o vídeo (`true`) ou silencia/reativa o som (`false`), com as mesmas travas dos botões da página. */
  togglePrivacy(video: boolean): void;
  endFromShortcut(): void;
}

/** Tempo desde o início da live, em m:ss ou h:mm:ss. */
const elapsed = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(total / 3600), m = Math.floor(total / 60) % 60, s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

export function createShareView(navigation: { onBack?(): void; onOpen?(): void; onWatch?(stream: FriendView): void; onViewers?(summary: TrayViewers | null): void } = {}): ShareView {
  let height = 1080;
  let fps = 60;
  let phase: Phase = "idle";
  let changing = false;
  let lastSession: number | undefined;
  let confirmedHeight = 1080;
  let confirmedFps = 60;
  let confirmedReference: typeof reference = null;
  let preparing = false;
  /** Painel Compartilhar tela aberto: os ajustes emprestados a ele continuam editáveis. */
  let picking = false;
  let marked: PickedSource | null = null;
  let disposed = false;
  let pendingSource: AbortController | null = null;
  let directStartVersion = 0;
  let heightEdited = false;
  let fpsEdited = false;
  let savedSettings: Settings | null = null;
  let gpuInfo: { nvenc_available?: boolean | null; nvenc_av1_available?: boolean | null; gpu_vendor_id?: number | null } | null = null;
  let ultraEnabled = false;
  let liveUltra = false;
  let ultraWarnDismissed = false;
  let reference: { name: string; width: number; height: number } | null = null;
  let selectedSource: PickedSource | null = null;
  let retryStart = false;
  let confirmedSound: string | null = null;
  let activeDestination: ShareTarget | null = null;
  let latestState: ShareState | null = null;
  let limits: EncoderLimits | null = null;
  let options = fallbackOptions();
  let optionsToken = 0;
  let pendingOptions = Promise.resolve();
  let plannedBitrateBps = 0;
  let plannedToken = 0;
  let probe: ConnectionProbe | null = null;
  let probePending = false;
  let probeToken = 0;
  let adjustment: string | null = null;
  let channel: ShareTarget | null = null;
  let directory: Snapshot | null = null;
  let channels: InviteDestination[] = [];
  let preferredChannel = "";
  const channelKey = `ms.share.channel.${client.session?.user.id ?? "anonymous"}`;
  const appHistoryKey=historyKey(client.session?.user.id??"anonymous");
  const readHistory=()=>{try{return parseHistory(localStorage.getItem(appHistoryKey));}catch{return [];}};
  let profileChangePending=false;
  function saveCurrentApp(state=latestState){
    if(!selectedSource||!state||profileChangePending)return;
    const preference=confirmedPreferenceFor(selectedSource,state);
    if(!preference)return;
    try{localStorage.setItem(appHistoryKey,JSON.stringify({version:1,apps:rememberApp(readHistory(),preference)}));}catch{/* Sem armazenamento. */}
  }
  async function revalidate(source:PickedSource,signal:AbortSignal){
    if(source.kind!=="window_handle"||!source.instanceId)return;
    const list=await listSources();
    if(signal.aborted)throw Error("Escolha cancelada.");
    if(!validateWindow(source,list.windows))throw Error("A janela foi fechada ou substituída. Escolha a fonte novamente.");
  }
  try { preferredChannel = localStorage.getItem(channelKey) ?? ""; } catch { /* Sem armazenamento. */ }
  const channelSelect = el("select", { class: "input" });
  channelSelect.setAttribute("aria-label", "Canal da transmissão");
  channelSelect.addEventListener("change", () => {
    channel = channels.find(item => item.channelId === channelSelect.value) ?? null;
    preferredChannel = targetKey(channel);
    try { localStorage.setItem(channelKey, preferredChannel); } catch { /* Sem armazenamento. */ }
    syncControls();
  });

  const resolution = el("div", { class: "res-grid", role: "radiogroup" });
  resolution.setAttribute("aria-label", "Resolução");
  const sourceSummary = el("p", { class: "muted small", hidden: true });
  const resolutionAlerts = el("div", { class: "alerts res-alerts" });
  const resolutionButtons = new Map<number, {
    button: HTMLButtonElement;
    title: HTMLElement;
    dimensions: HTMLElement;
    reduced: HTMLElement;
    note: HTMLElement;
  }>();

  function selectResolution(choice: number) {
    height = choice;
    heightEdited = true;
    adjustment = null;
    renderResolution();
    void updatePlannedBitrate();
  }

  for (const choice of HEIGHT_CHOICES) {
    const title = el("span", { class: "res-title" });
    const dimensions = el("span", { class: "res-dimensions" });
    const reduced = el("span", { class: "badge res-reduced", textContent: "reduzida" });
    const note = el("span", { class: "res-note" });
    const optionButton = el("button", { class: "res-option", type: "button" }, title,
      choice === 1440 ? el("span", { class: "pk-quality-warn", title: "1440p pede mais do PC e do upload." }, svg(icon("alert", "sm"))) : null,
      dimensions, reduced, note);
    if (choice === 1440) optionButton.title = "1440p pede mais do PC e do upload.";
    optionButton.setAttribute("role", "radio");
    optionButton.addEventListener("click", () => selectResolution(choice));
    optionButton.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      const enabled = [...resolutionButtons.entries()].filter(([, item]) => !item.button.disabled);
      if (!enabled.length) return;
      event.preventDefault();
      const index = enabled.findIndex(([value]) => value === choice);
      const nextIndex = event.key === "Home" ? 0 : event.key === "End" ? enabled.length - 1
        : (index + (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) + enabled.length) % enabled.length;
      const [nextChoice, next] = enabled[nextIndex];
      selectResolution(nextChoice);
      next.button.focus();
    });
    resolutionButtons.set(choice, { button: optionButton, title, dimensions, reduced, note });
    resolution.append(optionButton);
  }

  const rate = segmented(
    [
      { value: 30, label: "30" },
      { value: 60, label: "60" },
    ],
    fps,
    (value) => {
      fps = value;
      fpsEdited = true;
      void recalculateOptions();
    },
  );
  rate.root.setAttribute("aria-label", "Taxa de quadros");

  /** Nativa só entra quando o desenho não teria um preset com os mesmos pixels, ou quando nenhum preset cabe. */
  function visibleOption(option: OutputOption): boolean {
    if (option.choice !== 0) return option.choice !== 2160;
    const sourceHeight = reference?.height ?? 0;
    if (!(sourceHeight > 0 && sourceHeight <= 1440)) return false;
    if (!(PRESET_HEIGHTS as readonly number[]).includes(sourceHeight)) return true;
    return !options.some(item => item.choice !== 0 && item.choice !== 2160 && item.available && item.choice <= sourceHeight);
  }
  function renderResolution() {
    const visible = options.filter(visibleOption);
    const selected = visible.find((option) => option.choice === height);
    const tabChoice = selected?.available ? height : visible.find((option) => option.available)?.choice;
    for (const option of options) {
      const item = resolutionButtons.get(option.choice);
      if (!item) continue;
      const shown = visibleOption(option);
      item.title.textContent = optionTitle(option);
      item.dimensions.textContent = option.width > 0 && option.height > 0 ? `${option.width}x${option.height}` : "";
      item.dimensions.hidden = !item.dimensions.textContent;
      item.reduced.hidden = !option.reduced;
      item.note.textContent = !option.available ? option.note : "";
      item.note.hidden = !item.note.textContent;
      item.button.hidden = !shown;
      if (option.choice !== 1440) item.button.title = option.note ?? "";
      item.button.setAttribute("aria-checked", String(option.choice === height));
      item.button.disabled = !shown || !canEditQuality() || !option.available;
      item.button.tabIndex = shown && option.choice === tabChoice ? 0 : -1;
    }
    sourceSummary.hidden = !reference;
    sourceSummary.textContent = reference
      ? `Opções para: ${reference.name}, ${reference.width}x${reference.height}` : "";
    resolutionAlerts.replaceChildren();
    if (adjustment) resolutionAlerts.append(banner("info", adjustment));
    if (selected?.note) resolutionAlerts.append(banner("info", selected.note));
    syncChangeControls();
    syncSummary();
  }

  function recalculateOptions(): Promise<void> {
    if (disposed) return Promise.resolve();
    const mine = ++optionsToken;
    const source = reference;
    pendingOptions = (async () => {
      let next = fallbackOptions();
      if (source) {
        try {
          next = await outputOptions(source.width, source.height, fps, limits);
        } catch {
          // Sem planejamento disponível, o engine ainda valida a escolha ao iniciar.
        }
      }
      if (disposed || mine !== optionsToken) return;
      options = next.filter((option) => option.choice !== 2160);
      adjustment = null;
      const visible = options.filter(visibleOption);
      if (!visible.find((option) => option.choice === height)?.available) {
        const lower = visible.filter((option) => option.available && option.choice > 0 && option.choice < height)
          .sort((a, b) => b.choice - a.choice)[0];
        // Uma janela quase 1080p (ex.: 1056p sem a barra de tarefas) deve manter
        // seus pixels, em vez de cair para o proximo preset menor, como 720p.
        const replacement = visible.find((option) => option.available && option.choice === 0) ?? lower
          ?? visible.find((option) => option.available);
        if (replacement) {
          height = replacement.choice;
          if (source) adjustment = `Resolução ajustada para ${optionTitle(replacement)} porque a fonte tem apenas ${source.height}p (${source.width}x${source.height}).`;
        }
      }
      const focused = document.activeElement;
      renderResolution();
      void updatePlannedBitrate();
      if (focused instanceof HTMLButtonElement && resolution.contains(focused) && focused.disabled) {
        resolutionButtons.get(height)?.button.focus();
      }
    })();
    return pendingOptions;
  }

  /** Bitrate previsto para a qualidade escolhida; a medição real substitui o valor na live. */
  async function updatePlannedBitrate(): Promise<void> {
    const mine = ++plannedToken;
    const option = options.find((item) => item.choice === height && item.available && visibleOption(item));
    const outputHeight = option && option.height > 0 ? option.height : height > 0 ? height : reference?.height ?? 0;
    const outputWidth = option && option.width > 0 ? option.width
      : reference && outputHeight > 0 ? Math.round(reference.width * outputHeight / reference.height) : 0;
    if (!option || outputWidth <= 0 || outputHeight <= 0) {
      plannedBitrateBps = 0;
      syncConnection();
      return;
    }
    try {
      const bps = await estimateBitrate(outputWidth, outputHeight, fps);
      if (disposed || mine !== plannedToken) return;
      plannedBitrateBps = Number(bps) > 0 ? Number(bps) : 0;
    } catch {
      if (disposed || mine !== plannedToken) return;
      plannedBitrateBps = 0;
    }
    syncConnection();
  }

  async function runConnectionProbe(): Promise<void> {
    if (disposed || probePending) return;
    const mine = ++probeToken;
    probePending = true;
    syncConnection();
    try {
      const result = await probeConnection(WORKER_URL);
      if (disposed || mine !== probeToken) return;
      probe = result;
    } catch {
      if (disposed || mine !== probeToken) return;
      probe = null;
    } finally {
      if (!disposed && mine === probeToken) {
        probePending = false;
        syncConnection();
      }
    }
  }

  function clearSourceReference() {
    if (!reference) return;
    reference = null;
    // Invalida também um cálculo pendente da fonte anterior.
    void recalculateOptions();
  }

  const viewers = el("p", { class: "muted small" }, "A lista de quem assiste aparece quando a live conectar.");
  viewers.setAttribute("role", "status");
  const viewerCount = el("span", { class: "muted mono", textContent: "0" });
  const viewerList = el("ul", { class: "share-viewer-list" });
  const eventList = el("ol", { class: "share-event-list" });
  const addEvent = (text: string, at = Date.now(), kind?: string): void => {
    const item = el("li", {}, el("time", {}, new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })), " ", text);
    if (kind) item.dataset.event = kind;
    eventList.prepend(item);
    while (eventList.childElementCount > 6) eventList.lastElementChild?.remove();
  };
  const joinSound = createJoinSound();
  let joinNotice = createJoinNotice(client.session?.user.id ?? "", () => joinSound.play());
  let events: { close(): void } | null = null;
  let eventsOwner = "";
  let eventsSession: number | undefined;
  const watching = new Map<string, { uid: string; name: string; joinedAt: number }>();
  const joinedLabel = (at: number): string => {
    const min = Math.floor((Date.now() - at) / 60000);
    return min < 1 ? "agora" : `há ${min} min`;
  };

  function renderViewers(count: number | null) {
    if (count === null) {
      viewerCount.textContent = "0";
      viewerList.replaceChildren();
      viewers.hidden = false;
      viewers.textContent = "A lista de quem assiste aparece quando a live conectar.";
      navigation.onViewers?.(null);
      return;
    }
    const people = new Map<string, { name: string; connections: number; joinedAt: number }>();
    for (const { uid, name, joinedAt } of watching.values()) {
      const person = people.get(uid);
      if (person) { person.connections++; person.joinedAt = Math.min(person.joinedAt, joinedAt); }
      else people.set(uid, { name, connections: 1, joinedAt });
    }
    const entries = [...people.entries()].map(([uid, person]) => {
      const user = directory?.servers?.flatMap(server => server.members ?? []).find(member => member.id === uid)
        ?? { id: uid, username: uid, displayName: person.name, avatar: null };
      return { person, user };
    });
    const names = entries.map(({ person }) => person.connections > 1 ? `${person.name} (${person.connections} conexões)` : person.name);
    viewerCount.textContent = String(people.size);
    viewerList.replaceChildren(...entries.map(({ person, user }) => {
      const portrait = avatar(user, true); portrait.setAttribute("aria-hidden", "true");
      return el("li", {}, portrait, el("div", { class: "share-viewer-meta" },
        el("strong", {}, person.connections > 1 ? `${person.name} (${person.connections} conexões)` : person.name),
        el("small", { class: "muted" }, joinedLabel(person.joinedAt))));
    }));
    if (eventsSession !== undefined) {
      const activeChannel = activeDestination && !("sessionId" in activeDestination) ? activeDestination.channelName : undefined;
      const summary = {
        sessionId: eventsSession, connections: count, names, since: liveSince || null,
        viewers: entries.slice(0, 3).map(({ person, user }) => ({ name: person.name, avatarUrl: user.avatar ?? null })),
      };
      navigation.onViewers?.(activeChannel ? { ...summary, channel: activeChannel } : summary);
    }
    viewers.hidden = people.size > 0;
    viewers.textContent = count === 0
      ? "Ninguém assistindo ainda. Os membros do servidor veem sua live no canal."
      : `${people.size ? `${people.size} ${people.size === 1 ? "pessoa assistindo" : "pessoas assistindo"}, ` : ""}${count} ${count === 1 ? "conexão" : "conexões"}${names.length ? `: ${names.join(", ")}` : ""}`;
  }

  function trackViewers(live: boolean) {
    const owner = client.session?.user.username ?? "";
    if (!live || !owner) {
      if (events) {
        const previous = events;
        events = null;
        eventsOwner = "";
        eventsSession = undefined;
        previous.close();
        watching.clear();
        renderViewers(null);
      }
      return;
    }
    const sessionId = latestState?.session_id;
    if (events && eventsOwner === owner && eventsSession === sessionId) return;
    const previous = events;
    events = null;
    previous?.close();
    watching.clear();
    eventsOwner = owner;
    eventsSession = sessionId;
    joinNotice = createJoinNotice(client.session?.user.id ?? "", () => joinSound.play());
    renderViewers(null);
    events = connectStreamEvents(client, owner, (event: StreamEvent) => {
      if (disposed) return;
      joinNotice(event);
      const before = new Map([...watching.values()].map(person => [person.uid, person.name]));
      if (event.participants) {
        const prev = new Map(watching);
        watching.clear();
        const nowMs = Date.now();
        for (const person of event.participants) {
          const joinedAt = typeof (person as { joinedAt?: number }).joinedAt === "number" ? (person as { joinedAt?: number }).joinedAt! : prev.get(person.viewerId)?.joinedAt ?? nowMs;
          watching.set(person.viewerId, { uid: person.uid, name: person.name, joinedAt });
        }
      }
      if (event.type === "viewer_joined" && event.viewerId && event.uid && event.name) watching.set(event.viewerId, { uid: event.uid, name: event.name, joinedAt: Date.now() });
      if (event.type === "viewer_left" && event.viewerId) watching.delete(event.viewerId);
      if (event.viewers === 0) watching.clear();
      const after = new Map([...watching.values()].map(person => [person.uid, person]));
      for (const [uid, person] of after) if (!before.has(uid)) addEvent(`${person.name} começou a assistir`, person.joinedAt);
      for (const [uid, name] of before) if (!after.has(uid)) addEvent(`${name} parou de assistir`);
      if (typeof event.viewers === "number") {
        renderViewers(event.viewers);
      }
    });
  }

  const button = el("button", { class: "btn primary big", type: "button", textContent: "Compartilhar" });
  const chooseSource = el("button", { class: "btn sm", type: "button", textContent: "Escolher janela ou tela" });
  const sourceName = el("p", { class: "share-source", textContent: "Nenhuma fonte selecionada" });
  const soundSummary = el("p", { class: "small muted" });
  const qualitySummary = el("p", { class: "small" });
  const destination = el("p", { class: "small muted", hidden: true });
  // Qualidade, quadros, conexão e canal moram nesta página e vão emprestados para o painel Compartilhar tela.
  const qualityField = el("div", { class: "res-field share-setting" }, el("span", { class: "label" }, "Qualidade"), resolution, sourceSummary, resolutionAlerts);
  const rateField = el("div", { class: "stack tight share-setting" }, el("span", { class: "label" }, "Quadros", el("small", {}, "por segundo")), rate.root);
  const ultraSwitch = el("input", {
    class: "settings-switch share-ultra-switch",
    type: "checkbox",
    role: "switch",
    id: "share-ultra-toggle",
  });
  const ultraTitle = el("strong", { class: "share-ultra-title", textContent: "Ultraqualidade" });
  const ultraReq = el("span", { class: "share-ultra-req", textContent: "pede 10 a 30 Mb/s" });
  const ultraHint = el("p", {
    class: "share-ultra-hint",
    id: "share-ultra-hint",
    textContent: "Imagem mais nítida, até 0,5 s a mais de atraso",
  });
  const ultraField = el("div", { class: "share-setting share-ultra-row" },
    el("label", { class: "share-ultra-copy", htmlFor: "share-ultra-toggle" },
      el("span", { class: "share-ultra-head" }, ultraTitle, ultraReq),
      ultraHint,
    ),
    ultraSwitch,
  );
  function syncUltra(): void {
    const noNvenc = gpuInfo?.nvenc_available === false;
    const isLive = phase !== "idle" || changing;
    const disabled = noNvenc || isLive;
    ultraSwitch.disabled = disabled;
    ultraSwitch.checked = !noNvenc && ultraEnabled;
    ultraField.classList.toggle("is-disabled", disabled);
    if (isLive) {
      ultraHint.textContent = "Muda na próxima live";
      ultraSwitch.setAttribute("aria-describedby", "share-ultra-hint");
    } else if (noNvenc) {
      ultraHint.textContent = "Disponível só com placa NVIDIA por enquanto";
      ultraSwitch.setAttribute("aria-describedby", "share-ultra-hint");
    } else {
      ultraHint.textContent = "Imagem mais nítida, até 0,5 s a mais de atraso";
      ultraSwitch.removeAttribute("aria-describedby");
    }
  }
  ultraSwitch.addEventListener("change", () => {
    ultraEnabled = ultraSwitch.checked;
    ultraWarnDismissed = false;
    syncUltra();
    syncConnection();
  });
  const channelFace = el("span", { class: "share-channel-face", ariaHidden: "true" });
  const channelPick = el("span", { class: "share-channel-pick" }, channelFace, channelSelect);
  const syncChannelFace = () => {
    const text = channelSelect.selectedOptions[0]?.textContent ?? "";
    const hash = text.startsWith("# ");
    channelFace.replaceChildren(...(hash ? [el("span", { class: "share-channel-hash", textContent: "#" }), " "] : []), el("b", { textContent: hash ? text.slice(2) : text }));
  };
  channelSelect.addEventListener("change", syncChannelFace);
  const channelField = el("div", { class: "stack tight share-setting share-channel" }, el("span", { class: "label" }, "Canal"), channelPick);
  const connectionAvailable = el("span", { class: "share-value mono", textContent: "—" });
  const connectionUse = el("span", { class: "share-value mono", textContent: "—" });
  const connectionRtt = el("span", { class: "share-value mono", textContent: "—" });
  const connectionStatus = el("p", { class: "share-test-status" });
  const retest = el("button", { class: "btn ghost sm", type: "button" },
    svg(icon("refresh", "sm")), "Testar de novo");
  retest.addEventListener("click", () => { void runConnectionProbe(); });
  const metric = (value: HTMLElement, label: string): HTMLElement => el("div", { class: "share-metric" }, value, el("span", { textContent: label }));
  const ultraWarnText = el("span", {});
  const ultraKeep = el("button", { class: "btn sm share-ultra-keep", type: "button", textContent: "Seguir em Ultra" });
  const ultraFallback = el("button", { class: "btn primary sm share-ultra-fallback", type: "button", textContent: "Usar o padrão" });
  const ultraWarn = el("div", { class: "share-ultra-warn", role: "status", hidden: true },
    el("p", { class: "share-ultra-warn-msg" }, svg(icon("alert", "sm")), ultraWarnText),
    el("div", { class: "share-ultra-warn-actions" }, ultraKeep, ultraFallback),
  );
  ultraKeep.addEventListener("click", () => {
    ultraWarnDismissed = true;
    syncConnection();
  });
  ultraFallback.addEventListener("click", () => {
    ultraEnabled = false;
    ultraWarnDismissed = false;
    syncUltra();
    syncConnection();
  });
  const connectionTest = el("section", { class: "share-test" },
    el("div", { class: "share-test-head" }, connectionStatus, retest),
    el("div", { class: "share-metrics" },
      metric(connectionAvailable, "Envio disponível"),
      metric(connectionUse, "Esta live usa"),
      metric(connectionRtt, "Atraso ao servidor")),
    ultraWarn);
  connectionTest.setAttribute("aria-label", "Teste de conexão");
  const qualityDetails = el("details", { class: "share-quality" },
    el("summary", { textContent: "Alterar qualidade" }),
    el("div", { class: "stack mt" }, qualityField, rateField, ultraField,
      el("p", { class: "small muted" }, "Resoluções menores reduzem os detalhes e os dados enviados."),
    ),
  );
  const hint = el("p", { class: "muted small" }, "Nada é transmitido antes de Ir ao vivo.");
  const alerts = el("div", { class: "alerts" });
  const applyQuality = el("button", { class: "btn primary", type: "button", textContent: "Aplicar qualidade" });
  const changeSource = el("button", { class: "btn", type: "button" }, svg(icon("refresh", "sm")), "Trocar fonte");
  const changeControls = el("div", { class: "share-apply", hidden: true }, applyQuality);
  const actions = el("div", { class: "share-actions stack tight" });
  const pauseVideo = el("button", { class: "btn", type: "button" });
  const muteAudio = el("button", { class: "btn", type: "button" });
  const previewButton = el("button", { class: "btn", type: "button", textContent: "Mostrar prévia (sem som)", hidden: true });
  const privacyStatus = el("p", { class: "small", role: "status" });
  const liveControls = el("div", { class: "share-live-controls" }, muteAudio, pauseVideo, changeSource);
  let privacyRequestPending = false;
  async function requestPrivacy(video: boolean) {
    if (privacyRequestPending || !latestState?.privacy_supported || latestState.privacy_pending) return;
    privacyRequestPending = true;
    pauseVideo.disabled = muteAudio.disabled = true;
    try {
      await setSharePrivacy(video ? latestState.privacy_video !== "paused" : null,
        video ? null : !latestState.audio_muted);
    } catch (error) {
      alerts.replaceChildren(banner("error", errorText(error)));
    } finally {
      privacyRequestPending = false;
      syncPrivacy();
    }
  }
  pauseVideo.addEventListener("click", () => { void requestPrivacy(true); });
  muteAudio.addEventListener("click", () => { void requestPrivacy(false); });
  function syncPrivacy() {
    const state = latestState;
    const pending = privacyRequestPending || state?.privacy_pending === true;
    const enabled = state?.privacy_supported === true && !pending && !changing && !preparing;
    pauseVideo.disabled = !enabled;
    muteAudio.disabled = !enabled || !state?.audio_active;
    const paused = state?.privacy_video === "paused";
    pauseVideo.replaceChildren(svg(icon(paused ? "play" : "eyeOff", "sm")), paused ? "Voltar a imagem"
      : state?.privacy_video === "pausing" ? "Pausando…" : state?.privacy_video === "resuming" ? "Retomando…" : "Pausar imagem");
    muteAudio.replaceChildren(svg(icon(state?.audio_muted || !state?.audio_active ? "volumeOff" : "volume", "sm")), "Som do jogo",
      el("span", { class: "share-control-state", textContent: !state?.audio_active ? "sem som" : state.audio_muted ? "mudo" : "ligado" }));
    muteAudio.setAttribute("aria-label", !state?.audio_active ? "Som: sem som compartilhado" : state.audio_muted ? "Reativar o som compartilhado" : "Silenciar o som compartilhado");
    stageBox.classList.toggle("paused", paused);
    privacyStatus.textContent = !state?.privacy_supported ? "Atualize o engine para usar pausa segura."
      : pending ? "Aguardando confirmação do engine. Para encerrar imediatamente, use Parar."
        : state?.privacy_video === "paused" ? `Transmissão pausada. ${state.audio_active && !state.audio_muted ? "O áudio compartilhado continua ativo." : "Sem áudio compartilhado."}`
          : state?.audio_muted ? "Vídeo ativo; áudio compartilhado silenciado." : "";
    privacyStatus.hidden = privacyStatus.textContent === "";
  }
  function canEditQuality() { return ((phase === "idle" && (!!selectedSource || !!marked)) || phase === "live") && !changing && (!preparing || picking)
    && !latestState?.privacy_pending && (!latestState?.privacy_video || latestState.privacy_video === "active") && !latestState?.audio_muted; }
  function soundChoice(source: PickedSource): string {
    const audio = source.audio;
    if (source.kind === "picker") return "Som a confirmar após a escolha no Windows";
    if (!audio) return "Sem som";
    if (audio.system) return "Som do PC todo, exceto o madscreen";
    if (audio.follow_window) return "Som do aplicativo da janela";
    return `Som de ${audio.apps.length} ${audio.apps.length === 1 ? "aplicativo escolhido" : "aplicativos escolhidos"}`;
  }
  function effectivePlannedBitrateBps(): number {
    if (plannedBitrateBps <= 0) return 0;
    if (!(ultraEnabled && gpuInfo?.nvenc_available !== false)) return plannedBitrateBps;
    return ultraBitrateBps(plannedBitrateBps);
  }
  function syncConnection(): void {
    if (disposed) return;
    const live = phase === "live" && !!latestState;
    const available = live ? latestState?.available_bitrate_bps ?? 0 : probe?.upload_bps ?? 0;
    const use = live ? latestState?.bitrate_bps ?? 0 : effectivePlannedBitrateBps();
    const rtt = live ? latestState?.rtt_ms ?? null : probe?.rtt_ms ?? null;
    const withUnit = (node: HTMLElement, value: string, unit: string) => node.replaceChildren(value, el("small", { class: "share-unit", textContent: ` ${unit}` }));
    if (available > 0) withUnit(connectionAvailable, mbps(available), "Mb/s"); else connectionAvailable.textContent = "—";
    if (use > 0) withUnit(connectionUse, mbps(use), "Mb/s"); else connectionUse.textContent = "—";
    if (rtt != null) withUnit(connectionRtt, rtt.toFixed(0), "ms"); else connectionRtt.textContent = "—";
    const ultraActive = ultraEnabled && gpuInfo?.nvenc_available !== false;
    const belowUltraMinimum = ultraActive && available > 0 && available < 10_000_000;
    const lowUpload = !live && !probePending && belowUltraMinimum && !ultraWarnDismissed;
    connectionTest.classList.toggle("is-ultra-warn", lowUpload);
    ultraWarn.hidden = !lowUpload;
    if (lowUpload && probe) {
      ultraWarnText.textContent = `Seu envio está em ${mbps(probe.upload_bps)} Mb/s. A Ultraqualidade pede pelo menos 10, e a imagem pode travar.`;
    }
    if (live) connectionStatus.textContent = "Medição da live atual";
    else if (probePending) connectionStatus.textContent = "Testando a conexão…";
    else if (!probe) connectionStatus.textContent = "Sem medição antes da live";
    else if (use <= 0) connectionStatus.textContent = "Envio medido";
    else if (belowUltraMinimum) connectionStatus.textContent = "O envio medido está abaixo do recomendado para Ultra";
    else if (available >= use && available * 0.75 < use) connectionStatus.textContent = "Pouca margem de envio. Considere reduzir a resolução.";
    else connectionStatus.textContent = available >= use
      ? "O envio medido comporta a taxa escolhida" : "O envio medido está abaixo da taxa escolhida";
    retest.disabled = probePending || phase !== "idle";
  }
  function syncSummary() {
    const active = phase !== "idle" || changing;
    const live = phase === "live" && !changing;
    const state = latestState;
    actions.classList.toggle("active", active);
    const current = options.find(option => option.choice === height);
    sourceName.textContent = active ? state?.source ?? confirmedReference?.name ?? "Preparando fonte…"
      : selectedSource?.name ?? (selectedSource?.kind === "picker" ? "Seletor do Windows" : "Nenhuma fonte selecionada");
    const size = active ? confirmedReference : reference;
    if (size) sourceName.textContent += `, ${size.width}×${size.height}`;
    root.classList.toggle("is-live", active);
    title.textContent = active ? "Sua live" : "Minha transmissão";
    const activeSource = state?.source ?? confirmedReference?.name;
    const destText = activeDestination ? ("sessionId" in activeDestination ? activeDestination.peerName : `# ${activeDestination.channelName}`) : "";
    subtitle.textContent = active ? [destText ? `em ${destText}` : "", activeSource].filter(Boolean).join(", ") : "Escolha o que seus amigos vão ver e ouvir.";
    qualitySummary.textContent = !active && !selectedSource
      ? "Escolha uma janela ou tela para conferir a qualidade."
      : active && state && state.width > 0
      ? `Em transmissão: ${state.height}p${confirmedFps}${height !== confirmedHeight || fps !== confirmedFps ? `, escolha pendente: ${current ? optionTitle(current) : height}${fps}` : ""}`
      : `Qualidade: ${current ? optionTitle(current) : height}${fps}`;
    soundSummary.textContent = active && state?.phase === "live"
      ? state.audio_active == null || state.audio_active === 0 ? "Sem áudio ativo. Confira a fonte e as opções de som ao trocar janela ou tela."
        : confirmedSound ?? `Som de ${state.audio_active} ${state.audio_active === 1 ? "fonte" : "fontes"}`
      : selectedSource ? soundChoice(selectedSource) : "Escolha a fonte e o som no seletor. Sem microfone.";
    destination.hidden = !activeDestination;
    destination.textContent = activeDestination ? `Transmitindo: ${targetLabel(activeDestination)}` : channel ? targetLabel(channel) : "Escolha com quem compartilhar";
    chooseSource.hidden = active;
    chooseSource.classList.toggle("primary", !selectedSource);
    chooseSource.textContent = selectedSource ? "Trocar fonte ou som" : "Escolher janela ou tela";
    chooseSource.disabled = preparing || !channel;
    button.replaceChildren(...(live ? [svg(icon("stop", "sm")), "Encerrar live"] : [active ? phase === "starting" && !changing ? "Cancelar" : "Parar"
      : selectedSource ? retryStart ? "Tentar novamente" : "Compartilhar" : "Compartilhar tela"]));
    // Na live o botão fica na fileira sobre a prévia (tela 11); fora dela, nas ações da preparação.
    const place = active ? liveControls : actions;
    if (button.parentElement !== place) place.append(button);
    syncConnection();
  }
  const downscale720 = el("button", { class: "btn sm", type: "button", textContent: "Baixar para 720p" });
  const connectionWarning = el("div", { class: "share-connection-warn", hidden: true },
    el("span", { role: "status", textContent: "Sua conexão piorou" }),
    downscale720);
  downscale720.addEventListener("click", () => {
    if (!canEditQuality() || !options.some(option => option.choice === 720 && option.available)) return;
    selectResolution(720);
    void applyChange(false);
  });
  function syncWeakConnection() {
    const state = latestState;
    const available = state?.available_bitrate_bps ?? 0;
    const weak = Boolean(state && phase === "live" && state.publishing && state.publishing_connected === true
      && state.height > 720 && available > 0 && state.bitrate_target_bps > available);
    const can720 = options.some(option => option.choice === 720 && option.available);
    connectionWarning.hidden = !weak;
    downscale720.disabled = !canEditQuality() || !can720;
  }
  function syncChangeControls() {
    const qualityChanged = height !== confirmedHeight || fps !== confirmedFps;
    const hideApply = !changing && (phase !== "live" || !qualityChanged);
    if (hideApply && changeControls.contains(document.activeElement)) qualityDetails.querySelector("summary")?.focus();
    changeControls.hidden = hideApply;
    applyQuality.disabled = !canEditQuality() || !qualityChanged;
    changeSource.disabled = !canEditQuality();
    applyQuality.textContent = changing ? "Aplicando…" : "Aplicar qualidade";
    syncWeakConnection();
  }
  function restoreConfirmedSelection() {
    height = confirmedHeight;
    fps = confirmedFps;
    reference = confirmedReference;
    rate.set(fps);
    return recalculateOptions();
  }
  async function applyChange(pickNewSource: boolean) {
    if (disposed || phase !== "live" || changing || preparing) return;
    const operation = new AbortController();
    pendingSource = operation;
    preparing = true;
    alerts.replaceChildren();
    syncControls();
    try {
      const source = pickNewSource ? await openPanel(operation.signal, { liveChange: true }) : undefined;
      if (disposed || operation.signal.aborted) return;
      // Cancelar o painel descarta a qualidade ajustada nele.
      if (pickNewSource && !source) { await restoreConfirmedSelection(); return; }
      if (source?.width && source.height) {
        reference = { name: source.name ?? "Fonte selecionada", width: source.width, height: source.height };
        await recalculateOptions();
      }
      await pendingOptions;
      if (disposed || operation.signal.aborted || phase !== "live") return;
      if(source)await revalidate(source,operation.signal);
      if(disposed||operation.signal.aborted||phase!=="live")return;
      profileChangePending=true;
      await changeShare(height, fps, source ?? undefined, fpsEdited);
      if (source && !disposed && !operation.signal.aborted) confirmedSound = soundChoice(source);
      if(!disposed&&!operation.signal.aborted&&(source?.instanceId||selectedSource?.instanceId)){
        // A alteração pode emitir eventos antes de resolver. Ler o supervisor evita
        // persistir qualidade de uma sessão antiga ou de uma troca cancelada.
        const current=await getState();
        const candidate=source??selectedSource;
        if(!disposed&&!operation.signal.aborted&&candidate&&confirmedPreferenceFor(candidate,current)){
          selectedSource=candidate;
          profileChangePending=false;
          saveCurrentApp(current);
        }
      }
    } catch (error) {
      if (disposed || operation.signal.aborted) return;
      await restoreConfirmedSelection();
      if (!disposed) alerts.replaceChildren(banner("error", errorText(error)));
    } finally {
      profileChangePending=false;
      if (pendingSource === operation) pendingSource = null;
      preparing = false;
      if (!disposed) syncControls();
    }
  }
  applyQuality.addEventListener("click", () => { void applyChange(false); });
  changeSource.addEventListener("click", () => { void applyChange(true); });
    previewButton.setAttribute("aria-expanded", "false");
  const stillPreview = el("img", { class: "share-live-still", alt: "Prévia da sua live", hidden: true });
  const previewHolder = el("div", { class: "share-preview", hidden: true });
  const previewStage = el("div", { class: "share-stage", hidden: true }, previewHolder);
  const previewNote = el("p", { class: "share-preview-note muted small", hidden: true },
    "A prévia sem som fica desligada para poupar o jogo. Abra quando quiser conferir a imagem.");
  let preview: WatchPanel | null = null;
  let previewOwner = "";
  let previewEnabled = false;
  let publishingConnected = false;

  function closePreview() {
    previewEnabled = false;
    previewOwner = "";
    preview?.stop();
    previewHolder.hidden = true;
    previewStage.hidden = true;
    previewNote.hidden = !publishingConnected || (!!latestState?.privacy_video && latestState.privacy_video !== "active");
    previewButton.textContent = "Mostrar prévia (sem som)";
    previewButton.setAttribute("aria-expanded", "false");
  }

  function syncPreview() {
    const user = client.session?.user;
    const paused = !!latestState?.privacy_video && latestState.privacy_video !== "active";
    const still = latestState?.preview_jpeg_base64;
    const showStill = Boolean(still) && publishingConnected && !paused && !previewEnabled;
    if (showStill && still) {
      const src = (still.startsWith("data:") || still.startsWith("/")) ? still : `data:image/jpeg;base64,${still}`;
      if (stillPreview.getAttribute("src") !== src) stillPreview.src = src;
    }
    stillPreview.hidden = !showStill;
    previewButton.hidden = !publishingConnected || showStill;
    if (paused) {
      closePreview();
      previewButton.hidden = true;
      return;
    }
    if (!publishingConnected || !user) {
      closePreview();
      return;
    }
    if (!previewEnabled || previewOwner === user.username) {
      previewNote.hidden = showStill || !previewHolder.hidden;
      return;
    }
    preview ??= createWatchPanel(client, { preview: true, toggleFullscreen, onLeave: closePreview });
    previewHolder.replaceChildren(preview.root);
    previewHolder.hidden = false;
    previewStage.hidden = false;
    previewNote.hidden = true;
    previewButton.textContent = "Ocultar prévia";
    previewButton.setAttribute("aria-expanded", "true");
    previewOwner = user.username;
    preview.watch(user);
  }

  previewButton.addEventListener("click", () => {
    if (previewEnabled) closePreview();
    else {
      previewEnabled = true;
      syncPreview();
    }
  });

  const badge = el("span", { class: "badge", textContent: PHASE_LABEL.idle });
  const fpsValue = el("span", { class: "share-value mono", textContent: "—" });
  const bitrateValue = el("span", { class: "share-value mono", textContent: "—" });
  const fpsSub = el("small", { class: "mono", textContent: "fps" });
  const bitrateSub = el("small", { class: "mono", textContent: "Mb/s" });
  let liveSince = 0;
  let disconnectedAt = 0;
  let liveClock: ReturnType<typeof setInterval> | undefined;
  const details = el("p", { class: "muted small" });
  const copyPublisher = el("button", { class: "btn ghost sm", type: "button", textContent: "Copiar diagnóstico da transmissão" });
  copyPublisher.addEventListener("click", async () => {
    copyPublisher.disabled = true;
    try {
      const report = await getPublisherDiagnostics();
      if (disposed) return;
      if (!report.samples.length) { alerts.replaceChildren(banner("info", "Ainda não há amostras. Inicie uma transmissão e aguarde alguns segundos.")); return; }
      await navigator.clipboard.writeText(JSON.stringify({ ...report, capturedAt: new Date().toISOString() }, null, 2));
      if (!disposed) alerts.replaceChildren(banner("ok", "Diagnóstico copiado. O relatório contém apenas contadores e tempos, sem imagem ou som."));
    } catch {
      if (!disposed) alerts.replaceChildren(banner("error", "Não foi possível copiar o diagnóstico da transmissão."));
    } finally { if (!disposed) copyPublisher.disabled = false; }
  });
  const encoderStatus = el("p", { class: "muted small", textContent: "Codificador: seleção automática" });
  encoderStatus.setAttribute("aria-live", "polite");

  function shortcutExtras(): HTMLElement {
    const labels = ["pausar", "som", "encerrar"];
    const bindings = liveShortcutBindings();
    const parts = bindings.map(binding => binding.split("+"));
    const common = parts[0]?.slice(0, -1) ?? [];
    const shared = common.length > 0 && parts.every(part => part.length === common.length + 1
      && common.every((modifier, index) => part[index] === modifier));
    // Com o mesmo prefixo nos três, o desenho mostra o prefixo uma vez e a tecla de cada ação.
    const row = shared
      ? el("div", { class: "row" },
        ...common.map(part => el("kbd", { class: "kbd" }, part)),
        el("span", { class: "pk-plus" }, "+"),
        ...parts.flatMap((part, index) => [
          el("kbd", { class: "kbd" }, part.at(-1) ?? ""),
          el("span", { class: "pk-shortcut-label", textContent: labels[index] ?? "" }),
        ]))
      : null;
    const rows = row ? [row] : bindings.map((binding, index) => {
      const combo = binding.split("+");
      const key = combo.pop() ?? binding;
      return el("div", { class: "row" },
        ...combo.map(part => el("kbd", { class: "kbd" }, part)),
        combo.length ? el("span", { class: "pk-plus" }, "+") : null,
        el("kbd", { class: "kbd" }, key),
        el("span", { class: "pk-shortcut-label", textContent: labels[index] ?? "" }));
    });
    return el("section", { class: "pk-extras" },
      el("h3", { class: "pk-extras-title", textContent: "Atalhos dentro do jogo" }),
      el("div", { class: "pk-shortcuts" }, ...rows));
  }

  function recipientExtras(): HTMLElement {
    const people = directory?.servers?.flatMap(server => server.members ?? []) ?? [];
    const unique = [...new Map(people.filter(person => person.online).map(person => [person.id, person])).values()].slice(0, 3);
    const audience = channel ? "sessionId" in channel ? channel.peerName : `# ${channel.channelName}` : "canal";
    return el("div", { class: "pk-recipients" },
      unique.length ? el("div", { class: "pk-people", ariaHidden: "true" }, ...unique.map(person => avatar(person))) : null,
      el("p", {}, `Quem está no ${audience} recebe um aviso. Quem estiver jogando vê depois.`));
  }

  /** Abre o painel Compartilhar tela com qualidade, quadros, conexão e (fora da live) canal emprestados desta página. */
  async function openPanel(signal: AbortSignal, extra: Parameters<typeof pickSource>[1] = {}): Promise<PickedSource | null> {
    picking = true;
    if (phase === "idle" && !probe && !probePending) void runConnectionProbe();
    syncControls();
    try {
      return await pickSource(signal, { ...extra,
        audience: channel ? "sessionId" in channel ? channel.peerName : `# ${channel.channelName}` : undefined,
        settings: extra.liveChange ? [qualityField, rateField, ultraField, connectionTest] : [qualityField, rateField, ultraField, connectionTest, channelField],
        extras: extra.liveChange ? [] : [shortcutExtras(), recipientExtras()],
        onMark: source => {
          marked = source;
          reference = source.width && source.height ? { name: source.name ?? "Fonte selecionada", width: source.width, height: source.height } : null;
          void recalculateOptions();
          syncControls();
        } });
    } finally {
      picking = false;
      marked = null;
      if (!disposed) syncControls();
    }
  }

  async function startSelectedShare(source: PickedSource, target: ShareTarget, consentToken: string | undefined, signal: AbortSignal) {
    const av1 = gpuInfo?.nvenc_av1_available === true && (await getSettings()).av1_enabled === true;
    if (disposed || signal.aborted) return;
    await revalidate(source, signal);
    if (disposed || signal.aborted || targetKey(channel) !== targetKey(target) || !client.session || client.session.token !== consentToken) return;
    confirmedSound = soundChoice(source);
    activeDestination = target;
    liveUltra = ultraEnabled && gpuInfo?.nvenc_available !== false;
    // Treat a recent HTTP probe only as a startup hint. The media path can recover above it.
    const measured = !probePending && probe && Date.now() >= probe.at && Date.now() - probe.at < 60_000
      && Number.isFinite(probe.upload_bps) && probe.upload_bps > 0
      ? Math.min(0xffff_ffff, Math.floor(probe.upload_bps)) : undefined;
    await startShareCloudflare(height, fps, source, WORKER_URL, client.token, source.audio,
      "sessionId" in target ? undefined : target.channelId, fpsEdited,
      "sessionId" in target ? target.sessionId : undefined, liveUltra, av1, measured);
  }

  async function prepareSource() {
    if (disposed || preparing || phase !== "idle" || changing) return;
    const operation = new AbortController();
    pendingSource = operation;
    preparing = true;
    alerts.replaceChildren();
    syncControls();
    try {
      const consentToken=client.session?.token;
      if (!channel) throw new Error("Escolha um amigo online ou um canal antes de transmitir.");
      await initialization;
      if (disposed || operation.signal.aborted) return;
      const source = await openPanel(operation.signal, { recent:readHistory(),
        onRecent:preference=>{height=preference.height;fps=preference.fps;rate.set(fps);},
        removeRecent:appId=>{try{localStorage.setItem(appHistoryKey,JSON.stringify({version:1,apps:readHistory().filter(p=>p.appId!==appId)}));}catch{/* Sem armazenamento. */}},
        clearRecent:()=>{try{localStorage.removeItem(appHistoryKey);}catch{/* Sem armazenamento. */}} });
      if (disposed || operation.signal.aborted) return;
      if (!source) {
        // Cancelar volta as opções de qualidade para a fonte já escolhida, se houver.
        reference = selectedSource?.width && selectedSource.height ? { name: selectedSource.name ?? "Fonte selecionada", width: selectedSource.width, height: selectedSource.height } : null;
        await recalculateOptions();
        return;
      }
      selectedSource = source;
      retryStart = false;
      reference = source.width && source.height
        ? { name: source.name ?? "Fonte selecionada", width: source.width, height: source.height } : null;
      await recalculateOptions();
      if (disposed || operation.signal.aborted) return;
      navigation.onOpen?.();
      // Uma resolução ajustada agora, depois do painel, espera nova confirmação nesta página.
      if (adjustment) return;
      const target = channel;
      if (!target) throw new Error("Escolha um amigo online ou um canal antes de transmitir.");
      if (!client.session) throw new Error("Entre na sua conta para transmitir.");
      await startSelectedShare(source, target, consentToken, operation.signal);
    } catch (error) {
      if (!disposed && !operation.signal.aborted) {
        retryStart = !!selectedSource;
        alerts.replaceChildren(banner("error", errorText(error)));
      }
    } finally {
      if (pendingSource === operation) { pendingSource = null; preparing = false; }
      if (!disposed) syncControls();
    }
  }

  let endClock: ReturnType<typeof setInterval> | undefined;
  const endCountdown = el("span", { class: "small muted mono" });
  const endLabel = el("span", { class: "share-ending-label", role: "status", ariaLive: "polite" });
  const undoEnd = el("button", { class: "btn sm share-ending-action", type: "button", textContent: "Desfazer" });
  undoEnd.dataset.focusNotice = "undo-end";
  const endNotice = el("div", { class: "share-toast", hidden: true, tabIndex: -1 }, endLabel, endCountdown, undoEnd);
  let ending: EndingSnapshot | null = null;
  function renderEnding(snapshot: EndingSnapshot | null) {
    const previous = ending; ending = snapshot;
    const changed = previous?.state !== snapshot?.state || previous?.deadlineMs !== snapshot?.deadlineMs;
    clearInterval(endClock);
    const display = endingDisplay(snapshot);
    endNotice.hidden = snapshot === null;
    if (endLabel.textContent !== display.text) endLabel.textContent = display.text;
    const hadFocus = document.activeElement === undoEnd;
    undoEnd.hidden = !display.actionable;
    undoEnd.textContent = display.action;
    undoEnd.classList.toggle("retry", snapshot?.state === "failed");
    const tick = () => { endCountdown.textContent = endingDisplay(ending).seconds; };
    tick();
    if (snapshot?.deadlineMs != null) endClock = setInterval(tick, 200);
    const activeEl = document.activeElement;
    const focusInShare = !activeEl || activeEl === document.body || activeEl === document.documentElement || root.contains(activeEl);
    if (changed && display.actionable) undoEnd.focus();
    else if (changed && snapshot?.state === "ended" && focusInShare) endNotice.focus();
    else if (hadFocus && !display.actionable) { if (phase === "live" && !changing) button.focus(); else endNotice.focus(); }
  }
  function scheduleEnd() { void requestEnd().catch(error => alerts.replaceChildren(banner("error", errorText(error)))); }
  function cancelEnding() { void cancelEnd().catch(error => alerts.replaceChildren(banner("error", errorText(error)))); }
  undoEnd.addEventListener("click", () => { if (ending?.state === "failed") void retryEnd().catch(error => alerts.replaceChildren(banner("error", errorText(error)))); else cancelEnding(); });
  const onEndKey = (event: KeyboardEvent) => {
    if (event.key === "Escape" && ending?.deadlineMs != null) { event.preventDefault(); cancelEnding(); }
  };
  document.addEventListener("keydown", onEndKey);
  chooseSource.addEventListener("click", () => { void prepareSource(); });
  button.addEventListener("click", async () => {
    if (disposed || ending?.state === "ending") return;
    if (phase === "idle" && !changing && !selectedSource) { await prepareSource(); return; }
    if (phase === "idle" && !changing && preparing) return;
    if (phase === "live" && !changing) { scheduleEnd(); return; }
    alerts.replaceChildren();
    retryStart = false;
    const operation = new AbortController();
    try {
      if (phase !== "idle" || changing) {
        pendingSource?.abort();
        await requestEnd();
      } else {
        const source = selectedSource, target = channel;
        const consentToken=client.session?.token;
        if (!source || !target || !client.session) throw new Error("Escolha uma fonte e um canal para transmitir.");
        pendingSource = operation;
        preparing = true;
        syncControls();
        await pendingOptions;
        if (disposed || operation.signal.aborted) return;
        await startSelectedShare(source, target, consentToken, operation.signal);
      }
    } catch (error) {
      if (!disposed && !operation.signal.aborted) {
        retryStart = phase === "idle" && !!selectedSource;
        alerts.replaceChildren(banner("error", errorText(error)));
      }
    } finally {
      if (pendingSource === operation) { pendingSource = null; preparing = false; }
      if (!disposed) syncControls();
    }
  });

  const step = (number: string, title: string, ...children: HTMLElement[]) => el("div", { class: `step share-step share-step-${number}` },
    el("span", { class: "num", ariaHidden: "true" }, number), el("div", { class: "body" }, el("h2", {}, title), ...children));
  const channelStep = step("1", "Canal", channelField, destination);
  const sourceStep = step("2", "Imagem e som",
    el("div", { class: "share-source-row" }, el("div", { class: "stack tight grow" }, sourceName, soundSummary), chooseSource));
  const qualityStep = step("3", "Qualidade", qualitySummary);
  const title = el("h1", { textContent: "Minha transmissão" });
  const subtitle = el("p", { class: "muted" });
  const back = el("button", { class: "btn share-back", type: "button", hidden: !navigation.onBack }, svg(icon("arrowLeft", "sm")), "Voltar ao canal");
  back.addEventListener("click", () => navigation.onBack?.());
  const liveTime = el("span", { class: "share-live-time mono", hidden: true });
  const ultraPill = el("span", { class: "ultra-pill", hidden: true }, svg(icon("sparkles", "sm")), "Ultra");
  // Sua tela (tela 11): o que o pessoal vê, com selo, tempo e os controles da live por cima.
  const stageBox = el("div", { class: "share-live-stage" },
    stillPreview, previewStage,
    el("div", { class: "share-stage-empty" }, previewNote, previewButton),
    el("p", { class: "share-paused", textContent: "Imagem pausada" }),
    el("div", { class: "share-live-top" }, el("div", { class: "row" }, badge, liveTime, ultraPill), el("span", { class: "share-live-chip mono", textContent: "O que o pessoal vê" })),
    el("div", { class: "share-stage-foot" }, connectionWarning, liveControls));
  const healthState = el("span", { class: "share-health-state" });
  const healthFormat = el("div", { class: "share-health-format", hidden: true });
  let lastHealthFormatKey = "";
  const shortEncoder = (name: string | null): string | null => {
    if (!name) return null;
    if (name.includes("NVENC")) return "NVENC";
    if (name.includes("AMF")) return "AMF";
    if (name.includes("QuickSync")) return "QuickSync";
    if (name.includes("x264") || name.startsWith("CPU")) return "CPU";
    return name;
  };
  const rttValue = el("span", { class: "share-value mono", textContent: "—" });
  const lossValue = el("span", { class: "share-value mono", textContent: "—" });
  const withHealthUnit = (node: HTMLElement, value: string, unit: string): void =>
    node.replaceChildren(value, el("small", { class: "share-unit" }, ` ${unit}`));
  const fpsLabel = el("span", { textContent: "Quadros" });
  const healthOpen = el("button", { class: "share-health-open", type: "button", ariaLabel: "Detalhes da live" }, "Saúde da live");
  const liveSide = el("aside", { class: "share-live-side" },
    el("section", { class: "share-viewers" }, el("h2", {}, "Assistindo você", viewerCount), viewerList, viewers),
    el("section", { class: "share-health" }, el("h2", {}, healthOpen, healthState), healthFormat,
      el("div", { class: "share-metrics" },
        el("div", { class: "share-metric" }, fpsLabel, fpsValue, fpsSub),
        el("div", { class: "share-metric" }, el("span", { textContent: "Envio" }), bitrateValue, bitrateSub),
        el("div", { class: "share-metric" }, el("span", { textContent: "Atraso até o pessoal" }), rttValue),
        el("div", { class: "share-metric" }, el("span", { textContent: "Perdidos" }), lossValue))));
  const minimize = el("button", { class: "btn primary", type: "button", hidden: !isTauri() }, svg(icon("collapse", "sm")), "Minimizar madscreen");
  minimize.addEventListener("click", () => { void getCurrentWindow().minimize().catch(error => alerts.replaceChildren(banner("error", errorText(error)))); });
  const shortcutHint = el("p", { class: "small muted" });
  const renderShortcutHint = (): void => {
    const keys = registeredLiveShortcuts();
    const kbdParts = (combo: string) => combo.split("+").flatMap((part, i) => i ? [" ", el("kbd", { class: "kbd" }, part)] : [el("kbd", { class: "kbd" }, part)]);
    const nodes: (string | Node)[] = [];
    if (keys[0]) nodes.push("Lá dentro: ", ...kbdParts(keys[0]), " pausa a imagem");
    if (keys[2]) nodes.push(nodes.length ? ", " : "Lá dentro: ", ...kbdParts(keys[2]), " encerra.");
    shortcutHint.replaceChildren(...nodes);
    shortcutHint.hidden = nodes.length === 0;
  };
  renderShortcutHint();
  window.addEventListener("live-shortcuts-changed", renderShortcutHint);
  const controlsWindow = el("button", { class: "btn", type: "button", hidden: !isTauri() || !/Linux/i.test(navigator.userAgent) }, "Abrir controle da live");
  controlsWindow.addEventListener("click", () => { void invoke("show_live_controls").catch(error => alerts.replaceChildren(banner("error", errorText(error)))); });
  const otherLives = el("section", { class: "share-other-lives", hidden: true });
  const renderOtherLives = (): void => {
    const target = activeDestination;
    const room = target && !("sessionId" in target) ? directory?.servers?.find(server => server.id === target.serverId)?.channels.find(item => item.id === target.channelId) : undefined;
    const others = (room?.live ?? []).filter(person => person.id !== client.session?.user.id);
    // O início publicado pelo servidor vale mais que a hora em que esta tela viu a live.
    const mine = room?.live?.find(person => person.id === client.session?.user.id)?.live;
    if (phase === "live" && mine) {
      liveSince = mine.since * 1000;
      liveTime.textContent = elapsed(Date.now() - liveSince);
      const start = eventList.querySelector<HTMLElement>('[data-event="start"]');
      const channelName = room?.name;
      if (start && channelName) start.replaceChildren(el("time", {}, new Date(liveSince).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })), ` Você ficou ao vivo em # ${channelName}`);
    }
    otherLives.hidden = others.length === 0;
    const grid = el("div", { class: "share-other-grid" }, ...others.map(person => {
      const thumb = person.live?.preview ? el("img", { class: "frame", src: person.live.preview, alt: "" }) : null;
      const action = el("button", { class: "channel-discovery-card share-other-card", type: "button", ariaLabel: `Assistir à live de ${person.displayName}` },
        el("span", { class: `tile channel-live-card${thumb ? " has-preview" : ""}`, ariaHidden: "true" }, thumb, el("span", { class: "tl" }, el("span", { class: "badge live" }, "Ao vivo"))),
        el("span", { class: "channel-discovery-meta" }, avatar(person),
          el("span", { class: "channel-discovery-name" }, el("b", {}, person.displayName), el("small", {}, person.live?.title?.split(" — ")[0] || "Tela compartilhada"))));
      action.disabled = !navigation.onWatch;
      action.addEventListener("click", () => navigation.onWatch?.(person));
      return action;
    }));
    otherLives.replaceChildren(el("div", { class: "channel-section-heading" }, el("h2", {}, `Enquanto isso no # ${room?.name ?? "canal"}`), el("span", {}, `${others.length} ao vivo`)), grid);
  };
  const publisherDetails = el("details", { class: "card stack share-diagnostics" },
    el("summary", { textContent: "Detalhes e diagnóstico" }), encoderStatus, details,
    el("p", { class: "small muted" }, "Travou ou apresentou ruído? Copie logo após o problema, junto com o diagnóstico de quem assiste. Informe a versão dos dois apps e a fonte escolhida."));
  const support = el("div", { class: "share-support" }, publisherDetails, copyPublisher);
  const closeInfo = el("button", { class: "btn", type: "button", textContent: "Fechar" });
  const liveDialog = el("dialog", { class: "share-info-dialog", ariaLabel: "Detalhes da live" },
    el("h2", {}, "Detalhes da live"), qualityDetails, changeControls, closeInfo);
  healthOpen.addEventListener("click", () => {
    liveDialog.insertBefore(publisherDetails, closeInfo);
    liveDialog.insertBefore(copyPublisher, closeInfo);
    liveDialog.showModal();
    closeInfo.focus();
  });
  closeInfo.addEventListener("click", () => liveDialog.close());
  liveDialog.addEventListener("close", () => { support.append(publisherDetails, copyPublisher); healthOpen.focus(); });
  // svg() envolve o ícone num span; a faixa pede o svg como filho direto.
  const stripIcon = svg(icon("controller", "sm")).querySelector(".icon");
  const live = el("div", { class: "share-live" },
    el("div", { class: "share-live-grid" }, stageBox, liveSide),
    el("div", { class: "share-live-strip" }, stripIcon, el("div", { class: "grow" }, el("strong", { textContent: "Pode voltar para o jogo. A live continua." }), shortcutHint), minimize, controlsWindow),
    privacyStatus, el("div", { class: "share-live-bottom" }, otherLives, el("section", { class: "share-events" }, el("div", { class: "share-events-head" }, el("h2", {}, "Registro"), el("span", { class: "small muted" }, "só você vê")), eventList)));
  const root = el(
    "section",
    { class: "view share-view" },
    el("header", { class: "view-head" }, el("div", { class: "grow share-title" }, title, subtitle), back),
    alerts,
    el("section", { class: "share-side card steps", ariaLabel: "Configuração da transmissão" }, channelStep, sourceStep, qualityStep, actions),
    live,
    support, liveDialog, endNotice,
  );

  actions.append(hint, button);
  renderResolution();
  const initialization = Promise.all([
    getSettings().then((settings) => {
      if (disposed) return;
      if (!heightEdited) height = HEIGHT_CHOICES.includes(settings.quality_height) ? settings.quality_height : 1080;
      savedSettings = settings;
      ultraEnabled = settings.ultra_enabled === true;
      syncUltra();
      applyDefaultFps();
      return recalculateOptions();
    }).catch(() => undefined),
    listMonitors().then((sources) => {
      if (disposed) return;
      limits = sources.encoder ?? null;
      gpuInfo = { nvenc_available: sources.nvenc_available, nvenc_av1_available: sources.nvenc_av1_available, gpu_vendor_id: sources.gpu_vendor_id };
      syncUltra();
      syncConnection();
      applyDefaultFps();
      // Sem uma escolha no seletor, nenhuma tela ou janela está selecionada.
      return recalculateOptions();
    }).catch(() => undefined),
  ]).then(async () => { await pendingOptions; });

  /** As duas consultas chegam em qualquer ordem; só o seletor do usuário encerra o padrão. */
  function applyDefaultFps() {
    if (fpsEdited || !savedSettings) return;
    fps = defaultFps(savedSettings, gpuInfo);
    rate.set(fps);
  }

  function syncControls() {
    syncPrivacy();
    syncUltra();
    channelSelect.disabled = phase !== "idle" || (preparing && !picking) || !channels.length;
    for (const option of options) {
      const item = resolutionButtons.get(option.choice);
      if (item) item.button.disabled = !canEditQuality() || !option.available;
    }
    rate.setDisabled(!canEditQuality());
    const waitingEnd = ending?.state === "ending";
    if (waitingEnd) button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
    button.disabled = !waitingEnd && !changing && (phase === "stopping" || (phase === "idle" && (preparing || !selectedSource || !channel)));
    syncChangeControls();
    syncSummary();
    channelStep.classList.toggle("done", !!channel);
    sourceStep.classList.toggle("done", !!selectedSource || phase === "live");
    qualityStep.classList.toggle("done", !!selectedSource || phase === "live");
    qualityStep.classList.toggle("locked", !selectedSource && phase === "idle");
  }

  function update(state: ShareState) {
    if (disposed) return;
    const previousPhase = phase;
    const previousState = latestState;
    phase = state.phase;
    latestState = state;
    syncPrivacy();
    changing = state.changing === true;
    renderEnding(state.ending ?? null);
    if (phase === "live" && previousPhase !== "live") {
      eventList.replaceChildren();
      liveSince = Date.now();
      disconnectedAt = 0;
      addEvent("Você ficou ao vivo", liveSince, "start");
      clearInterval(liveClock);
      liveClock = setInterval(() => { liveTime.textContent = elapsed(Date.now() - liveSince); }, 1000);
    } else if (phase === "idle") clearInterval(liveClock);
    if (previousPhase === "live" && phase === "live" && previousState && previousState.session_id === state.session_id) {
      if (previousState.height > 0 && state.height > 0 && previousState.height !== state.height) {
        addEvent(`Qualidade ${state.height < previousState.height ? "caiu" : "voltou"} para ${state.height}p`);
      }
      if (previousState.publishing_connected === true && state.publishing_connected === false) disconnectedAt = Date.now();
      if (previousState.publishing_connected === false && state.publishing_connected === true && disconnectedAt) {
        addEvent(`Conexão oscilou por ${Math.max(1, Math.round((Date.now() - disconnectedAt) / 1000))} s`);
        disconnectedAt = 0;
      }
    }
    liveTime.hidden = phase !== "live";
    liveTime.textContent = elapsed(Date.now() - liveSince);
    if ((state as { ultra?: boolean }).ultra === true) liveUltra = true;
    ultraPill.hidden = !(phase === "live" && liveUltra);
    if ((phase === "stopping" || phase === "idle") && !changing && previousPhase !== "idle") pendingSource?.abort();
    if (phase === "idle" && !changing && previousPhase !== "idle") {
      retryStart = state.message_is_error === true && !!selectedSource;
      if (!retryStart) { selectedSource = null; clearSourceReference(); }
      confirmedSound = null; confirmedReference = null; activeDestination = null; lastSession = undefined; liveUltra = false;
    }
    if (phase === "live" && !changing && (previousPhase !== "live" || lastSession !== state.session_id)) {
      lastSession = state.session_id;
      const requested = state.quality_height ?? (HEIGHT_CHOICES.includes(state.height) ? state.height : 0);
      confirmedHeight = requested > state.source_height && state.source_height > 0 ? 0 : requested;
      confirmedFps = state.fps_target === 30 ? 30 : 60;
      height = confirmedHeight;
      fps = confirmedFps;
      saveCurrentApp();
      confirmedReference = state.source_width > 0 && state.source_height > 0
        ? { name: state.source ?? "Fonte atual", width: state.source_width, height: state.source_height } : reference;
      void restoreConfirmedSelection();
    }
    if (phase !== "idle" && !activeDestination && directory?.destination) activeDestination = directory.destination;
    const busy = phase !== "idle" || changing;
    const live = phase === "live";
    syncControls();
    const connected = phase === "live" && state.publishing && state.publishing_connected === true;
    publishingConnected = connected;
    renderOtherLives();
    syncPreview();
    badge.textContent = changing ? "Aplicando alterações…" : phase !== "live" ? PHASE_LABEL[phase] : !state.publishing ? "Captura local"
      : connected ? "Ao vivo" : state.publishing_connected === false ? "Reconectando…" : "Verificando conexão…";
    badge.dataset.phase = connected ? "live" : phase === "live" ? "starting" : phase;
    // Encerrar live é neutro, com borda (tela 11); só a preparação tem o botão principal.
    button.classList.toggle("primary", !busy);
    hint.hidden = busy;
    healthState.textContent = !live ? PHASE_LABEL[phase] : !state.publishing ? "Captura local" : connected ? "Estável"
      : state.publishing_connected === false ? "Reconectando…" : "Conectando…";
    healthState.dataset.state = connected ? "online" : "warn";
    healthFormat.hidden = !live;
    if (!live) {
      lastHealthFormatKey = "";
      delete healthFormat.dataset.fallback;
      healthFormat.removeAttribute("role");
      healthFormat.replaceChildren();
    } else if (state.av1_fallback) {
      if (lastHealthFormatKey !== "fallback") {
        lastHealthFormatKey = "fallback";
        healthFormat.dataset.fallback = "true";
        healthFormat.setAttribute("role", "status");
        healthFormat.replaceChildren(svg(icon("alert", "sm")), "AV1 indisponível nesta live; usando H.264");
      }
    } else {
      const codecLabel = state.codec === "av1" ? "AV1" : state.codec === "hevc" ? "HEVC" : "H.264";
      const enc = shortEncoder(state.encoder);
      const detail = enc ? `${codecLabel} · ${enc}` : codecLabel;
      const key = `ok:${detail}`;
      if (lastHealthFormatKey !== key) {
        lastHealthFormatKey = key;
        delete healthFormat.dataset.fallback;
        healthFormat.removeAttribute("role");
        healthFormat.replaceChildren(
          el("span", { class: "share-health-format-label", textContent: "Formato" }),
          el("span", { class: "share-health-format-value", textContent: detail }),
        );
      }
    }
    trackViewers(connected);
    encoderStatus.textContent = live
      ? `Codificador ativo: ${state.encoder ?? "não informado pelo engine"}`
      : phase === "starting" || phase === "picking" ? "Codificador: selecionando automaticamente…"
        : phase === "stopping" && state.encoder ? `Codificador: ${state.encoder}, encerrando…`
          : "Codificador: seleção automática";
    fpsLabel.replaceChildren("Quadros", live && state.height > 0 ? el("span", { class: "share-metric-res" }, `${state.height}p${liveUltra ? " Ultra" : ""}`) : "");
    fpsValue.textContent = live ? state.fps.toFixed(0) : "—";
    bitrateValue.textContent = live ? mbps(state.bitrate_bps) : "—";
    if (live && state.rtt_ms != null) withHealthUnit(rttValue, state.rtt_ms.toFixed(0), "ms"); else rttValue.textContent = "—";
    if (live && state.loss_fraction != null) withHealthUnit(lossValue, (state.loss_fraction * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 }), "%"); else lossValue.textContent = "—";
    fpsSub.textContent = live ? `de ${state.fps_target.toFixed(0)} fps` : "fps";
    bitrateSub.textContent = "Mb/s";
    const output = `${state.width}x${state.height}`;
    const dimensions = state.source_width > 0 && state.source_height > 0
      && (state.source_width !== state.width || state.source_height !== state.height)
      ? `fonte ${state.source_width}x${state.source_height} → saída ${output}` : output;
    const codec = state.level != null ? `, H.264 nível ${(state.level / 10).toFixed(1)}` : "";
    const sound = state.audio_active == null ? ""
      : state.audio_active === 0 ? ", sem som"
        : `, som de ${state.audio_active} ${state.audio_active === 1 ? "fonte" : "fontes"}`;
    details.textContent = live
      ? `${state.source ?? "Fonte"}, ${dimensions}${codec}${sound}, ${
          !state.publishing ? "captura e encode locais, nada é enviado" : connected
            ? "conectado à transmissão" : state.publishing_connected === false
              ? "conexão interrompida; tentando reconectar automaticamente. Você pode parar e iniciar novamente."
              : "aguardando confirmação da conexão de mídia"
        }`
      : "";
    syncSummary();
    if (state.message) {
      const note = banner(state.message_is_error ? "error" : "info", state.message);
      if (state.diagnostic && state.message_is_error) {
        const text = state.diagnostic;
        const copy = el("button", { class: "btn ghost", type: "button", textContent: "Copiar diagnóstico" });
        copy.addEventListener("click", () => {
          void navigator.clipboard.writeText(text).then(
            () => { copy.textContent = "Diagnóstico copiado"; },
            () => { copy.textContent = "Não foi possível copiar"; },
          );
        });
        alerts.replaceChildren(note, copy);
      } else alerts.replaceChildren(note);
    }
  }

  return {
    root,
    update,
    cancelPending: () => { directStartVersion++; pendingSource?.abort(); if (!pendingSource) { preparing = false; syncControls(); } },
    updateDirectory(snapshot) {
      directory = snapshot;
      if (phase !== "idle" && !activeDestination && snapshot.destination) activeDestination = snapshot.destination;
      renderOtherLives();
      channels = (snapshot.servers ?? []).flatMap(server => server.channels.map(item => ({ serverId: server.id, serverName: server.name, channelId: item.id, channelName: item.name })));
      const previous = targetKey(channel) || preferredChannel;
      if (channel && "sessionId" in channel) {
        const session = snapshot.directSessions?.find(item => item.id === targetKey(channel));
        if (!session || session.reconnecting) {
          pendingSource?.abort();
          if (!session && phase !== "idle") void stopShare().catch(error => alerts.replaceChildren(banner("error", errorText(error))));
          if (!session) channel = null;
        }
      } else channel = channels.find(item => item.channelId === previous) ?? null;
      if (preparing && previous && !(channel && "sessionId" in channel) && !channels.some(item => item.channelId === previous)) pendingSource?.abort();
      channelSelect.replaceChildren(...channels.map(item => el("option", { value: item.channelId, textContent: `# ${item.channelName}` })));
      if (channel && "sessionId" in channel) channelSelect.prepend(el("option", { value: channel.sessionId, textContent: targetLabel(channel) }));
      channelSelect.prepend(el("option", { value: "", textContent: "Escolha um canal ou abra Amigos" }));
      channelSelect.value = targetKey(channel);
      syncChannelFace();

      syncControls();
    },
    startWithFriend(friend) {
      if (phase !== "idle" || preparing) { alerts.replaceChildren(banner("info", "Pare a transmissão atual antes de mudar o público.")); return; }
      if (!friend.online) { alerts.replaceChildren(banner("info", "Seu amigo está offline.")); return; }
      const version = ++directStartVersion;
      const consentToken = client.session?.token;
      preparing = true; syncControls();
      const current = () => !disposed && version === directStartVersion && client.session?.token === consentToken;
      void (async () => {
        const health = await client.request<{ capabilities?: string[] }>("GET", "/health", undefined, false);
        if (!health.capabilities?.includes("direct-sessions")) throw new Error("O Hub precisa ser atualizado para compartilhar com amigos.");
        if (!current()) return;
        const result = await client.startDirect(friend.id);
        if (!current()) return;
        channel = { sessionId: result.sessionId, peerId: friend.id, peerName: friend.displayName };
        channelSelect.prepend(el("option", { value: result.sessionId, textContent: targetLabel(channel) }));
        channelSelect.value = result.sessionId;
        syncChannelFace();
        preparing = false; syncControls();
        await prepareSource();
      })().catch(error => { if (current()) alerts.replaceChildren(banner("error", errorText(error))); }).finally(() => { if (version === directStartVersion && !pendingSource) { preparing = false; if (!disposed) syncControls(); } });
    },
    startInChannel(target) {
      if (phase !== "idle" || preparing) { navigation.onOpen?.(); alerts.replaceChildren(banner("info", "Pare o compartilhamento atual antes de iniciar em outro canal.")); return; }
      channel = target;
      preferredChannel = target.channelId;
      channelSelect.value = target.channelId;
      syncChannelFace();
      try { localStorage.setItem(channelKey, preferredChannel); } catch { /* Sem armazenamento. */ }
      void prepareSource();
    },
    togglePrivacy(video) { void requestPrivacy(video); },
    endFromShortcut() {
      if (phase === "live" && !changing) scheduleEnd();
    },
    hide: closePreview,
    dispose() {
      disposed = true;
      window.removeEventListener("live-shortcuts-changed", renderShortcutHint);
      directStartVersion++;
      clearInterval(endClock);
      document.removeEventListener("keydown", onEndKey);
      clearInterval(liveClock);
      joinSound.dispose();
      pendingSource?.abort();
      optionsToken++;
      trackViewers(false);
      preview?.dispose();
    },
  };
}
