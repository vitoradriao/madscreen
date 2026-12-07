import { errorText, getForegroundSuggestion, getState, listAudioApps, listSources, type AudioApp, type AudioChoice, type MonitorSource, type PickedSource, type SourceList, type WindowSource } from "../api";
import { icon as lineIcon, type IconName } from "@shared/icons";
import { banner, el, svg } from "../dom";
import "./picker.css";
import { sourceForApp, type AppPreference } from "../share-history";

const dataUrl = (base64: string) => `data:image/png;base64,${base64}`;

function thumb(base64: string | null, placeholder: string): HTMLElement {
  const frame = el("div", { class: "pk-thumb" });
  if (base64) {
    frame.append(el("img", { src: dataUrl(base64), alt: "", draggable: false }));
  } else {
    frame.append(el("span", { class: "pk-nothumb", textContent: placeholder }));
  }
  // Marca da fonte escolhida (tela 10); aparece só no cartão com aria-pressed.
  frame.append(el("span", { class: "pk-mark", ariaHidden: "true" }, svg(lineIcon("check", "sm"))));
  return frame;
}

/** Cartão de fonte: o clique só marca; Ir ao vivo confirma. */
interface Card { button: HTMLButtonElement; choice: PickedSource; thumbnail: string | null; game?: boolean }

function card(content: HTMLElement[], label: string): HTMLButtonElement {
  const button = el("button", { class: "pk-card", type: "button", title: label }, ...content);
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-pressed", "false");
  return button;
}

function audioLabel(mode:AppPreference["audio"]):string {
  return mode==="window"?"som da janela":mode==="system"?"som do PC":mode==="custom"?"revisar som":"sem som";
}
function windowCard(source: WindowSource, preference?:AppPreference): Card {
  const meta = el(
    "div",
    { class: "pk-meta" },
    el("div", { class: "pk-title", textContent: source.title }),
    el("div", { class: "pk-sub", textContent: `Janela, ${source.width}×${source.height}` }),
    preference?el("div",{class:"pk-sub",textContent:`Salvo: ${preference.height||"Nativa"}, ${preference.fps} FPS, ${audioLabel(preference.audio)}`}):null,
  );
  const button=card([thumb(source.thumbnail_png_base64, "Sem prévia"), meta], source.title);
  if(source.selection_id!=null&&(!source.app_id||!source.instance_id)){
    button.disabled=true;
    button.title="Não foi possível verificar esta janela. Use o seletor do Windows.";
    button.append(el("span",{class:"pk-sub",textContent:"Identidade indisponível, use o seletor do Windows"}));
  }
  return { button, thumbnail: source.thumbnail_png_base64, choice: { kind: "window_handle", hwnd: source.hwnd, width: source.width, height: source.height, name: source.title,
    ...(source.app_id&&source.instance_id?{appId:source.app_id,instanceId:source.instance_id,processName:source.process,selectionId:source.selection_id??undefined}:{}) } };
}

function monitorCard(source: MonitorSource): Card {
  const title = `Tela ${source.index + 1}`;
  const label = source.primary ? `${title} (principal)` : title;
  const size = `${source.width} × ${source.height}`;
  const meta = el(
    "div",
    { class: "pk-meta" },
    el("div", { class: "pk-title", textContent: title }),
    source.primary
      ? el("div", { class: "pk-sub pk-sub-monitor" }, el("span", {}, "Principal"), " ", el("span", {}, size))
      : el("div", { class: "pk-sub", textContent: size }),
  );
  return { button: card([thumb(source.thumbnail_png_base64, "Sem prévia"), meta], label), thumbnail: source.thumbnail_png_base64,
    choice: { kind: "monitor", index: source.index, width: source.width, height: source.height, name: title } };
}

/** Cartão de jogo: a legenda é a da tela 10 e o selo só aparece se o processo está emitindo som. */
function gameCard(source: WindowSource, playing: boolean): Card {
  const built = windowCard(source);
  const sub = built.button.querySelector(".pk-sub");
  if (sub) sub.textContent = "Só a janela do jogo";
  if (playing) {
    built.button.querySelector(".pk-thumb")?.append(el("span", { class: "pk-sound" }, svg(lineIcon("volume", "sm")), "Tocando som"));
  }
  return { ...built, game: true };
}

const sameSource = (a: PickedSource, b: PickedSource): boolean =>
  a.kind === "monitor" ? b.kind === "monitor" && a.index === b.index : a.kind === "window_handle" && b.kind === "window_handle" && a.hwnd === b.hwnd;

const AUDIO_KEY = "ms.audio.pick";
const AUDIO_POLL_MS = 3000;

interface AudioPrefs {
  system: boolean;
  windowAudio: boolean;
  apps: string[];
}

function loadAudioPrefs(): AudioPrefs {
  try {
    const value = JSON.parse(localStorage.getItem(AUDIO_KEY) ?? "null") as Partial<AudioPrefs> | null;
    if (value && typeof value === "object") {
      return {
        system: value.system === true,
        windowAudio: value.windowAudio !== false,
        apps: Array.isArray(value.apps) ? value.apps.filter((name): name is string => typeof name === "string") : [],
      };
    }
  } catch {
    // Preferência corrompida: volta ao padrão.
  }
  return { system: false, windowAudio: true, apps: [] };
}

function saveAudioPrefs(prefs: AudioPrefs): void {
  try { localStorage.setItem(AUDIO_KEY, JSON.stringify(prefs)); } catch { /* armazenamento indisponível */ }
}

function checkRow(label: string, hint: string, checked: boolean, onChange: (checked: boolean) => void, badge?: string): { root: HTMLLabelElement; input: HTMLInputElement } {
  const input = el("input", { type: "checkbox", checked });
  input.addEventListener("change", () => onChange(input.checked));
  const text = el("span", { class: "pk-check-text" }, el("span", { class: "pk-check-label", textContent: label }), hint ? el("span", { class: "pk-check-hint", textContent: hint }) : null);
  const root = el("label", { class: "pk-check" }, input, text, badge ? el("span", { class: "badge", textContent: badge }) : null);
  return { root, input };
}

function isDisabled(element: HTMLElement): boolean {
  return "disabled" in element && Boolean((element as HTMLButtonElement).disabled);
}

function captureOpener(): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (active === document.body || active === document.documentElement) return null;
  return active;
}

/** Foca o controle que abriu o seletor quando ele ainda está na página e habilitado. */
function restoreFocus(opener: HTMLElement | null): void {
  if (!opener) return;
  let observer: MutationObserver | undefined;
  const stop = (): void => {
    observer?.disconnect();
    observer = undefined;
  };
  const attempt = (): boolean => {
    if (!opener.isConnected) {
      stop();
      return true;
    }
    if (isDisabled(opener)) return false;
    opener.focus();
    stop();
    return true;
  };
  // Depois do evento atual e da retomada de quem desabilitou o botão.
  setTimeout(() => {
    if (attempt() || !document.body) return;
    observer = new MutationObserver(() => { attempt(); });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["disabled"] });
  }, 0);
}

function focusableIn(root: ParentNode): HTMLElement[] {
  const selector = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])",
  ].join(", ");
  return [...root.querySelectorAll<HTMLElement>(selector)].filter((node) => {
    if (node.tabIndex < 0 || isDisabled(node)) return false;
    if (node.closest("[hidden], [inert], [aria-hidden='true']")) return false;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return node.getClientRects().length > 0;
  });
}


/**
 * Painel Compartilhar tela (tela 10). As fontes ficam à esquerda; marcar uma mostra prévia, som e os
 * ajustes de quem chama à direita, e Ir ao vivo confirma. Resolve com a escolha, `{ kind: "picker" }`
 * para o seletor do sistema (também quando a listagem falha) ou `null` se o usuário cancelar.
 */
export function pickSource(signal?: AbortSignal, options: {
  liveChange?: boolean; recent?:AppPreference[]; onRecent?(preference:AppPreference):void; clearRecent?():void; removeRecent?(appId:string):void;
  /** Destino na frase de abertura, como "# geral". */
  audience?: string;
  /** Ajustes de quem chama (qualidade, quadros, conexão, canal): emprestados à coluna direita e devolvidos ao fechar. */
  settings?: HTMLElement[];
  /** Fonte marcada antes da confirmação, para quem chama recalcular a qualidade. */
  onMark?(source: PickedSource): void;
  /** Conteúdo da coluna direita depois dos ajustes (atalhos e quem recebe o aviso). */
  extras?: HTMLElement[];
} = {}): Promise<PickedSource | null> {
  if (signal?.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const opener = captureOpener();
    // No Linux o portal ScreenCast mostra o seletor do próprio sistema; a lista do madscreen não se aplica.
    const portal = /Linux/.test(navigator.userAgent);
    let list: SourceList | null = null;
    let suggestion: {hwnd:number;instance_id:string}|null = null;
    let loading = false;
    let token = 0;
    let finished = false;
    let focusFirstCard = true;
    let marked: Card | null = null;
    const cards: Card[] = [];
    const silenced: HTMLElement[] = [];
    const prefs = loadAudioPrefs();
    let audioApps: AudioApp[] | null = null;
    let gameNames = new Set<string>();
    let playingNames = new Set<string>();
    let audioError = false;
    let audioPrefilled = false;
    let audioTouched = false;
    const chosenApps = new Set<number>();
    let audioPoll: ReturnType<typeof setInterval> | undefined;
    const borrowed = (options.settings ?? []).map(node => ({ node, parent: node.parentNode, next: node.nextSibling }));

    const close = el("button", { class: "pk-close", type: "button", title: "Cancelar" }, svg(lineIcon("x", "sm")));
    close.setAttribute("aria-label", "Cancelar");
    const fallback = el("button", { class: "btn ghost sm", type: "button", textContent: "Usar o seletor do Windows", hidden: true });
    const body = el("div", { class: "pk-body" });
    const audioPanel = el("section", { class: "pk-audio" });
    audioPanel.setAttribute("aria-label", "Som da transmissão");
    const instructions = options.liveChange
      ? el("p", { class: "small muted", id: "pk-instructions", textContent: "Ao confirmar, imagem e som serão trocados na live." })
      : el("p", { class: "small muted pk-privacy", id: "pk-instructions" }, svg(lineIcon("shieldCheck", "sm")),
        "Nada aparece por cima do seu jogo. Se você sair dele, o pessoal vê uma tela de pausa.");
    if (options.recent?.length) instructions.append(" O som salvo na fonte vale até você alterar o painel.");
    const reviewNote = banner("info","As outras fontes de som salvas não são reabertas automaticamente. Revise o controle de som e confirme de novo.");
    const preview = el("div", { class: "pk-preview" });
    const go = el("button", { class: "btn primary pk-go", type: "button" });

    const dialog = el(
      "div",
      { class: "pk-dialog", role: "dialog" },
      el("div", { class: "pk-sources" },
        el("header", { class: "pk-head" },
          el("div", { class: "pk-heading" }, el("h2", {}, "Compartilhar tela"),
            el("p", { class: "muted", textContent: `Escolha o que ${options.audience ? `o pessoal ${options.audience.startsWith("#") ? "do" : "de"} ${options.audience}` : "o pessoal"} vai ver.` }))),
        el("div", { class: "pk-content" }, body),
        el("footer", { class: "pk-foot" }, instructions, fallback)),
      el("aside", { class: "pk-side" },
        el("div", { class: "pk-side-head" }, el("span", { class: "eyebrow", textContent: "Prévia" }), close),
        el("div", { class: "pk-side-body" }, preview, audioPanel, ...borrowed.map(item => item.node), ...(options.extras ?? [])), go),
    );
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Compartilhar tela");
    dialog.setAttribute("aria-describedby", instructions.id);
    const overlay = el("div", { class: "pk-overlay" }, dialog);

    const recentFor = (choice: PickedSource): AppPreference | undefined => choice.kind === "window_handle" && choice.appId
      ? options.recent?.find(item => item.appId === choice.appId) : undefined;
    /** O som que acompanha a escolha: o app da janela, ou os apps/PC marcados para uma tela. */
    function audioFor(choice: PickedSource): AudioChoice | undefined {
      if (choice.kind === "window_handle") return prefs.windowAudio ? { system: false, apps: [], follow_window: true } : undefined;
      if (choice.kind !== "monitor") return undefined;
      if (prefs.system) return { system: true, apps: [], follow_window: false };
      const apps = (audioApps ?? []).filter((app) => chosenApps.has(app.pid)).map((app) => app.pid);
      return apps.length > 0 ? { system: false, apps, follow_window: false } : undefined;
    }
    function mark(item: Card) {
      marked = item;
      const preference = recentFor(item.choice);
      if (preference) options.onRecent?.(preference);
      syncMarked();
      if (preference?.audio === "custom" && !audioTouched) reviewCustomAudio();
      options.onMark?.(item.choice);
    }
    function confirm() {
      if (!marked) return;
      const choice = marked.choice;
      const preference = recentFor(choice);
      if (preference?.audio === "custom" && !audioTouched) { reviewCustomAudio(); return; }
      const audio = preference && !audioTouched ? {
        system: preference.audio === "system", follow_window: preference.audio === "window", apps: [],
      } : audioFor(choice);
      finish(audio ? { ...choice, audio } : choice);
    }
    function reviewCustomAudio() {
      body.prepend(reviewNote);
      audioPanel.querySelector<HTMLInputElement>("input")?.focus();
    }
    function pickRecent(preference:AppPreference) {
      const source = list && sourceForApp(preference, list.windows);
      const item = source && cards.find(card => sameSource(card.choice, source));
      if (item) mark(item);
    }
    function syncMarked() {
      for (const item of cards) item.button.setAttribute("aria-pressed", String(!!marked && sameSource(item.choice, marked.choice)));
      const size = marked?.choice.width && marked.choice.height ? `${marked.choice.width} × ${marked.choice.height}` : "";
      preview.replaceChildren(
        marked?.thumbnail ? el("img", { src: dataUrl(marked.thumbnail), alt: "", draggable: false })
          : el("span", { class: "pk-nothumb", textContent: marked ? "Sem prévia" : "Escolha o que compartilhar" }),
        size ? el("span", { class: "pk-size mono", textContent: size }) : "");
      // Sem fonte, Ir ao vivo fica inativo e diz o que falta.
      go.disabled = !marked;
      go.replaceChildren(marked ? (options.liveChange ? "Trocar fonte" : "Ir ao vivo") : "Escolha o que compartilhar");
      renderAudio();
      syncAudioPoll();
    }

    function persistApps() {
      prefs.apps = (audioApps ?? []).filter((app) => chosenApps.has(app.pid)).map((app) => app.process_name);
      saveAudioPrefs(prefs);
    }

    const monitorAudio = (): boolean => marked?.choice.kind === "monitor";
    function renderAudio() {
      if (!monitorAudio()) {
        const game = marked?.game === true;
        const row = checkRow(game ? "Som do jogo" : "Som da janela", game ? "Só o som deste jogo" : "Só o som deste app, não o resto do PC.", prefs.windowAudio, (value) => {
          audioTouched = true;
          prefs.windowAudio = value;
          saveAudioPrefs(prefs);
        });
        row.root.classList.add("pk-switch");
        audioPanel.replaceChildren(row.root);
        return;
      }
      const system = checkRow("Som do PC todo", "Tudo que toca no PC, menos o próprio madscreen.", prefs.system, (value) => {
        const focused = document.activeElement === system.input;
        prefs.system = value;
        saveAudioPrefs(prefs);
        renderAudio();
        if (focused) audioPanel.querySelector<HTMLInputElement>("input")?.focus();
      });
      system.root.classList.add("pk-switch");
      const apps = el("div", { class: "pk-audio-list" });
      if (audioError) {
        apps.append(el("p", { class: "muted small", textContent: "Não foi possível listar os aplicativos com som." }));
      } else if (audioApps === null) {
        apps.append(el("p", { class: "muted small", textContent: "Procurando aplicativos com som…" }));
      } else if (audioApps.length === 0) {
        apps.append(el("p", { class: "muted small", textContent: "Nenhum aplicativo está tocando som agora. Abra o aplicativo e ele aparece aqui." }));
      } else {
        for (const app of audioApps) {
          const row = checkRow(app.display_name, app.process_name, chosenApps.has(app.pid) && !prefs.system, (value) => {
            if (value) chosenApps.add(app.pid); else chosenApps.delete(app.pid);
            persistApps();
          }, app.active ? "tocando" : undefined);
          row.input.disabled = prefs.system;
          apps.append(row.root);
        }
      }
      audioPanel.replaceChildren(system.root, el("p", { class: "pk-audio-title", textContent: "Ou só estes aplicativos" }), apps);
    }

    async function loadAudio() {
      try {
        const apps = await listAudioApps();
        if (finished) return;
        audioError = false;
        audioApps = apps;
        if (!audioPrefilled) {
          audioPrefilled = true;
          for (const app of apps) if (prefs.apps.includes(app.process_name)) chosenApps.add(app.pid);
        }
      } catch {
        if (finished) return;
        audioError = true;
      }
      // Não redesenha a lista enquanto o usuário usa um controle dela (perderia o foco).
      if (monitorAudio() && !audioPanel.contains(document.activeElement)) renderAudio();
    }
    function syncAudioPoll() {
      if (monitorAudio() && audioPoll === undefined) {
        audioPoll = setInterval(() => void loadAudio(), AUDIO_POLL_MS);
        void loadAudio();
      } else if (!monitorAudio() && audioPoll !== undefined) {
        clearInterval(audioPoll);
        audioPoll = undefined;
      }
    }

    function finish(result: PickedSource | null) {
      if (finished) return;
      finished = true;
      if (audioPoll !== undefined) clearInterval(audioPoll);
      token++;
      signal?.removeEventListener("abort", cancel);
      document.removeEventListener("keydown", onKey, true);
      for (const node of silenced) node.inert = false;
      silenced.length = 0;
      // Devolve os ajustes ao lugar de origem, do último para o primeiro (vizinhos emprestados voltam antes).
      for (const { node, parent, next } of [...borrowed].reverse()) {
        if (parent) parent.insertBefore(node, next); else node.remove();
      }
      overlay.remove();
      resolve(result);
      restoreFocus(opener);
    }
    function cancel() { finish(null); }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish(null);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusableIn(dialog);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && dialog.contains(active);
      if (event.shiftKey ? !inside || active === first : !inside || active === last) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }

    function wire(item: Card): HTMLButtonElement {
      cards.push(item);
      item.button.addEventListener("click", () => mark(item));
      item.button.addEventListener("dblclick", () => { mark(item); confirm(); });
      return item.button;
    }
    function group(title: string, iconName: IconName, items: HTMLElement[], empty: string, ...extra: HTMLElement[]): HTMLElement {
      return el("section", { class: "pk-group" },
        el("h3", { class: "pk-group-title eyebrow" }, svg(lineIcon(iconName, "sm")), title, el("span", { class: "pk-count", textContent: String(items.length) })),
        items.length ? el("div", { class: "pk-grid" }, ...items) : el("p", { class: "pk-empty", textContent: empty }), ...extra);
    }

    function render() {
      if (portal) {
        const system = el("button", { class: "btn primary", type: "button", textContent: "Escolher no seletor do sistema" });
        system.addEventListener("click", () => finish({ kind: "picker" }));
        body.replaceChildren(el("div", { class: "pk-portal" },
          el("p", { class: "muted", textContent: "O sistema mostra o próprio seletor de janelas e telas. A prévia aparece depois da escolha." }), system));
        return;
      }
      if (loading && !list) {
        body.replaceChildren(el("div", { class: "pk-empty" }, "Procurando janelas e telas…"));
        return;
      }
      if (!list) return;
      cards.length = 0;
      const sections: HTMLElement[] = [];
      if(options.recent?.length){
        const recent=el("section",{class:"pk-group stack tight"},el("h3",{class:"pk-group-title eyebrow"}, "Aplicativos recentes"));
        for(const preference of options.recent){
          const source=sourceForApp(preference,list.windows);
          const button=el("button",{class:"btn sm",type:"button",disabled:!source,
            textContent:`${preference.processName}, ${preference.height||"Nativa"}, ${preference.fps} FPS, ${audioLabel(preference.audio)}${source?"":", escolha a janela abaixo"}`});
          button.addEventListener("click",()=>pickRecent(preference));
          const remove=el("button",{class:"btn ghost sm",type:"button",textContent:"Remover"});
          remove.setAttribute("aria-label",`Remover ${preference.processName} dos recentes`);
          remove.addEventListener("click",()=>{options.removeRecent?.(preference.appId);options.recent=options.recent?.filter(p=>p.appId!==preference.appId);render();});
          recent.append(el("div",{class:"row"},button,remove));
        }
        const clear=el("button",{class:"btn ghost sm",type:"button",textContent:"Limpar aplicativos recentes"});
        clear.addEventListener("click",()=>{options.clearRecent?.();options.recent=[];render();});
        recent.append(clear);sections.push(recent);
      }
      const candidate = suggestion && list.windows.find(w=>w.hwnd===suggestion!.hwnd&&w.instance_id===suggestion!.instance_id);
      if(candidate){
        const suggested=el("section",{class:"pk-group pk-suggestion"},
          el("h3",{class:"pk-group-title eyebrow"},"Aplicativo usado recentemente"),
          wire(windowCard(candidate,options.recent?.find(p=>p.appId===candidate.app_id))));
        suggested.setAttribute("aria-label","Aplicativo sugerido");
        sections.push(suggested);
      }
      const browser = (window: WindowSource) => /chrome|msedge|firefox|opera|brave|navegador|browser/i.test(`${window.process} ${window.title}`);
      const knownGame = (window: WindowSource) => !browser(window) && (gameNames.has(window.process.toLowerCase()) || gameNames.has(window.title.toLowerCase()));
      const games = list.windows.filter(knownGame);
      const windows = list.windows.filter(window => !knownGame(window));
      if (games.length) sections.push(group("Jogos abertos", "gamepad", games.map(window => wire(gameCard(window, playingNames.has(window.process.toLowerCase()) || playingNames.has(window.title.toLowerCase())))), "Nenhum jogo aberto."));
      sections.push(
        group("Janelas", "columns", windows.map(w => wire(windowCard(w, options.recent?.find(p=>p.appId===w.app_id)))), "Nenhuma janela aberta para compartilhar."),
        group("Telas inteiras", "monitor", list.monitors.map(m => wire(monitorCard(m))), "Nenhuma tela encontrada.",
          el("p", { class: "pk-warn small" }, svg(lineIcon("alert", "sm")), "Tela inteira mostra notificações e outras janelas para todos.")),
      );
      body.replaceChildren(...sections);
      // A marcação sobrevive a Atualizar enquanto a fonte continuar na lista.
      const current = marked && cards.find(item => sameSource(item.choice, marked!.choice));
      marked = current ?? null;
      syncMarked();
      const first = cards.find(item => !item.button.disabled);
      if (focusFirstCard && first && (document.activeElement === close || !dialog.contains(document.activeElement))) first.button.focus();
      focusFirstCard = false;
    }

    async function load() {
      const mine = ++token;
      loading = true;
      render();
      try {
        const [result, foreground, apps, state] = await Promise.all([
          listSources(),
          getForegroundSuggestion().catch(() => null),
          listAudioApps().catch(() => [] as AudioApp[]),
          getState().catch(() => null),
        ]);
        if (mine !== token) return;
        list = result;
        suggestion = foreground;
        const heard = apps.flatMap(app => [app.process_name, app.display_name]).filter(name => name.length > 0).map(name => name.toLowerCase());
        gameNames = new Set([...(state?.open_games ?? []), state?.detected_game ?? "", ...heard].filter(name => name.length > 0).map(name => name.toLowerCase()));
        playingNames = new Set(apps.filter(app => app.active).flatMap(app => [app.process_name, app.display_name].map(name => name.toLowerCase())));
      } catch (error) {
        if (mine !== token) return;
        list = null;
        if (!portal) fallback.hidden = false;
        body.replaceChildren(
          banner("error", `Não foi possível listar as janelas: ${errorText(error)}`),
          el("p", { class: "muted" }, "Você ainda pode usar o seletor do Windows."),
        );
        loading = false;
        return;
      }
      loading = false;
      render();
    }

    // Setas percorrem as fontes; Enter marca; Tab segue para os ajustes.
    body.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
      if (!step || !(event.target instanceof HTMLButtonElement) || !event.target.matches(".pk-card")) return;
      const all = [...body.querySelectorAll<HTMLButtonElement>(".pk-card:not(:disabled)")];
      const next = all[all.indexOf(event.target) + step];
      if (!next) return;
      event.preventDefault();
      next.focus();
    });
    go.addEventListener("click", confirm);
    close.addEventListener("click", () => finish(null));
    fallback.addEventListener("click", () => finish({ kind: "picker" }));
    overlay.addEventListener("mousedown", (event) => {
      if (event.target === overlay) finish(null);
    });
    document.addEventListener("keydown", onKey, true);
    signal?.addEventListener("abort", cancel, { once: true });
    document.body.append(overlay);
    for (const child of document.body.children) {
      if (!(child instanceof HTMLElement) || child === overlay || child.inert) continue;
      child.inert = true;
      silenced.push(child);
    }
    syncMarked();
    close.focus();
    if (portal) render(); else void load();
  });
}