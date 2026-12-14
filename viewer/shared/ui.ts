// Componentes de interface compartilhados (app Tauri e viewer web): entrar, amigos e assistir.
import { ApiFailure, clearPkce, savedPkce, pendingInvite, rememberInvite, WatchSession, type FriendView, type FriendServerInvite, type InviteDestination, type InvitePreview, type MadClient, type ServerChannel, type Snapshot, type UserView, type WatchState, type WatchStats, type VideoQuality } from "./client";
import { ago, banner, copyText, el, initials, segmented, svg, setTint } from "./dom";
import { icon } from "./icons";
import { videoTheme } from "./theme";
import { watchKey } from "./watch-keys";
import { confirmInvite, createInviteManager } from "./invite-ui";
import { formatReceiverPreference } from "./receiver-latency";
import { isMutedForMe, onMutedChange, setMutedForMe } from "./muted-users";

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Título curto do cartão/limite: corta antes de " — " ou ", ". */
function shortLiveTitle(title?: string | null): string {
  return (title ?? "").split(/ — |, /)[0] ?? "";
}

export function avatar(user: UserView, online?: boolean): HTMLElement {
  const root = el("div", { class: "avatar" });
  setTint(root, user.id);
  if (user.avatar) {
    const image = el("img", { src: user.avatar, alt: "", referrerPolicy: "no-referrer", loading: "lazy", draggable: false });
    image.addEventListener("error", () => image.replaceWith(initials(user.displayName)), { once: true });
    root.append(image);
  } else {
    root.append(initials(user.displayName));
  }
  if (online !== undefined) root.append(el("span", { class: `presence${online ? " on" : ""}`, title: online ? "Online" : "Offline" }));
  return root;
}

let fieldId = 0;

function nextFieldId(): string {
  let id: string;
  do id = `ms-field-${++fieldId}`;
  while (document.getElementById(id));
  return id;
}

function field(label: string, input: HTMLElement): HTMLElement {
  if (!input.id) input.id = nextFieldId();
  const caption = el("label", { textContent: label });
  caption.htmlFor = input.id;
  return el("div", { class: "field" }, caption, input);
}

export function passwordInput(id: string, caption = "Senha", autocomplete?: "current-password" | "new-password") {
  const input = el("input", { class: "input", type: "password", maxLength: 128 });
  input.id = id;
  if (autocomplete) input.autocomplete = autocomplete;
  const eye = el("button", { class: "key-eye", type: "button", ariaLabel: "Mostrar senha" }, svg(icon("eye", "sm")));
  eye.addEventListener("click", () => {
    const shown = input.type === "password";
    input.type = shown ? "text" : "password";
    eye.setAttribute("aria-label", shown ? "Ocultar senha" : "Mostrar senha");
    eye.setAttribute("aria-pressed", String(shown));
  });
  const label = el("label", { textContent: caption });
  label.htmlFor = id;
  return { input, field: el("div", { class: "field" }, label, el("div", { class: "key-input" }, input, eye)) };
}

// ---- Entrar -----------------------------------------------------------------------------------

export interface LoginOptions {
  /** Abre a URL no navegador do sistema (app) ou navega (web). `false` indica que não abriu. */
  openUrl(url: string): void | boolean | Promise<boolean | void>;
  onLoggedIn(): void;
  invite?: string | undefined;
  signal?: AbortSignal;
  onInviteDestination?(server: string | null, channel: string | null, inviter?: string | null): void;
}

function describe(input: HTMLElement, hint: HTMLElement): void {
  if (!hint.id) hint.id = nextFieldId();
  input.setAttribute("aria-describedby", hint.id);
}

export function createLogin(client: MadClient, options: LoginOptions): HTMLElement {
  const alerts = el("div", { class: "stack tight" });
  const say = (kind: "error" | "info" | "ok", text: string): void =>
    alerts.replaceChildren(el("div", { class: `banner ${kind === "error" ? "auth-error" : kind}`, role: kind === "error" ? "alert" : "status" }, text));
  let abort: AbortController | null = null;
  options.signal?.addEventListener("abort", () => abort?.abort(), { once: true });

  const discord = el("button", { class: "btn primary big block", type: "button", textContent: "Continuar com Discord" });
  const google = el("button", { class: "btn big block", type: "button", hidden: true, textContent: "Continuar com Google" });
  const why = el("p", { class: "small muted auth-why", textContent: "O Discord só confirma quem você é. Nada é publicado lá." });
  const hint = el("p", { class: "small faint", hidden: true });

  async function oauth(provider: "discord" | "google"): Promise<void> {
    if (options.signal?.aborted) return;
    abort?.abort();
    const controller = new AbortController();
    abort = controller;
    const { url, verifier } = await client.beginOAuth(provider, code.value);
    if (controller.signal.aborted || abort !== controller) return;
    localStorage.setItem("ms.pkce", verifier);
    await resume(verifier, controller, url);
  }

  async function resume(verifier: string, controller = new AbortController(), url?: string): Promise<void> {
    if (options.signal?.aborted) return;
    if (abort !== controller) abort?.abort();
    abort = controller;
    const cancel = el("button", { class: "btn ghost sm", type: "button", textContent: "Cancelar" });
    cancel.addEventListener("click", () => {
      if (abort !== controller) return;
      controller.abort();
      clearPkce();
      alerts.replaceChildren();
    });
    const message = el("span", { class: "grow", textContent: "Autorize o acesso na janela do navegador que abriu…" });
    const actions = el("div", { class: "row oauth-wait-actions" });
    if (url) {
      const open = el("button", { class: "btn ghost sm", type: "button" }, svg(icon("link", "sm")), "Abrir no navegador");
      const copy = el("button", { class: "btn ghost sm", type: "button" }, svg(icon("copy", "sm")), "Copiar link");
      let copyTimer = 0;
      const launch = async (): Promise<void> => {
        let opened: boolean | void = undefined;
        try { opened = await options.openUrl(url); } catch { opened = false; }
        if (abort !== controller) return;
        message.textContent = opened === false
          ? "Não foi possível abrir o navegador. Copie o link e abra no navegador para autorizar."
          : "Autorize o acesso na janela do navegador que abriu…";
      };
      open.addEventListener("click", () => { void launch(); });
      copy.addEventListener("click", () => {
        void copyText(url).then((ok) => {
          copy.replaceChildren(svg(icon(ok ? "check" : "copy", "sm")), ok ? "Copiado" : "Não foi possível copiar");
          window.clearTimeout(copyTimer);
          copyTimer = window.setTimeout(() => copy.replaceChildren(svg(icon("copy", "sm")), "Copiar link"), 2000);
        });
      });
      actions.append(open, copy);
      void launch();
    }
    actions.append(cancel);
    alerts.replaceChildren(el("div", { class: "banner info oauth-wait", role: "status" }, message, actions));
    try {
      await client.awaitOAuth(verifier, controller.signal);
      if (controller.signal.aborted || options.signal?.aborted || abort !== controller) return;
      clearPkce();
      options.onLoggedIn();
    } catch (error) {
      if (!controller.signal.aborted && abort === controller) say("error", errorText(error));
    }
  }

  for (const [button, provider] of [[discord, "discord"], [google, "google"]] as const) {
    button.addEventListener("click", () => { void oauth(provider).catch((error: unknown) => say("error", errorText(error))); });
  }

  const username = el("input", { class: "input", placeholder: "seunome", autocomplete: "username", maxLength: 20, spellcheck: false });
  const usernameRule = el("p", { class: "small muted auth-username-rule", textContent: "3 a 20 letras, números, ponto ou _. Os outros veem este nome." });
  describe(username, usernameRule);
  const code = el("input", { class: "input", placeholder: "XXXX-XXXX ou link do convite", autocomplete: "off", maxLength: 512, spellcheck: false, value: options.invite ?? pendingInvite() ?? "" });
  const create = el("button", { class: "btn primary block", type: "submit", textContent: "Criar conta" });
  const codeField = field("Convite de um amigo (opcional)", code);
  const idleDestination = "Cole um convite pessoal para adicionar um amigo ou um convite de servidor para participar dele.";
  const destination = el("div", { class: "small muted", role: "status" });
  describe(code, destination);
  const inviteBlock = el("div", { class: "auth-invite stack tight" }, codeField, destination);
  let previewVersion = 0;
  let previewTimer = 0;
  let lastPreview: InvitePreview | null = null;
  const clearDestination = (text: string): void => {
    lastPreview = null;
    destination.className = "small muted";
    destination.textContent = text;
  };
  const showPreview = (preview: InvitePreview): void => {
    if (!preview.server) {
      destination.className = "small muted";
      destination.textContent = `Convite de ${preview.inviter.displayName}. Vocês ficam conectados logo depois de você acessar.`;
      return;
    }
    if (fallback.open) {
      destination.className = "small auth-invite-line";
      destination.textContent = `${preview.inviter.displayName} convidou você para ${preview.server.name}`;
      return;
    }
    const { memberCount, liveCount } = preview.server;
    const parts = [
      typeof memberCount === "number" ? `${memberCount} ${memberCount === 1 ? "membro" : "membros"}` : "",
      typeof liveCount === "number" && liveCount > 0 ? `${liveCount} ao vivo agora` : "",
      preview.expiresAt
        ? `convite válido até ${new Date(preview.expiresAt * 1000).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`
        : "",
    ].filter(Boolean);
    destination.replaceChildren(
      avatar(preview.inviter),
      el("span", { class: "grow" },
        el("b", { class: "auth-invite-line" }, `${preview.inviter.displayName} convidou você para ${preview.server.name}`),
        parts.length ? el("small", {}, parts.join(", ")) : null),
      el("span", { class: "auth-invite-ok" }, svg(icon("check", "sm"))),
    );
    destination.className = "small auth-invite-card";
  };
  async function previewDestination(version = ++previewVersion): Promise<void> {
    const value = code.value.trim();
    options.onInviteDestination?.(null, null, null);
    clearDestination(value ? "Conferindo o convite…" : idleDestination);
    if (!value) return;
    try {
      const preview = await client.previewInvite(value);
      if (version !== previewVersion || options.signal?.aborted) return;
      lastPreview = preview;
      options.onInviteDestination?.(preview.server?.name ?? null, preview.channel?.name ?? null, preview.inviter.displayName);
      showPreview(preview);
    } catch (error) {
      if (version === previewVersion && !options.signal?.aborted) {
        clearDestination(`${errorText(error)} Confira o convite ou peça um novo link a quem convidou.`);
      }
    }
  }
  // A prévia sai enquanto a pessoa cola ou digita, sem esperar o campo perder o foco.
  code.addEventListener("input", () => {
    const version = ++previewVersion;
    clearTimeout(previewTimer);
    options.onInviteDestination?.(null, null, null);
    clearDestination(code.value.trim() ? "Conferindo o convite…" : idleDestination);
    previewTimer = window.setTimeout(() => { void previewDestination(version); }, 400);
  });
  options.signal?.addEventListener("abort", () => clearTimeout(previewTimer), { once: true });
  void previewDestination();
  let firstUser = false;
  const altIntro = el("p", { class: "muted auth-alt-intro" });
  const updateAltIntro = (value: "invite" | "account"): void => {
    altIntro.textContent = value === "account" ? "Use o nome de usuário e a senha da sua conta."
      : firstUser ? "Você é a primeira pessoa deste servidor do madscreen, então o convite não é necessário."
        : "Conta sem Discord precisa do convite de um amigo.";
  };
  const newPassword = passwordInput("ms-new-password");
  newPassword.input.autocomplete = "new-password";
  const passwordRule = el("p", { class: "small muted", textContent: "Pelo menos 8 caracteres." });
  describe(newPassword.input, passwordRule);
  const registerForm = el("form", { class: "stack", noValidate: true }, inviteBlock, field("Nome de usuário", username), usernameRule, newPassword.field, passwordRule, create);

  const loginUser = el("input", { class: "input", placeholder: "seunome", autocomplete: "username", spellcheck: false });
  const password = passwordInput("ms-password");
  password.input.autocomplete = "current-password";
  const loginErrorText = el("span");
  const loginError = el("p", { class: "auth-field-error", role: "alert", hidden: true }, svg(icon("info", "sm")), loginErrorText);
  const clearLoginError = (): void => {
    loginError.hidden = true;
    password.input.classList.remove("invalid");
    password.input.removeAttribute("aria-invalid");
  };
  const showLoginError = (text: string): void => {
    loginErrorText.textContent = text;
    loginError.hidden = false;
    password.input.classList.add("invalid");
    password.input.setAttribute("aria-invalid", "true");
  };
  loginUser.addEventListener("input", clearLoginError);
  password.input.addEventListener("input", clearLoginError);
  const lostKey = el("p", { class: "small muted", textContent: "Conta criada com chave de recuperação? Digite a chave no lugar da senha e depois troque por uma senha em Configurações." });
  describe(password.input, lostKey);
  const enter = el("button", { class: "btn primary block", type: "submit", textContent: "Entrar" });
  const loginForm = el("form", { class: "stack", noValidate: true, hidden: true }, field("Nome de usuário", loginUser), password.field, loginError, lostKey, enter);

  const mode = segmented<"invite" | "account">(
    [{ value: "invite", label: "Criar conta com convite" }, { value: "account", label: "Entrar com senha" }],
    "invite",
    (value) => {
      registerForm.hidden = value !== "invite";
      loginForm.hidden = value !== "account";
      root.classList.toggle("mode-account", value === "account");
      updateAltIntro(value);
      alerts.replaceChildren();
    },
  );
  mode.root.setAttribute("aria-label", "Como entrar sem Discord");
  const fallbackTitle = el("span", { class: "auth-fallback-title", textContent: "Entrar sem Discord" });
  const fallback = el("details", { class: "auth-fallback" },
    el("summary", {}, svg(icon("arrowLeft", "sm")), el("span", { class: "auth-fallback-prompt" }, "Prefere não usar Discord? "), fallbackTitle),
    el("div", { class: "stack auth-alt" }, altIntro, mode.root, registerForm, loginForm));
  const orDivider = el("div", { class: "auth-or", ariaHidden: "true" }, "ou");
  const oauthGroup = el("div", { class: "stack tight auth-oauth" }, discord, google, why, hint);
  // A ordem do DOM acompanha a ordem visual: o Tab percorre a tela de cima para baixo.
  const arrange = (): void => {
    // Sem Discord o convite é obrigatório (exceto para a primeira conta); com Discord ele é opcional.
    codeField.querySelector("label")!.textContent = firstUser ? "Código de convite (opcional: você é o primeiro)"
      : fallback.open ? "Convite" : "Convite de um amigo (opcional)";
    root.classList.toggle("alternative", fallback.open);
    discord.classList.toggle("primary", !fallback.open);
    why.hidden = fallback.open;
    orDivider.hidden = fallback.open;
    if (fallback.open) {
      registerForm.prepend(inviteBlock);
      root.replaceChildren(heading, fallback, oauthGroup, orDivider, alerts);
    } else {
      root.replaceChildren(heading, inviteBlock, oauthGroup, orDivider, fallback, alerts);
    }
    if (lastPreview) showPreview(lastPreview);
  };
  fallback.addEventListener("toggle", arrange);
  updateAltIntro("invite");

  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (code.value.trim()) {
      try { if (!await confirmInvite(await client.previewInvite(code.value))) return; }
      catch (error) { say("error", errorText(error)); return; }
    }
    if (options.signal?.aborted) return;
    abort?.abort();
    clearPkce();
    create.disabled = true;
    const operation = new AbortController();
    abort = operation;
    client.register(username.value, newPassword.input.value, code.value, undefined, operation.signal)
      .then(() => { if (!options.signal?.aborted) options.onLoggedIn(); })
      .catch((error: unknown) => say("error", errorText(error)))
      .finally(() => { create.disabled = false; });
  });
  loginForm.addEventListener("submit", (event) => {
    event.preventDefault();
    abort?.abort();
    clearPkce();
    enter.disabled = true;
    try { rememberInvite(code.value, client.base); } catch (error) { say("error", errorText(error)); enter.disabled = false; return; }
    const operation = new AbortController();
    abort = operation;
    client.login(loginUser.value, password.input.value, operation.signal)
      .then(() => { if (!options.signal?.aborted) options.onLoggedIn(); })
      .catch((error: unknown) => {
        const message = errorText(error);
        showLoginError(/conferem|inválid|credenc|senha|401|unauthor/i.test(message)
          ? "Nome ou senha não conferem. Confira e tente de novo." : message);
      })
      .finally(() => { enter.disabled = false; });
  });

  client.providers().then((providers) => {
    discord.disabled = !providers.discord;
    google.hidden = !providers.google;
    google.disabled = !providers.google;
    fallback.open = !providers.discord;
    if (!providers.discord) {
      hint.hidden = false;
      hint.textContent = !providers.discord && !providers.google
        ? "O login com Discord e Google ainda não foi configurado neste servidor. Use um convite de amigo abaixo."
        : `O login com ${providers.discord ? "Google" : "Discord"} ainda não foi configurado.`;
    }
    if (providers.firstUser) {
      firstUser = true;
      updateAltIntro("invite");
      arrange();
    }
  }).catch(() => { fallback.open = true; say("error", "Não foi possível consultar as opções de entrada. Confira sua conexão e tente entrar novamente."); });

  const pending = savedPkce();
  if (pending) queueMicrotask(() => void resume(pending));

  const heading = el("div", { class: "stack tight" },
    el("h2", {}, "Entrar no madscreen"),
    el("p", { class: "muted auth-lead", textContent: "Use o convite que um amigo mandou. Sem convite, você cria um servidor depois de entrar." }));
  const root = el("div", { class: "stack loose fade-in auth-flow" });
  arrange();
  return root;
}

// ---- Amigos ------------------------------------------------------------------------------------

export interface FriendsPanel {
  root: HTMLElement;
  update(snapshot: Snapshot): void;
  setConnected(connected: boolean): void;
  dispose(): void;
}

export function createFriends(client: MadClient, handlers: { onWatch(friend: FriendView): void; onShare?(friend: FriendView): void; onSnapshot?(snapshot: Snapshot): void }): FriendsPanel {
  const alerts = el("div", { class: "stack tight" });
  const say = (kind: "error" | "info" | "ok", text: string): void => alerts.replaceChildren(banner(kind, text));
  const lists = el("div", { class: "stack loose" });
  const status = el("span", { class: "small faint friends-status", role: "status", textContent: "Conectando…" });
  let current: Snapshot | null = null;
  let fingerprint = "";
  let disposed = false;
  let ageTimer: ReturnType<typeof setInterval> | undefined;
  const liveTimes = new Map<HTMLElement, number>();
  let selectedId = "";
  let filter = "all";
  const search = el("input", { class: "input", type: "search", placeholder: "Buscar amigo", ariaLabel: "Buscar amigo" });
  search.addEventListener("input", () => { fingerprint = ""; if (current) update(current); });
  const filters = segmented<"all" | "online" | "pending">([{ value: "all", label: "Todos" }, { value: "online", label: "Online" }, { value: "pending", label: "Pendentes" }], "all", value => { filter = value; fingerprint = ""; if (current) update(current); });
  const profile = el("section", { class: "card stack", ariaLabel: "Amigo selecionado" });
  const apply = (next: Snapshot): void => { update(next); handlers.onSnapshot?.(next); };

  function refreshAges(): void {
    if (document.hidden || root.closest("[hidden]")) return;
    for (const [label, since] of liveTimes) {
      const text = ago(since);
      if (label.textContent !== text) label.textContent = text;
    }
  }

  const usernameInput = el("input", { class: "input", id: nextFieldId(), placeholder: "Nome de usuário", spellcheck: false, maxLength: 21, required: true });
  const addButton = el("button", { class: "btn", type: "submit" }, svg(icon("userPlus", "sm")), "Adicionar");
  const addForm = el("form", { class: "friends-add" },
    el("label", { htmlFor: usernameInput.id, class: "friends-label", textContent: "Adicionar amigo" }),
    el("p", { class: "small muted", textContent: "Envie um pedido pelo nome de usuário." }),
    el("div", { class: "friends-add-controls" }, usernameInput, addButton));
  addForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!usernameInput.value.trim()) return;
    addButton.disabled = true;
    client.requestFriend(usernameInput.value)
      .then((snapshot) => { usernameInput.value = ""; apply(snapshot); say("ok", "Pedido enviado."); })
      .catch((error: unknown) => say("error", errorText(error)))
      .finally(() => { addButton.disabled = false; });
  });

  const inviteButton = el("button", { class: "btn primary", type: "button" }, svg(icon("link", "sm")), "Copiar link de convite");
  inviteButton.addEventListener("click", () => {
    inviteButton.disabled = true;
    client.createInvite()
      .then(async (invite) => {
        const copied = await copyText(invite.link);
        say("ok", copied ? `Convite pessoal copiado: um destinatário, sete dias. Código: ${invite.code}` : `Envie este convite pessoal: ${invite.link}`);
      })
      .catch((error: unknown) => say("error", errorText(error)))
      .finally(() => { inviteButton.disabled = false; });
  });

  let invitationDialog: HTMLDialogElement | null = null;
  const answering = new Set<string>();
  function chooseInviteServer(friend: FriendView): void {
    if (!current?.servers?.length || invitationDialog) return;
    const direct = current.serverInvites !== undefined;
    const title = el("h2", { id: nextFieldId(), textContent: `Convidar ${friend.displayName} para um servidor` });
    const details = el("p", { class: "small muted", textContent: direct
      ? `@${friend.username} pode aceitar em Amigos por até 7 dias.`
      : "O envio direto ainda não está disponível. Copie um link de uso único e envie ao seu amigo." });
    const choices = el("div", { class: "list friend-server-choices" });
    const notice = el("div", { role: "status" });
    const close = el("button", { type: "button", class: "btn", textContent: "Fechar" });
    const dialog = el("dialog", { class: "server-dialog friend-invite-dialog" },
      el("div", { class: "stack" }, title, details, choices, notice, el("div", { class: "row" }, close)));
    dialog.setAttribute("aria-labelledby", title.id);
    invitationDialog = dialog;
    close.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => { dialog.remove(); invitationDialog = null; }, { once: true });
    let sending = false;
    for (const server of current.servers) {
      const joined = server.members.some(member => member.id === friend.id);
      const sent = current.serverInvites?.some(i => !i.incoming && i.friendId === friend.id && i.serverId === server.id && i.expiresAt * 1000 > Date.now());
      const label = joined ? "Já é membro" : sent ? "Enviado" : direct ? "Convidar" : "Copiar link";
      const send = el("button", { type: "button", class: "btn sm", textContent: label, disabled: joined || sent,
        ariaLabel: `${label} · ${server.name}` });
      const mark = el("span", { class: "friend-server-mark", textContent: initials(server.name), ariaHidden: "true" });
      setTint(mark, server.id);
      choices.append(el("div", { class: "list-row" }, mark,
        el("strong", { class: "grow name", textContent: server.name, title: server.name }), send));
      send.addEventListener("click", async () => {
        if (sending) return;
        sending = true;
        send.disabled = true;
        send.textContent = direct ? "Enviando…" : "Gerando…";
        notice.replaceChildren();
        try {
          if (direct) {
            const next = await client.inviteFriend(friend.id, server.id);
            if (disposed) return;
            apply(next);
            say("ok", `Convite para ${server.name} enviado a ${friend.displayName}.`);
            dialog.close();
          } else {
            const invite = await client.createInvite(server.id, undefined, { maxUses: 1 });
            if (disposed || !dialog.open) return;
            const copied = await copyText(invite.link);
            notice.replaceChildren(banner("ok", copied ? "Link copiado. Envie ao seu amigo." : invite.link));
            send.textContent = "Link criado";
          }
        } catch (error) {
          send.disabled = false;
          send.textContent = label;
          if (dialog.open) notice.replaceChildren(banner("error", errorText(error)));
          else if (!disposed) say("error", errorText(error));
        } finally { sending = false; }
      });
    }
    document.body.append(dialog);
    dialog.showModal();
  }

  function inviteRow(invite: FriendServerInvite, friend: FriendView): HTMLElement {
    const row = el("div", { class: "list-row friend-invitation" }, avatar(friend),
      el("div", { class: "grow" }, el("div", { class: "name", textContent: invite.serverName, title: invite.serverName }),
        el("div", { class: "sub", textContent: invite.incoming ? `Convite de ${friend.displayName}` : `Enviado a ${friend.displayName}` })));
    const respond = (label: string, action: "accept" | "decline" | "cancel") => {
      const button = el("button", { type: "button", class: "btn sm" + (action === "accept" ? " primary" : ""),
        textContent: label, ariaLabel: `${label} · ${invite.serverName}`, disabled: answering.has(invite.id) });
      button.addEventListener("click", async () => {
        if (answering.has(invite.id)) return;
        answering.add(invite.id);
        for (const control of row.querySelectorAll("button")) control.disabled = true;
        try {
          const next = await client.answerServerInvite(invite.id, action);
          if (disposed) return;
          apply(next);
          if (action !== "accept") say("ok", action === "decline" ? "Convite recusado." : "Convite cancelado.");
        } catch (error) {
          if (!disposed) say("error", errorText(error));
        } finally {
          answering.delete(invite.id);
          if (current?.serverInvites?.some(item => item.id === invite.id)) { fingerprint = ""; update(current); }
        }
      });
      row.append(button);
    };
    if (invite.incoming) { respond("Recusar", "decline"); respond("Entrar", "accept"); }
    else respond("Cancelar", "cancel");
    return row;
  }

  function friendRow(friend: FriendView): HTMLElement {
    const live = friend.live;
    const name = el("div", { class: "row nowrap tight-row" }, el("span", { class: "name", textContent: friend.displayName }), live ? el("span", { class: "badge live", textContent: "Ao vivo" }) : null);
    const age = el("span", { textContent: live ? ago(live.since) : "" });
    if (live) liveTimes.set(age, live.since);
    const sub = live
      ? el("div", { class: "sub" }, `@${friend.username}, `, age, `, ${live.viewers} assistindo`)
      : el("div", { class: "sub", textContent: `@${friend.username}, ${friend.online ? "online" : "offline"}` });
    if (live?.destination?.kind === "direct") sub.prepend(`${friend.displayName} está compartilhando com você, `);
    const row = el("div", { class: "list-row" }, avatar(friend, friend.online), el("div", { class: "grow" }, name, sub));
    const choose = el("button", { class: "btn ghost sm", type: "button", textContent: "Abrir", ariaLabel: `Abrir perfil de ${friend.displayName}` });
    choose.addEventListener("click", () => { selectedId = friend.id; fingerprint = ""; if (current) update(current); });
    row.append(choose);
    if (current?.servers?.length) {
      const invite = el("button", { class: "btn sm friend-invite", type: "button", title: "Convidar para servidor",
        ariaLabel: `Convidar ${friend.displayName} para um servidor` }, svg(icon("userPlus", "sm")), "Convidar");
      invite.addEventListener("click", () => chooseInviteServer(friend));
      row.append(invite);
    }
    if (live) {
      const watch = el("button", { class: "btn primary sm", type: "button" }, svg(icon("play", "sm")), "Assistir");
      watch.addEventListener("click", () => handlers.onWatch(friend));
      row.append(watch);
      const session = current?.directSessions?.find(item => item.peerId === friend.id);
      if (live.destination?.kind === "direct" && session && !session.declined) {
        const decline = el("button", { class: "btn sm", textContent: "Agora não", type: "button" });
        decline.addEventListener("click", () => { void client.declineDirect(session.id).then(() => client.friends()).then(apply).catch(error => say("error", errorText(error))); });
        row.append(decline);
      }
    }
    const remove = el("button", { class: "btn ghost sm row-remove", type: "button", title: "Remover amigo", ariaLabel: `Remover ${friend.displayName}` }, svg(icon("x", "sm")));
    remove.addEventListener("click", () => {
      if (!confirm(`Remover ${friend.displayName} dos amigos?`)) return;
      client.removeFriend(friend.id).then(apply).catch((error: unknown) => say("error", errorText(error)));
    });
    row.append(remove);
    return row;
  }

  function requestRow(user: UserView, incoming: boolean): HTMLElement {
    const row = el("div", { class: "list-row" }, avatar(user), el("div", { class: "grow" }, el("div", { class: "name", textContent: user.displayName }), el("div", { class: "sub", textContent: `@${user.username}${incoming ? " quer ser seu amigo" : ", pedido enviado"}` })));
    if (incoming) {
      const accept = el("button", { class: "btn primary sm", type: "button", textContent: "Aceitar" });
      const decline = el("button", { class: "btn sm", type: "button", textContent: "Recusar" });
      accept.addEventListener("click", () => { client.acceptFriend(user.id).then(apply).catch((e: unknown) => say("error", errorText(e))); });
      decline.addEventListener("click", () => { client.declineFriend(user.id).then(apply).catch((e: unknown) => say("error", errorText(e))); });
      row.append(decline, accept);
    } else {
      const cancel = el("button", { class: "btn ghost sm", type: "button", textContent: "Cancelar" });
      cancel.addEventListener("click", () => { client.removeFriend(user.id).then(apply).catch((e: unknown) => say("error", errorText(e))); });
      row.append(cancel);
    }
    return row;
  }

  function section(title: string, count: number | null, rows: HTMLElement[], empty?: string): HTMLElement | null {
    if (!rows.length && !empty) return null;
    return el(
      "section",
      {},
      el("div", { class: "section-title" }, el("span", { class: "eyebrow", textContent: title }), count === null ? null : el("span", { class: "small faint", textContent: String(count) })),
      rows.length ? el("div", { class: "list" }, ...rows) : el("div", { class: "list" }, el("div", { class: "list-empty", textContent: empty })),
    );
  }

  function update(snapshot: Snapshot): void {
    if (disposed) return;
    current = snapshot;
    const nextFingerprint = JSON.stringify([snapshot.friends, snapshot.incoming, snapshot.outgoing, snapshot.directSessions, snapshot.serverInvites, !!snapshot.servers?.length, selectedId, filter, search.value]);
    if (fingerprint === nextFingerprint) {
      refreshAges();
      return;
    }
    fingerprint = nextFingerprint;
    liveTimes.clear();
    const matches = snapshot.friends.filter(friend => `${friend.displayName} ${friend.username}`.toLowerCase().includes(search.value.toLowerCase()));
    const live = matches.filter(friend => friend.live && filter !== "pending");
    const online = matches.filter(friend => !friend.live && friend.online && filter !== "pending");
    const offline = matches.filter(friend => !friend.live && !friend.online && filter === "all");
    const received: HTMLElement[] = [], sent: HTMLElement[] = [];
    if (filter !== "online") {
      const peers = new Map(matches.map(friend => [friend.id, friend]));
      for (const invite of snapshot.serverInvites ?? []) {
        const peer = peers.get(invite.friendId);
        if (peer && invite.expiresAt * 1000 > Date.now()) (invite.incoming ? received : sent).push(inviteRow(invite, peer));
      }
    }
    const blocks = [
      section("Convites de servidor", received.length, received),
      filter !== "online" ? section("Pedidos recebidos", snapshot.incoming.length, snapshot.incoming.map((user) => requestRow(user, true))) : null,
      section("Ao vivo agora", live.length, live.map(friendRow)),
      section("Online", online.length, online.map(friendRow), snapshot.friends.length ? undefined : "Você ainda não tem amigos. Adicione por nome de usuário ou envie um link de convite."),
      section("Offline", offline.length, offline.map(friendRow)),
      section("Convites de servidor enviados", sent.length, sent),
      filter !== "online" ? section("Pedidos enviados", snapshot.outgoing.length, snapshot.outgoing.map((user) => requestRow(user, false))) : null,
    ];
    const visibleBlocks = blocks.filter((block): block is HTMLElement => block !== null);
    if (!snapshot.friends.length && !snapshot.incoming.length && !snapshot.outgoing.length) {
      lists.replaceChildren(el("div", { class: "friends-empty" }, svg(icon("users")),
        el("h2", { textContent: "Nenhum amigo adicionado" }),
        el("p", { class: "muted", textContent: "Adicione pelo nome de usuário ou envie um link de convite." })));
    } else if (!visibleBlocks.length) {
      lists.replaceChildren(el("div", { class: "friends-empty" }, svg(icon("users")),
        el("h2", { textContent: search.value ? "Nenhum amigo encontrado" : filter === "pending" ? "Nenhum pedido pendente" : "Nenhum amigo online" }),
        el("p", { class: "muted", textContent: search.value ? "Tente buscar por outro nome." : "Escolha Todos para ver sua lista de amigos." })));
    } else lists.replaceChildren(...visibleBlocks);
    const selected = snapshot.friends.find(friend => friend.id === (snapshot.inviter ?? selectedId)) ?? snapshot.friends[0];
    profile.replaceChildren();
    profile.hidden = !selected;
    if (selected) {
      selectedId = selected.id;
      const session = snapshot.directSessions?.find(item => item.peerId === selected.id);
      const share = handlers.onShare ? el("button", { class: "btn primary", type: "button", textContent: `Compartilhar com ${selected.displayName}`, disabled: !selected.online || !!session?.reconnecting }) : null;
      share?.addEventListener("click", () => handlers.onShare?.(selected));
      profile.append(avatar(selected, selected.online), el("h2", { textContent: selected.displayName }), el("p", { textContent: session?.reconnecting ? "Reconectando… A sessão encerra após 30 segundos sem retorno." : selected.online ? "Online" : "Offline, aguarde seu amigo voltar para compartilhar." }), el("p", { class: "small muted", textContent: "Compartilhamento privado. Visível somente para vocês." }));
      if (share) profile.append(share);
      if (snapshot.servers?.length) {
        const invite = el("button", { class: "btn", type: "button" }, svg(icon("userPlus", "sm")), "Convidar para servidor");
        invite.addEventListener("click", () => chooseInviteServer(selected));
        profile.append(invite);
      }
      if (session) {
        const end = el("button", { class: "btn", type: "button", textContent: "Encerrar sessão privada" });
        end.addEventListener("click", () => { void client.endDirect(session.id).then(() => client.friends()).then(apply).catch(error => say("error", errorText(error))); });
        profile.append(end);
      }
    }
    if (live.length && ageTimer === undefined) ageTimer = setInterval(refreshAges, 30_000);
    if (!live.length) {
      clearInterval(ageTimer);
      ageTimer = undefined;
    }
  }

  const inviteManager = createInviteManager(client);
  inviteManager.querySelector("summary")?.prepend(svg(icon("chevronDown", "sm")));
  // Só aparece enquanto conecta ou reconecta; conectado é o estado normal e não precisa de aviso.
  const statusRow = el("div", { class: "friends-panel-status" }, status);
  const root = el(
    "div",
    { class: "friends-panel" },
    statusRow,
    el("div", { class: "friends-actions" }, addForm,
      el("section", { class: "friends-invite" },
        el("h2", { class: "friends-label", textContent: "Convite pessoal" }),
        el("p", { class: "small muted", textContent: "Envie um link para adicionar alguém aos amigos." }),
        inviteButton, el("div", { class: "friends-invite-manager" }, inviteManager))),
    el("div", { class: "friends-toolbar" }, filters.root, el("div", { class: "friends-search" }, svg(icon("search", "sm")), search)),
    alerts,
    el("div", { class: "friends-space" }, lists, profile),
  );
  return {
    root,
    update,
    setConnected(connected) {
      if (disposed) return;
      status.textContent = connected ? "" : "Reconectando…";
      statusRow.hidden = connected;
      if (connected && current) update(current);
    },
    dispose() {
      disposed = true;
      invitationDialog?.close();
      clearInterval(ageTimer);
      liveTimes.clear();
    },
  };
}

// ---- Assistir ----------------------------------------------------------------------------------

type WatchedFriend = Pick<FriendView, "username" | "displayName"> & Partial<Pick<FriendView, "id" | "avatar" | "live">>;

export interface WatchPanel {
  getDiagnostics(): ReturnType<WatchSession["getDiagnostics"]> | null;
  root: HTMLElement;
  /** Parte desta live na mistura de duas (0 a 1); null fora da mistura usa só o volume individual. */
  setMix(gain: number | null): void;
  watch(friend: WatchedFriend): void;
  stop(): void;
  dispose(): void;
}

const STATE_TEXT: Record<WatchState, string> = {
  connecting: "Conectando à transmissão…",
  waiting: "Aguardando o amigo iniciar a transmissão",
  playing: "",
  ended: "A transmissão terminou",
  error: "Não foi possível assistir",
  stopped: "Selecione um amigo ao vivo para assistir",
  "unsupported-codec": "Seu navegador não reproduz AV1",
};

interface ImmersiveWatch {
  channel(): ServerChannel | undefined;
  add(friend: FriendView): void;
}

export interface WatchOptions {
  popout?(stage: HTMLElement, title: string, onReturn?: () => void): Promise<{ close(): void }>;
  keyboardActive?(): boolean;
  /** Ajuda compartilhada pelo layout, sem redimensionar os vídeos. */
  helpHost?: HTMLElement;
  /** Avisa o layout que esta ajuda passou a ocupar o `helpHost`. */
  onHelpShown?(): void;
  /** O app Tauri leva a janela inteira para tela cheia; no navegador usa a Fullscreen API. */
  toggleFullscreen?(stage: HTMLElement): Promise<void>;
  exitNativeFullscreen?(stage: HTMLElement): Promise<void>;
  onLeave?(): void;
  /** Prévia local: nunca assina áudio nem permite liberar o som. */
  preview?: boolean;
  /** Espera após "ended" antes de sair sozinho; uma nova geração dentro dela reconecta. */
  endedLeaveMs?: number;
  /** Chip de som da mistura: "Ouvir esta" (parte zero) ou abrir a Mistura do som. */
  onMixChip?(silent: boolean): void;
  /** Avisa o layout que o cartão de imagem pausada deste painel ficou ativo. */
  onVideoPaused?(paused: boolean): void;
  /** Lives que podem ser abertas no lugar desta quando ela termina. */
  choices?(): FriendView[];
  /** O layout troca a live encerrada por outra na mesma tela. */
  onWatchOther?(friend: FriendView): void;
}

const AUDIO_KEY = "ms.audio";

interface AudioPref {
  volume: number;
  muted: boolean;
  lastVolume?: number;
}

function loadAudioPref(key: string): AudioPref {
  try {
    // Migra a preferência global antiga ao salvar a primeira escolha por transmissão.
    const value = JSON.parse(localStorage.getItem(key) ?? localStorage.getItem(AUDIO_KEY) ?? "null") as Partial<AudioPref> | null;
    if (value && typeof value.volume === "number" && Number.isFinite(value.volume) && typeof value.muted === "boolean") {
      return { volume: Math.min(1, Math.max(0, value.volume)), muted: value.muted,
        lastVolume: typeof value.lastVolume === "number" && Number.isFinite(value.lastVolume) && value.lastVolume > 0 && value.lastVolume <= 1 ? value.lastVolume : value.volume > 0 ? Math.min(1, value.volume) : 0.8 };
    }
  } catch {
    // Preferência corrompida: usa o padrão.
  }
  return { volume: 0.8, muted: false };
}

/** O navegador só libera som automático depois de uma interação do usuário com a página. */
/** Linha de qualidade dos detalhes técnicos; null aparece como "indisponível", nunca 0. */
export function formatVideoQuality(q: VideoQuality | undefined): string {
  if (!q || q.windowSeconds === null) return "Qualidade: aguardando amostras.";
  const n = (value: number | null, digits = 1) => value === null ? "indisponível" : value.toFixed(digits).replace(".", ",");
  return `Qualidade (últimos ${Math.round(q.windowSeconds)} s): QP médio ${q.qpAverage === null ? "indisponível (o decodificador por hardware não informa; veja o diagnóstico de quem transmite)" : n(q.qpAverage)}, keyframes ${n(q.keyframesPerMinute)}/min, PLI ${n(q.pliPerMinute)}/min, NACK ${n(q.nackPerMinute)}/min, ${q.codec ?? "codec indisponível"}, decoder ${q.decoder ?? "indisponível"}`;
}

/** Sistema e WebView do diagnóstico copiado. A sessão gráfica (Wayland/X11) não é visível para a página. */
function environment(): { system: string; webview: string; userAgent: string } {
  const userAgent = navigator.userAgent;
  const linux = /Linux/.test(userAgent);
  const edge = /Edg\/([\d.]+)/.exec(userAgent)?.[1];
  return {
    system: /Windows/.test(userAgent) ? "Windows" : linux ? "Linux" : /Mac OS X/.test(userAgent) ? "macOS" : "outro",
    webview: !(window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ ? "navegador" : edge ? `WebView2 ${edge}` : linux ? "WebKitGTK" : "WebKit",
    userAgent,
  };
}

function soundAllowed(): boolean {
  return navigator.userActivation?.hasBeenActive ?? true;
}

export function createWatchPanel(client: MadClient, options: WatchOptions & { immersive?: ImmersiveWatch; onExpand?(): void } = {}) {
  let detached: { close(): void } | null = null;
  let detachGeneration = 0;
  let session: WatchSession | null = null;
  let audioPresent = false;
  let audioKey = AUDIO_KEY;
  let audioPref = loadAudioPref(audioKey);
  let selfView = options.preview === true;
  let autoplayBlocked = false;
  let playAttempt = 0;
  let mixGain: number | null = null;
  let hasPlayed = false;
  let previousState: WatchState = "stopped";
  let wasReconnecting = false;
  let displayName = "transmissão";
  let watchingUser = "";
  let watchingUserId: string | null = null;
  let watchingFriend: WatchedFriend | null = null;
  let liveTitle: string | null | undefined;
  let reconnectSince: number | undefined;
  let reconnectTimer: ReturnType<typeof setInterval> | undefined;
  let offeredOther: FriendView | null = null;
  let hasEndedFrame = false;
  let immersive = false;
  let applied = false;
  let compact = false;
  let split = false;
  let paused = false;
  let watchingUltra = false;
  let liveSince: number | undefined;
  let announcedQuality = "";
  let clock: ReturnType<typeof setInterval> | undefined;
  let endedAt: number | undefined;
  let channelName: string | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let idleDelay = 0;
  const audioStatus = el("span", { class: "small faint", textContent: "Sem áudio" });
  const video = el("video", { autoplay: true, muted: true, playsInline: true });
  video.setAttribute("aria-label", "Tela compartilhada");
  video.disablePictureInPicture = true;
  const message = el("div", { class: "placeholder" }, svg(icon("monitor")), el("span", { textContent: STATE_TEXT.stopped }));
  const announcement = el("div", { class: "sr-only", role: "status", ariaLive: "polite" });
  const fullscreen = el("button", { class: "btn player-fullscreen", type: "button" });
  const diagnostic = el("button", { class: "btn primary", type: "button", title: "Copie logo após uma travadinha para registrar os últimos segundos.", disabled: true });
  const diagnosticLabel = (text: string): void => diagnostic.replaceChildren(svg(icon("clipboard", "sm")), text);
  diagnosticLabel("Copiar diagnóstico");
  // Estado em palavra; o ponto só reforça a frase.
  const health = el("p", { class: "watch-health" });
  const setHealth = (ok: boolean, text: string): void => { health.dataset.state = ok ? "online" : "warn"; health.textContent = text; };
  let frozenSince: Date | null = null;
  const value = (): HTMLElement => el("dd", { class: "watch-value", textContent: "—" });
  const withUnit = (node: HTMLElement, amount: string, unit: string): void =>
    node.replaceChildren(amount, el("span", { class: "watch-unit" }, ` ${unit}`));
  const resolutionValue = value(), framesValue = value(), receivedValue = value(), delayValue = value(), lostValue = value(), soundValue = value(), sourceValue = value();
  const sourceLabel = el("dt", { textContent: "Fonte" });
  sourceLabel.hidden = sourceValue.hidden = true;
  const compositionValue = value(), nackValue = value();
  const statValues = [resolutionValue, framesValue, compositionValue, receivedValue, delayValue, lostValue, nackValue];
  let staleTimer: ReturnType<typeof setTimeout> | undefined;
  const resetMetrics = (): void => {
    clearTimeout(staleTimer);
    quality.hidden = true;
    for (const dd of statValues) dd.textContent = "—";
  };
  const expireMetrics = (): void => {
    clearTimeout(staleTimer);
    staleTimer = setTimeout(() => {
      resetMetrics();
      if (!paused) setHealth(false, "Sem estatísticas recentes de vídeo");
    }, 3500);
  };
  delayValue.title = "Tempo de ida e volta da conexão (RTT)";
  const section = (title: string, ...content: HTMLElement[]): HTMLElement => el("section", {}, el("h3", { class: "eyebrow", textContent: title }), ...content);
  const rows = (...entries: [string, HTMLElement][]): HTMLElement => el("dl", {}, ...entries.flatMap(([label, dd]) => [el("dt", { textContent: label }), dd]));
  const tips = el("div", { class: "watch-tips" });
  const syncTips = (): void => tips.replaceChildren(
    el("p", {}, el("strong", { textContent: "Imagem travando" }), `Copie o diagnóstico após a travada. Quem transmite pode ajustar a resolução e a taxa de quadros.`),
    el("p", {}, el("strong", { textContent: "Sem som" }), mixGain !== null
      ? `Confira se esta é a live que você ouve (${watchKey("mix").toUpperCase()} troca) e o volume do sistema.`
      : "Confira se o som desta live está ligado e o volume do sistema."));
  const closeHelp = el("button", { class: "btn icon sm watch-help-close", type: "button" }, svg(icon("x", "sm")));
  const diagnostics = el("details", { class: "watch-diagnostics glass" },
    el("summary", { textContent: "Detalhes da live" }), closeHelp, health,
    // Só o miolo rola: Copiar diagnóstico continua à vista quando o painel é baixo (teatro em 900 px).
    el("div", { class: "watch-details-body" },
      section("Imagem", rows(["Resolução", resolutionValue], ["Decodificação", framesValue], ["Composição", compositionValue], ["Recebendo", receivedValue], ["RTT ao servidor", delayValue], ["Perdidos", lostValue], ["NACK no intervalo", nackValue])),
      section("Som", el("dl", {}, el("dt", { textContent: "Som" }), soundValue, sourceLabel, sourceValue)),
      section("Se algo der errado", tips)),
    el("div", { class: "watch-help-actions" }, diagnostic, el("p", { class: "small muted" }, "Copia só números e versões. Cole no chat de quem vai ajudar.")),
  );
  diagnostics.dataset.theme = videoTheme();
  const info = el("button", { class: "btn watch-info", type: "button", title: "Detalhes da live (I)" }, svg(icon("info")), el("span", { class: "control-label" }, "Detalhes"));
  info.setAttribute("aria-expanded", "false");
  const syncHelp = (): void => {
    info.setAttribute("aria-expanded", String(diagnostics.open));
    if (diagnostics.open) {
      const host = document.fullscreenElement === stage ? stage : options.helpHost;
      if (host) {
        const previous = diagnostics.parentElement;
        for (const other of host.querySelectorAll<HTMLDetailsElement>(".watch-diagnostics[open]")) {
          if (other !== diagnostics) other.open = false;
        }
        // Reanexar no mesmo lugar tiraria o foco do X quando o evento toggle chega depois do clique.
        if (previous !== host) host.append(diagnostics);
        if (previous === options.helpHost && previous !== host && !previous.querySelector(".watch-diagnostics[open]")) previous.hidden = true;
        if (host === options.helpHost) { host.hidden = false; options.onHelpShown?.(); }
      }
    } else {
      const host = diagnostics.parentElement;
      if (diagnostics.contains(document.activeElement)) info.focus();
      if (host && host !== panel.root) panel.root.append(diagnostics);
      if (host === options.helpHost && !host.querySelector(".watch-diagnostics[open]")) host.hidden = true;
    }
  };
  info.addEventListener("click", () => {
    diagnostics.open = !diagnostics.open;
    syncHelp();
    if (diagnostics.open) closeHelp.focus();
  });
  const dismissHelp = (): void => { diagnostics.open = false; syncHelp(); info.focus(); };
  closeHelp.addEventListener("click", dismissHelp);
  diagnostics.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismissHelp(); }
  });
  diagnostics.addEventListener("toggle", syncHelp);
  let diagnosticReset: ReturnType<typeof setTimeout> | undefined;
  const volume = el("input", { class: "volume", type: "range", min: "0", max: "100", step: "1", value: String(Math.round(audioPref.volume * 100)) });
  volume.setAttribute("aria-label", "Volume");
  const level = el("span", { class: "volume-value", ariaHidden: "true" });
  const mute = el("button", { class: "btn", type: "button" });
  const unlock = el("button", { class: "audio-unlock", type: "button", hidden: true }, svg(icon("volumeOff", "sm")), "Clique para ativar o som");
  const mixChip = el("button", { class: "btn sm watch-mix-chip", type: "button", hidden: true });
  mixChip.addEventListener("click", () => options.onMixChip?.(mixGain === 0));
  const qualityValue = el("span");
  const quality = el("span", { class: "watch-quality", hidden: true, title: "Resolução do vídeo" }, qualityValue);
  const alongside = el("button", { class: "btn watch-alongside", type: "button", title: "Assistir outra ao lado (L)", ariaLabel: "Assistir outra ao lado", ariaExpanded: "false" },
    svg(icon("columns")), el("span", { class: "control-label" }, "Assistir outra ao lado"));
  const pickerTitle = el("strong");
  const pickerList = el("div", { class: "stack tight" });
  const picker = el("div", { class: "watch-alongside-picker glass", role: "group", hidden: true },
    el("div", { class: "row between" }, pickerTitle, el("span", { class: "small muted" }, "até 2 lives")), pickerList,
    el("span", { class: "small muted" }, el("kbd", { class: "kbd" }, watchKey("alongside").toUpperCase()), " abre e fecha esta lista"));
  const fullscreenHint = el("kbd", { class: "kbd" }, watchKey("fullscreen").toUpperCase());
  const muteHint = el("kbd", { class: "kbd" }, watchKey("mute").toUpperCase());
  const shortcut = (key: HTMLElement, label: string): HTMLElement =>
    el("span", { class: "watch-shortcut" }, key, el("span", { class: "watch-shortcut-label" }, label));
  const shortcuts = el("span", { class: "watch-shortcuts", ariaHidden: "true" },
    shortcut(fullscreenHint, "tela cheia"), shortcut(muteHint, "som"),
    shortcut(el("kbd", { class: "kbd wide" }, "Esc"), "sair"));
  const controls = el("div", { class: "controls" },
    el("div", { class: "audio-ctl" }, mute, volume, level), el("span", { class: "watch-control-divider", ariaHidden: "true" }), quality, alongside, info, fullscreen);
  const stage = el("div", { class: "stage" }, video, message);
  // Imagem pausada confirmada pelo publicador: cobre o vídeo, sem capturar cliques nem tirar o foco.
  const pauseTitle = el("strong", { role: "status" });
  const pauseTime = el("span", { class: "watch-pause-time", hidden: true });
  const pauseCard = el("div", { class: "watch-pause", hidden: true },
    el("div", { class: "watch-pause-body" }, el("span", { class: "watch-pause-disc" }, svg(icon("eyeOff"))),
      pauseTitle, el("span", { class: "watch-pause-meta" }, el("span", {}, "A live continua"), pauseTime)));
  // Tela 20: o fim da live e a reconexão têm cartão próprio; o placeholder continua existindo para o modo compacto.
  const endedAvatar = el("span", { class: "watch-ended-avatar" });
  const endedTitle = el("strong", { class: "watch-ended-title" });
  const endedMeta = el("span", { class: "watch-ended-meta" });
  const endedBack = el("button", { class: "btn watch-ended-back", type: "button" });
  const endedOther = el("button", { class: "btn primary watch-ended-other", type: "button", hidden: true });
  const endedFrame = document.createElement("canvas");
  endedFrame.className = "watch-ended-frame";
  endedFrame.setAttribute("aria-hidden", "true");
  const endedPreview = el("img", { class: "watch-ended-frame", alt: "", ariaHidden: "true", hidden: true });
  const endedCard = el("div", { class: "watch-ended", hidden: true },
    endedFrame, endedPreview, el("span", { class: "watch-ended-shade" }),
    el("div", { class: "watch-ended-body" }, endedAvatar, endedTitle, endedMeta,
      el("div", { class: "watch-ended-actions" }, endedBack, endedOther)));
  const reconnectTitle = el("strong", { class: "watch-reconnecting-title" });
  const reconnectMeta = el("span", { class: "watch-reconnecting-meta" });
  const reconnectCard = el("div", { class: "watch-reconnecting-card", hidden: true },
    el("span", { class: "watch-reconnecting-loader" }, svg(icon("loaderCircle"))), reconnectTitle, reconnectMeta);
  const unsupportedTitle = el("strong", { tabIndex: -1, textContent: "Seu navegador não reproduz AV1" });
  const unsupportedMeta = el("span", { class: "watch-unsupported-meta" });
  const unsupportedBack = el("button", { class: "btn watch-unsupported-back", type: "button" });
  const unsupportedCard = el("div", { class: "watch-unsupported", hidden: true },
    el("div", { class: "watch-unsupported-body" },
      el("span", { class: "watch-unsupported-disc" }, svg(icon("videoOff"))),
      unsupportedTitle, unsupportedMeta, unsupportedBack));
  unsupportedBack.addEventListener("click", () => leave.click());
  stage.append(endedCard, reconnectCard, unsupportedCard);
  endedBack.addEventListener("click", () => leave.click());
  endedOther.addEventListener("click", () => {
    const other = offeredOther;
    if (!other) return;
    if (options.onWatchOther) options.onWatchOther(other);
    else panel.watch(other);
  });
  const stageFullscreen = (): boolean => stage.ownerDocument.fullscreenElement === stage || stage.hasAttribute("data-window-fs");
  const syncFullscreen = (): void => {
    const active = stageFullscreen();
    const label = active ? "Sair da tela cheia" : "Tela cheia";
    fullscreen.title = `${label} (${watchKey("fullscreen").toUpperCase()})`;
    fullscreen.ariaLabel = `${label}: ${displayName}`;
    fullscreen.replaceChildren(svg(icon(active ? "exitFullscreen" : "fullscreen")), el("span", { class: "control-label" }, label));
  };
  syncFullscreen();
  stage.addEventListener("fullscreenchange", () => { syncFullscreen(); syncHelp(); });
  const actionError = el("div", { class: "watch-action-error", role: "alert", hidden: true });
  stage.append(actionError);
  stage.dataset.theme = videoTheme();
  const title = el("h2", { textContent: "Assistir" });
  const badge = el("span", { class: "badge", hidden: true });
  const portrait = el("div", { class: "watch-portrait", ariaHidden: "true" });
  const metadata = el("span", { class: "watch-metadata" });
  const spectatorAvatars = el("span", { class: "watch-spectator-avatars", ariaHidden: "true" });
  const spectatorCount = el("span");
  const spectators = el("span", { class: "watch-spectators mono", hidden: true }, spectatorAvatars, spectatorCount);
  let spectatorKey = "";
  const compactTime = el("span", { class: "watch-compact-time mono", hidden: true });
  const ultraPill = el("span", { class: "ultra-pill", hidden: true }, svg(icon("sparkles", "sm")), "Ultra");
  const identity = el("div", { class: "watch-identity" }, title, metadata);
  const who = el("div", { class: "who" }, portrait, identity, badge, compactTime, ultraPill, audioStatus);
  const compactAvatar = el("div");
  const compactName = el("strong");
  const compactMeta = el("span", { class: "muted" });
  const compactBack = el("button", { class: "btn ghost sm", type: "button" }, "Voltar");
  const compactFooter = el("div", { class: "watch-compact-footer", hidden: true }, compactAvatar,
    el("div", {}, compactName, compactMeta), compactBack);
  const splitAvatar = el("div");
  const splitName = el("strong");
  const splitMeta = el("span", { class: "muted" });
  let splitAvatarKey = "";
  const splitViewersCount = el("span");
  const splitViewers = el("span", { class: "pill watch-split-viewers", hidden: true }, svg(icon("eye", "sm")), splitViewersCount);
  const splitExpand = el("button", { class: "btn sm watch-split-expand", type: "button", ariaLabel: "Tela cheia" }, svg(icon("expand", "sm")));
  const splitActions = el("div", { class: "row watch-split-actions" }, splitExpand);
  const splitFooter = el("div", { class: "watch-split-footer", hidden: true }, splitAvatar,
    el("div", { class: "watch-split-identity" }, splitName, splitMeta), splitActions);
  splitExpand.addEventListener("click", () => fullscreen.click());
  const compactExpand = el("button", { class: "btn watch-compact-action", type: "button", hidden: true,
    title: "Expandir", ariaLabel: "Expandir" }, svg(icon("expand")));
  const compactClose = el("button", { class: "btn watch-compact-action", type: "button", hidden: true,
    title: "Fechar player", ariaLabel: "Fechar player" }, svg(icon("x")));
  const compactMini = el("button", { class: "btn watch-compact-action", type: "button", hidden: true,
    title: "Mini-player", ariaLabel: "Mini-player" }, svg(icon("miniPlayer")));
  compactBack.addEventListener("click", () => options.onExpand?.());
  compactExpand.addEventListener("click", () => options.onExpand?.());
  compactClose.addEventListener("click", () => leave.click());
  compactMini.addEventListener("click", () => { void openMini(); });
  if (options.popout) controls.append(compactMini);
  if (options.onExpand) controls.append(compactExpand, compactClose);
  const playerTop = el("div", { class: "player-top" }, who, spectators);
  stage.append(pauseCard, playerTop, unlock, controls, picker, shortcuts);
  mixChip.setAttribute("data-main-window-only", "");
  info.setAttribute("data-main-window-only", "");
  let openingMini: Promise<boolean> | undefined;
  const openMini = (): Promise<boolean> => {
    if (openingMini) return openingMini;
    const open = options.popout;
    if (!open || !session || endedAt !== undefined) return Promise.resolve(false);
    if (stage.ownerDocument !== document) return Promise.resolve(true);
    const generation = ++detachGeneration;
    actionError.hidden = true;
    openingMini = (async () => {
      if (stage.hasAttribute("data-window-fs")) await options.exitNativeFullscreen?.(stage);
      if (generation !== detachGeneration || !session) return false;
      const handle = await open(stage, displayName, () => { if (compact) options.onExpand?.(); });
      if (generation !== detachGeneration || !session) {
        handle.close();
        return false;
      }
      detached = handle;
      return true;
    })().catch(error => {
      if (generation === detachGeneration) {
        setHealth(false, error instanceof Error ? error.message : "Não foi possível abrir o mini-player.");
        actionError.textContent = "Não foi possível abrir o mini-player. Tente novamente pelo botão Mini-player.";
        actionError.hidden = false;
      }
      return false;
    }).finally(() => {
      openingMini = undefined;
    });
    return openingMini;
  };
  const selfNotice = banner("info", "Sua própria transmissão fica sempre sem som para evitar eco.");
  selfNotice.hidden = true;

  const saveAudioPref = (): void => {
    if (selfView) return;
    try { localStorage.setItem(audioKey, JSON.stringify(audioPref)); } catch { /* armazenamento indisponível */ }
  };
  /** Aplica volume e mudo ao <video>; sem interação prévia o navegador exige manter mudo. */
  const applyAudio = (): void => {
    const allowed = soundAllowed();
    // A mistura multiplica o volume individual sem alterá-lo; parte zero equivale a fora da mistura.
    const outOfMix = mixGain === 0;
    const mutedForMe = Boolean(watchingUserId && isMutedForMe(watchingUserId));
    video.volume = audioPref.volume * (mixGain ?? 1);
    video.muted = selfView || mutedForMe || outOfMix || !audioPresent || audioPref.muted || !allowed || autoplayBlocked;
    unlock.hidden = selfView || mutedForMe || outOfMix || !audioPresent || audioPref.muted || audioPref.volume === 0 || (allowed && !autoplayBlocked);
    audioStatus.textContent = selfView ? "Prévia sem som" : !audioPresent ? "Sem faixa de áudio"
      : mutedForMe ? "Silenciado para você" : outOfMix ? "Fora da mistura" : audioPref.volume === 0 ? "Volume zero"
        : audioPref.muted ? "Silenciado" : !allowed || autoplayBlocked ? "Ative o som com um clique" : "Som ativo";
    const stream = video.srcObject instanceof MediaStream ? video.srcObject : null;
    const sampleRate = stream?.getAudioTracks()[0]?.getSettings().sampleRate;
    soundValue.textContent = audioStatus.textContent === "Som ativo"
      ? `ligado${sampleRate ? `, ${sampleRate / 1000} kHz` : ""}` : audioStatus.textContent.toLowerCase();
    mixChip.hidden = mixGain === null;
    if (mixGain !== null) {
      const share = Math.round(mixGain * 100);
      const chip = selfView || !audioPresent ? "Sem áudio" : outOfMix ? "Ouvir esta" : `Som ${share} %`;
      if (mixChip.textContent !== chip || Boolean(mixChip.querySelector("svg")) !== split) {
        if (split) mixChip.replaceChildren(svg(icon(outOfMix || selfView || !audioPresent ? "volumeOff" : "volume", "sm")), chip);
        else mixChip.textContent = chip;
      }
      mixChip.disabled = selfView || !audioPresent;
      mixChip.classList.toggle("louder", share > 50);
      mixChip.ariaLabel = mixChip.disabled ? `${displayName} sem áudio` : outOfMix ? `Ouvir só ${displayName}`
        : `Mistura do som: ${displayName} com ${share} %`;
    }
    const silent = mutedForMe || audioPref.muted || audioPref.volume === 0;
    const soundIcon = silent || !audioPresent || selfView ? "volumeOff" : "volume";
    // Não remova o alvo do pointerdown antes de o navegador entregar o click.
    if (mute.dataset.soundIcon !== soundIcon) {
      mute.dataset.soundIcon = soundIcon;
      mute.replaceChildren(svg(icon(soundIcon)));
    }
    mute.disabled = !audioPresent || selfView;
    volume.disabled = !audioPresent || selfView;
    const label = selfView ? "Sua própria transmissão fica sempre sem som" : !audioPresent ? "Esta transmissão não tem áudio" : silent ? "Ativar o som" : "Silenciar";
    mute.title = label;
    mute.setAttribute("aria-label", `${label}: ${displayName}`);
    volume.value = String(Math.round(audioPref.volume * 100));
    const percent = `${volume.value}%`;
    volume.style.setProperty("--volume-level", percent);
    volume.setAttribute("aria-valuetext", percent);
    level.textContent = volume.disabled ? "—" : percent;
    const attempt = ++playAttempt;
    if (!video.muted && video.srcObject) {
      // Desmutar sem gesto pode pausar o vídeo: volta a mudo em vez de travar a imagem.
      void video.play().catch(() => {
        if (attempt !== playAttempt) return;
        autoplayBlocked = true;
        applyAudio();
        void video.play().catch(() => undefined);
      });
    }
  };
  const offMuted = onMutedChange(userId => {
    if (watchingUserId && userId === watchingUserId) applyAudio();
  });
  const setAudioPresent = (present: boolean): void => {
    audioPresent = present;
    applyAudio();
  };
  mute.addEventListener("click", () => {
    if (selfView || !audioPresent) return;
    autoplayBlocked = false;
    if (watchingUserId && isMutedForMe(watchingUserId)) {
      setMutedForMe(watchingUserId, false);
      audioPref.muted = false;
      if (audioPref.volume === 0) audioPref.volume = audioPref.lastVolume ?? 0.8;
      saveAudioPref();
      applyAudio();
      return;
    }
    audioPref.muted = !(audioPref.muted || audioPref.volume === 0);
    if (!audioPref.muted && audioPref.volume === 0) audioPref.volume = audioPref.lastVolume ?? 0.8;
    saveAudioPref();
    applyAudio();
  });
  volume.addEventListener("input", () => {
    if (selfView || !audioPresent) return;
    autoplayBlocked = false;
    audioPref.volume = Number(volume.value) / 100;
    if (audioPref.volume > 0) {
      audioPref.lastVolume = audioPref.volume;
      if (watchingUserId && isMutedForMe(watchingUserId)) setMutedForMe(watchingUserId, false);
    }
    audioPref.muted = audioPref.volume === 0;
    saveAudioPref();
    applyAudio();
  });
  // A primeira interação libera o som que o navegador manteve mudo.
  const onInteract = (): void => {
    if (!audioPresent || selfView) return;
    autoplayBlocked = false;
    applyAudio();
  };
  document.addEventListener("pointerdown", onInteract, true);
  document.addEventListener("keydown", onInteract, true);
  unlock.addEventListener("click", onInteract);
  const leave = el("button", { class: "btn sm watch-leave", type: "button", textContent: "Sair", title: "Sair desta transmissão", hidden: true });
  playerTop.append(splitViewers, mixChip, leave);
  const revealControls = (): void => {
    if (!applied) return;
    stage.classList.remove("watch-idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      // Só some durante a reprodução; foco de teclado, ajuda ou seletor abertos mantêm os controles.
      if (panel.root.dataset.state === "playing" && !document.querySelector(".watch-immersive-stage :focus-visible, #titlebar :focus-visible")
        && !diagnostics.open && picker.hidden) {
        stage.classList.add("watch-idle");
      }
    }, idleDelay);
  };
  const positionPicker = (): void => {
    const button = alongside.getBoundingClientRect();
    // A lista do desenho fica 20 px à direita do centro do botão.
    const center = button.left + button.width / 2 - stage.getBoundingClientRect().left - stage.clientLeft + 20;
    const half = picker.offsetWidth / 2;
    const edge = Math.min(half + 16, stage.clientWidth / 2);
    picker.style.left = `${Math.min(stage.clientWidth - edge, Math.max(edge, center))}px`;
  };
  const pickerResize = options.immersive ? new ResizeObserver(positionPicker) : null;
  const closePicker = (restoreFocus: boolean): void => {
    if (picker.hidden) return;
    pickerResize?.disconnect();
    picker.hidden = true;
    alongside.ariaExpanded = "false";
    if (restoreFocus) alongside.focus();
    revealControls();
  };
  const choices = () => options.immersive?.channel()?.live.filter(friend => friend.username.toLowerCase() !== watchingUser) ?? [];
  const togglePicker = (): void => {
    if (!applied || !options.immersive) return;
    if (!picker.hidden) return closePicker(true);
    picker.querySelector("kbd")!.textContent = watchKey("alongside").toUpperCase();
    pickerTitle.textContent = `Abrir ao lado de ${displayName}`;
    picker.ariaLabel = pickerTitle.textContent;
    const candidates = choices();
    pickerList.replaceChildren(...(candidates.length ? candidates.map(friend => {
      const meta = friend.live ? [friend.live.title, friend.live.viewers ? `${friend.live.viewers} assistindo` : "ninguém ainda"].filter(Boolean).join(", ") : "";
      const thumb = el("span", { class: "watch-alongside-thumb-wrap" },
        friend.live?.preview ? el("img", { class: "watch-alongside-thumb", src: friend.live.preview, alt: "" }) : avatar(friend),
        el("span", { class: "watch-alongside-live", ariaHidden: "true" }));
      const button = el("button", { class: "btn watch-alongside-choice", type: "button" }, thumb,
        el("span", { class: "watch-alongside-text grow" },
          el("b", { class: "watch-alongside-name" }, friend.displayName), el("span", { class: "watch-alongside-meta" }, meta)),
        svg(icon("columns", "sm")));
      button.addEventListener("click", () => {
        const current = choices().find(item => item.id === friend.id);
        if (current) {
          closePicker(true);
          options.immersive?.add(current);
        } else {
          button.replaceWith(el("p", { role: "status", class: "small" }, "Essa transmissão terminou."));
          (pickerList.querySelector("button") ?? alongside).focus();
        }
      });
      return button;
    }) : [el("p", { class: "small", role: "status" }, "Nenhuma outra live neste canal.")]));
    picker.hidden = false;
    positionPicker();
    pickerResize?.observe(stage);
    pickerResize?.observe(controls);
    alongside.ariaExpanded = "true";
    revealControls();
    (pickerList.querySelector("button") ?? alongside).focus();
  };
  alongside.addEventListener("click", togglePicker);
  const onWatchPointer = (event: PointerEvent): void => {
    if (!applied) return;
    const target = event.target;
    // No fullscreen do elemento o alvo pode cair fora do palco; qualquer movimento na janela revela.
    if ((target instanceof Node && stage.contains(target))
      || (target instanceof Element && target.closest("#titlebar"))
      || stage.ownerDocument.fullscreenElement === stage) revealControls();
    if (event.type === "pointerdown" && !picker.contains(event.target as Node) && !alongside.contains(event.target as Node)) closePicker(false);
  };
  if (options.immersive) {
    stage.addEventListener("focusin", revealControls);
    stage.addEventListener("focusout", revealControls);
    diagnostics.addEventListener("focusout", revealControls);
    diagnostics.addEventListener("toggle", revealControls);
  }
  const retry = el("button", { class: "btn primary sm", type: "button", textContent: "Tentar novamente", hidden: true });
  diagnostic.addEventListener("click", async () => {
    if (!session) return;
    const activeSession = session;
    const report = session.getDiagnostics();
    const bufferSummary = `Buffer ${report.ultra ? "Ultra" : "padrão"}: vídeo ${formatReceiverPreference(report.receiverPreferences.video?.jitterBufferTarget)}, áudio ${formatReceiverPreference(report.receiverPreferences.audio?.jitterBufferTarget)}`;
    const copied = await copyText(JSON.stringify({ ...report, bufferSummary, environment: environment() }, null, 2));
    if (session !== activeSession) return;
    diagnosticLabel(copied ? "Copiado" : "Não foi possível copiar");
    clearTimeout(diagnosticReset);
    diagnosticReset = setTimeout(() => diagnosticLabel("Copiar diagnóstico"), 2000);
  });

  fullscreen.addEventListener("click", () => {
    if (options.toggleFullscreen) void options.toggleFullscreen(stage);
    else if (document.fullscreenElement) void document.exitFullscreen();
    else void stage.requestFullscreen().catch(() => undefined);
  });
  stage.addEventListener("dblclick", event => {
    if (event.target === stage || event.target === video || message.contains(event.target as Node)) fullscreen.click();
  });
  // Tecla F alterna a tela cheia (fora de campos de texto), como nos outros viewers.
  const onKey = (event: KeyboardEvent): void => {
    if (options.keyboardActive && !options.keyboardActive()) return;
    const key = event.key.toLowerCase();
    if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey || !stage.isConnected || stage.closest("[hidden]")) return;
    const target = event.target;
    if (compact && key === "escape" && !stageFullscreen() &&
      !document.querySelector("dialog[open]") &&
      !(target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)))) {
      event.preventDefault();
      leave.click();
      return;
    }
    if (applied) {
      if (key === "tab") revealControls();
      if (key === "escape") {
        event.preventDefault();
        if (!picker.hidden) closePicker(true);
        else if (diagnostics.open) dismissHelp();
        else if (document.fullscreenElement === stage) void document.exitFullscreen().catch(() => undefined);
        else if (stage.hasAttribute("data-window-fs")) void options.exitNativeFullscreen?.(stage).catch(() => undefined);
        else leave.click();
        return;
      }
    }
    const muteKey = watchKey("mute"), fullscreenKey = watchKey("fullscreen"), alongsideKey = watchKey("alongside");
    if (key !== fullscreenKey && key !== muteKey && (!applied || (key !== "i" && key !== alongsideKey))) return;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (target instanceof HTMLElement && target.closest(".watch-panel") && !stage.parentElement?.contains(target)) return;
    revealControls();
    if (key === muteKey) {
      if (audioPresent) mute.click();
    } else if (key === "i") {
      closePicker(false);
      info.click();
    } else if (key === alongsideKey) {
      if (diagnostics.open) dismissHelp();
      togglePicker();
    } else if (video.videoWidth > 0 || stageFullscreen()) fullscreen.click();
  };
  document.addEventListener("keydown", onKey);
  leave.addEventListener("click", () => {
    if (document.fullscreenElement === stage) void document.exitFullscreen();
    panel.stop();
    options.onLeave?.();
  });
  retry.addEventListener("click", () => session?.reconnect());

  // O fim da live fica à espera de uma ação no painel; o compacto e quem pediu uma tolerância explícita ainda saem sozinhos.
  let endedTimer: ReturnType<typeof setTimeout> | undefined;
  const cancelEndedLeave = (): void => { clearTimeout(endedTimer); endedTimer = undefined; };
  const scheduleEndedLeave = (): void => {
    cancelEndedLeave();
    if (!compact && options.endedLeaveMs === undefined) return;
    const current = session;
    const delay = compact ? 5000 : options.endedLeaveMs!;
    endedTimer = setTimeout(() => {
      endedTimer = undefined;
      if (session !== current || session === null) return;
      leave.click();
    }, Math.max(0, (endedAt ?? Date.now()) + delay - Date.now()));
  };
  const clockText = (seconds: number): string => {
    const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60, rest = seconds % 60;
    return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}` : `${minutes}:${String(rest).padStart(2, "0")}`;
  };
  const refreshCompactTime = (): void => {
    const text = clockText(Math.max(0, Math.floor(Date.now() / 1000 - (liveSince ?? 0))));
    if (compactTime.textContent !== text) compactTime.textContent = text;
    if (pauseTime.textContent !== text) pauseTime.textContent = text;
  };
  const syncCompactTime = (): void => {
    const ticking = (compact || immersive || split) && liveSince !== undefined
      && (panel.root.dataset.state === "playing" || panel.root.dataset.state === "unsupported-codec");
    compactTime.hidden = !ticking;
    ultraPill.hidden = !(ticking && (session?.getDiagnostics().ultra === true || watchingUltra));
    pauseTime.hidden = !(paused && liveSince !== undefined);
    if (ticking || !pauseTime.hidden) {
      refreshCompactTime();
      clock ??= setInterval(refreshCompactTime, 1000);
    } else {
      clearInterval(clock);
      clock = undefined;
    }
  };
  const setVideoPaused = (active: boolean): void => {
    if (paused === active) return;
    paused = active;
    pauseCard.hidden = !active;
    // O anúncio sai no título, visível antes do texto: o tempo que corre não volta a falar a cada segundo.
    if (active) pauseTitle.textContent = `${displayName} pausou a imagem`;
    syncCompactTime();
    options.onVideoPaused?.(active);
  };
  const endedText = (): string => compact ? `${displayName} encerrou a live` : STATE_TEXT.ended;
  const drawEndedFrame = (): void => {
    if (video.videoWidth <= 0 || video.readyState < 2) return;
    const width = Math.min(960, video.videoWidth);
    const height = Math.max(1, Math.round(video.videoHeight * width / video.videoWidth));
    if (endedFrame.width !== width) endedFrame.width = width;
    if (endedFrame.height !== height) endedFrame.height = height;
    try {
      endedFrame.getContext("2d")?.drawImage(video, 0, 0, width, height);
      hasEndedFrame = true;
    } catch { /* Frame indisponível: o preview da live cobre o fundo. */ }
  };
  const renderEnded = (): void => {
    drawEndedFrame();
    const preview = watchingFriend?.live?.preview;
    endedFrame.hidden = !hasEndedFrame;
    endedPreview.hidden = hasEndedFrame || !preview;
    if (!hasEndedFrame && preview) endedPreview.src = preview;
    const other = options.choices?.().find(item => item.username.toLowerCase() !== watchingUser
      && item.username.toLowerCase() !== client.session?.user.username.toLowerCase());
    offeredOther = other ?? null;
    const person = watchingFriend ?? { username: watchingUser, displayName };
    endedAvatar.replaceChildren(avatar({
      id: person.id ?? watchingUserId ?? person.username,
      username: person.username,
      displayName: person.displayName,
      avatar: person.avatar ?? null,
    }));
    endedTitle.textContent = `${displayName} encerrou a live`;
    const duration = liveSince === undefined ? "" : clockText(Math.max(0, Math.floor((endedAt ?? Date.now()) / 1000 - liveSince)));
    const meta = [duration ? `${duration} no ar` : "", shortLiveTitle(liveTitle)].filter(Boolean).join(", ");
    endedMeta.textContent = meta;
    endedMeta.hidden = !meta;
    endedBack.textContent = channelName ? `Voltar ao # ${channelName}` : "Voltar ao canal";
    endedOther.hidden = !other;
    if (other) endedOther.textContent = `Assistir ${other.displayName}`;
    endedCard.hidden = compact;
    message.hidden = !compact;
  };
  const renderReconnect = (): void => {
    const seconds = reconnectSince === undefined ? 0 : Math.max(0, Math.floor((Date.now() - reconnectSince) / 1000));
    reconnectTitle.textContent = `Reconectando com ${displayName}…`;
    reconnectMeta.textContent = `A conexão caiu há ${seconds} s`;
  };
  const syncReconnect = (active: boolean): void => {
    reconnectCard.hidden = !active;
    if (active) {
      reconnectSince ??= Date.now();
      renderReconnect();
      reconnectTimer ??= setInterval(renderReconnect, 1000);
    } else {
      reconnectSince = undefined;
      clearInterval(reconnectTimer);
      reconnectTimer = undefined;
    }
  };

  const show = (state: WatchState, detail?: string): void => {
    diagnostic.disabled = session === null;
    const playing = state === "playing";
    if (!playing) resetMetrics();
    else expireMetrics();
    if (state === "ended" || state === "error" || state === "stopped") {
      detachGeneration++;
      detached?.close(); detached = null;
    }
    const reconnecting = state === "connecting" && hasPlayed;
    const unsupported = state === "unsupported-codec";
    const showEnded = state === "ended" && !compact;
    message.hidden = playing || reconnecting || showEnded || (unsupported && !compact);
    stage.classList.toggle("watch-reconnecting", reconnecting && Boolean(video.srcObject && video.videoWidth));
    revealControls();
    message.lastElementChild!.textContent = state === "error"
      ? "Não foi possível assistir. Tente novamente ou copie o diagnóstico em Detalhes da live."
      : reconnecting ? "Reconectando à transmissão… Aguarde a retomada."
        : state === "ended" ? endedText() : detail ?? STATE_TEXT[state];
    if (state === "ended") renderEnded();
    else endedCard.hidden = true;
    unsupportedCard.hidden = !unsupported || compact;
    if (unsupported) {
      unsupportedMeta.textContent = `Peça para ${displayName} trocar para H.264. A live continua.`;
      unsupportedBack.textContent = channelName ? `Voltar ao # ${channelName}` : "Voltar ao canal";
      if (announcedQuality) {
        qualityValue.textContent = announcedQuality;
        quality.hidden = false;
      }
    }
    syncReconnect(reconnecting);
    if (reconnecting && !wasReconnecting) announcement.textContent = reconnectTitle.textContent;
    else if (playing && wasReconnecting) announcement.textContent = "Ao vivo";
    else if (state === "ended" && previousState !== "ended") announcement.textContent = endedTitle.textContent;
    else if (state === "error" && previousState !== "error") announcement.textContent = message.lastElementChild!.textContent;
    else if (unsupported && previousState !== "unsupported-codec") {
      announcement.textContent = unsupportedTitle.textContent;
      if (!compact && stage.isConnected && !stage.closest("[hidden]")) unsupportedTitle.focus({ preventScroll: true });
    }
    previousState = state;
    wasReconnecting = reconnecting;
    if (playing) hasPlayed = true;
    panel.root.dataset.state = state;
    syncCompactTime();
    badge.hidden = state === "stopped";
    badge.className = playing || unsupported ? "badge live" : "badge";
    badge.textContent = playing || unsupported ? "Ao vivo" : state === "connecting" ? reconnecting ? "Reconectando" : "Conectando" : state === "waiting" ? "Aguardando" : state === "error" ? "Falha na conexão" : "Encerrada";
    frozenSince = null;
    setHealth(playing, playing ? "Recebendo a imagem" : detail ?? badge.textContent);
    leave.hidden = state === "stopped";
    retry.hidden = state !== "error";
  };
  const decimal = (value: number): string => value.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const showDetails = (s: WatchStats): void => {
    if (previousState !== "playing") return;
    expireMetrics();
    compositionValue.textContent = "—";
    if (s.compositionFps != null) withUnit(compositionValue, s.compositionFps.toFixed(0), "fps");
    nackValue.textContent = s.nackDelta?.toString() ?? "—";
    resolutionValue.textContent = s.width > 0 && s.height > 0 ? s.width + " × " + s.height : "—";
    quality.hidden = s.height <= 0;
    if (!quality.hidden) qualityValue.textContent = `${s.height}p`;
    withUnit(framesValue, s.fps.toFixed(0), "fps");
    withUnit(receivedValue, decimal(s.mbps), "Mb/s");
    if (s.rttMs === null) delayValue.textContent = "—";
    else withUnit(delayValue, s.rttMs.toFixed(0), "ms");
    if (s.lossPct === null) lostValue.textContent = "—";
    else withUnit(lostValue, decimal(s.lossPct), "%");
    // Sem quadros novos a imagem está parada; a fonte parada também produz isso, por isso não se fala em causa.
    if (paused) { frozenSince = null; setHealth(true, "Imagem pausada por quem transmite"); return; }
    if (s.fps >= 1 && !s.stalledPresentation) frozenSince = null;
    else frozenSince ??= new Date();
    if (!frozenSince && ((s.freezeDelta ?? 0) > 0 || s.fps < 10)) {
      setHealth(false, (s.freezeDelta ?? 0) > 0 ? "A imagem travou recentemente" : "Poucos quadros novos");
      return;
    }
    setHealth(!frozenSince, frozenSince ? `Sem novos quadros desde ${frozenSince.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
      : soundValue.textContent?.startsWith("ligado") ? "Tudo certo com a imagem e o som" : "Tudo certo com a imagem");
  };

  const revealTitlebarFocus = (event: FocusEvent): void => {
    if (event.target instanceof Element && event.target.closest("#titlebar")) revealControls();
  };
  const syncLeave = (): void => {
    if (split) {
      leave.ariaLabel = `Sair da transmissão: ${displayName}`;
      if (!leave.querySelector("svg")) leave.replaceChildren(svg(icon("x", "sm")));
      return;
    }
    if (!applied) {
      leave.textContent = "Sair";
      leave.ariaLabel = `Sair da transmissão: ${displayName}`;
      return;
    }
    const back = channelName ? `# ${channelName}` : "Voltar";
    if (leave.textContent !== back) leave.replaceChildren(svg(icon("chevronLeft", "sm")),
      ...(channelName ? [el("span", { class: "watch-back-hash", textContent: "#" }), ` ${channelName}`] : [back]));
    leave.ariaLabel = channelName ? `Voltar ao canal ${channelName}` : "Voltar aos canais";
  };
  /** O layout pede o modo imersivo; ele só vale com o palco na janela principal (fora do mini-player). */
  const syncImmersive = (): void => {
    const active = immersive && stage.parentElement === panel.root;
    if (active === applied) return;
    applied = active;
    stage.classList.toggle("watch-immersive-stage", active);
    for (const node of [controls, leave, who, spectators]) node.classList.toggle("glass", active);
    if (active) {
      const idle = getComputedStyle(document.documentElement).getPropertyValue("--controls-idle").trim();
      const duration = parseFloat(idle);
      idleDelay = Number.isFinite(duration) ? duration * (idle.endsWith("s") && !idle.endsWith("ms") ? 1000 : 1) : 2500;
      document.addEventListener("pointermove", onWatchPointer);
      document.addEventListener("pointerdown", onWatchPointer);
      document.addEventListener("focusin", revealTitlebarFocus);
      document.addEventListener("focusout", revealTitlebarFocus);
      revealControls();
    } else {
      if (stage.hasAttribute("data-window-fs")) void options.exitNativeFullscreen?.(stage).catch(() => undefined);
      clearTimeout(idleTimer);
      closePicker(false);
      stage.classList.remove("watch-idle");
      document.removeEventListener("pointermove", onWatchPointer);
      document.removeEventListener("pointerdown", onWatchPointer);
      document.removeEventListener("focusin", revealTitlebarFocus);
      document.removeEventListener("focusout", revealTitlebarFocus);
    }
    syncLeave();
  };
  const panel = {
    openMini,
    setSplit(active: boolean, friend: WatchedFriend | null, live: FriendView["live"]) {
      const changed = active !== split;
      split = active;
      splitFooter.hidden = !active;
      if (active && friend) {
        const key = JSON.stringify([friend.id, friend.username, friend.displayName, friend.avatar]);
        if (key !== splitAvatarKey) {
          splitAvatarKey = key;
          splitAvatar.replaceChildren(avatar({ ...friend, id: friend.id ?? friend.username, avatar: friend.avatar ?? null }));
        }
        splitName.textContent = friend.displayName;
        splitMeta.textContent = live?.title ?? "";
        splitExpand.ariaLabel = `Tela cheia: ${friend.displayName}`;
        splitViewers.hidden = !live;
        if (live) splitViewersCount.textContent = String(live.viewers);
        if (changed) { splitActions.prepend(mixChip); splitActions.append(leave); }
      } else {
        splitViewers.hidden = true;
        if (changed) playerTop.append(mixChip, leave);
      }
      if (changed) { syncLeave(); applyAudio(); }
      syncCompactTime();
    },
    setCompact(active: boolean, name: string | undefined, live: FriendView["live"]): void {
      const sinceChanged = live?.since !== undefined && liveSince !== live.since;
      if (live?.since !== undefined) liveSince = live.since;
      if (live !== undefined) watchingUltra = (live as { ultra?: boolean } | null)?.ultra === true;
      const meta = [name ? `# ${name}` : "", shortLiveTitle(live?.title)].filter(Boolean).join(", ");
      if (compactMeta.textContent !== meta) compactMeta.textContent = meta;
      if (compact === active) {
        if (sinceChanged) syncCompactTime();
        return;
      }
      compact = active;
      compactFooter.hidden = compactExpand.hidden = compactClose.hidden = compactMini.hidden = !active;
      if (compact) {
        diagnostics.open = false;
        syncHelp();
      }
      syncCompactTime();
      if (endedAt !== undefined) {
        message.lastElementChild!.textContent = endedText();
        renderEnded();
        scheduleEndedLeave();
      }
    },
    setImmersive(active: boolean, name: string | undefined, live: FriendView["live"], people: UserView[] = []) {
      immersive = active;
      channelName = name;
      if (live?.since !== undefined) liveSince = live.since;
      if (live !== undefined) watchingUltra = (live as { ultra?: boolean } | null)?.ultra === true;
      if (live) liveTitle = live.title;
      const fullscreenKey = watchKey("fullscreen").toUpperCase(), muteKey = watchKey("mute").toUpperCase();
      if (fullscreenHint.textContent !== fullscreenKey) fullscreenHint.textContent = fullscreenKey;
      if (muteHint.textContent !== muteKey) muteHint.textContent = muteKey;
      alongside.title = `Assistir outra ao lado (${watchKey("alongside").toUpperCase()})`;
      const fullscreenLabel = stageFullscreen() ? "Sair da tela cheia" : "Tela cheia";
      fullscreen.title = `${fullscreenLabel} (${fullscreenKey})`;
      syncImmersive();
      syncLeave();
      syncCompactTime();
      if (endedAt !== undefined) renderEnded();
      if (!active) return;
      const details = live?.title ?? "";
      if (metadata.textContent !== details) metadata.textContent = details;
      const viewers = live ? `${live.viewers} assistindo` : "";
      const src = live?.audioSource === "game" ? "só o jogo" : live?.audioSource === "system" ? "PC todo" : "";
      sourceLabel.hidden = sourceValue.hidden = !src;
      if (src) sourceValue.textContent = src;
      spectators.hidden = !live;
      if (spectatorCount.textContent !== viewers) spectatorCount.textContent = viewers;
      const key = JSON.stringify(people.map(person => [person.id, person.displayName, person.avatar]));
      if (key !== spectatorKey) {
        spectatorKey = key;
        spectatorAvatars.replaceChildren(...people.map(person => avatar(person)));
      }
    },
    getDiagnostics: () => session?.getDiagnostics() ?? null,
    root: el("div", { class: "stack fade-in watch-panel" }, announcement, el("div", { class: "row between watch-panel-head" }, retry), selfNotice, stage, splitFooter, diagnostics,
      ...(options.onExpand ? [compactFooter] : [])),
    setMix(gain: number | null) {
      if (mixGain === gain) return;
      const changed = (mixGain === null) !== (gain === null);
      mixGain = gain;
      if (changed) syncTips();
      applyAudio();
    },
    watch(friend: WatchedFriend) {
      panel.stop();
      watchingUser = friend.username.toLowerCase();
      watchingUserId = friend.id ?? null;
      if (options.immersive) portrait.replaceChildren(avatar({ ...friend, id: friend.id ?? friend.username, avatar: friend.avatar ?? null }));
      if (options.onExpand) {
        compactAvatar.replaceChildren(avatar({ ...friend, id: friend.id ?? friend.username, avatar: friend.avatar ?? null }));
        compactName.textContent = friend.displayName;
      }
      title.textContent = friend.displayName;
      displayName = friend.displayName;
      watchingFriend = friend;
      liveTitle = friend.live?.title;
      liveSince = friend.live?.since;
      announcedQuality = friend.live?.quality?.match(/(\d+p)/i)?.[1] ?? "";
      watchingUltra = (friend.live as { ultra?: boolean } | null | undefined)?.ultra === true;
      hasEndedFrame = false;
      endedFrame.width = 0;
      endedFrame.height = 0;
      endedPreview.hidden = true;
      endedPreview.removeAttribute("src");
      panel.root.setAttribute("aria-label", `Transmissão de ${displayName}`);
      volume.setAttribute("aria-label", `Volume: ${displayName}`);
      syncFullscreen();
      leave.setAttribute("aria-label", `Sair da transmissão: ${displayName}`);
      diagnostic.setAttribute("aria-label", `Copiar diagnóstico: ${displayName}`);
      info.setAttribute("aria-label", `Detalhes da live: ${displayName}`);
      closeHelp.setAttribute("aria-label", `Fechar detalhes: ${displayName}`);
      syncTips();
      selfView = options.preview === true || friend.username.toLowerCase() === client.session?.user.username.toLowerCase();
      selfNotice.hidden = !selfView;
      audioKey = `${AUDIO_KEY}.${encodeURIComponent(client.session?.user.id ?? "anonymous")}.${encodeURIComponent(friend.username.toLowerCase())}`;
      audioPref = loadAudioPref(audioKey);
      setAudioPresent(false);
      session = new WatchSession(client, friend.username, video, {
        onState: (state, detail) => {
          // "waiting" (hello sem live após reconectar o socket) não cancela a saída pendente.
          if (state === "ended") {
            endedAt ??= Date.now();
            scheduleEndedLeave();
          } else if (endedAt !== undefined && state === "waiting") return;
          else {
            endedAt = undefined;
            cancelEndedLeave();
          }
          show(state, detail);
        },
        onAudio: setAudioPresent,
        onVideoPaused: setVideoPaused,
        onAutoplayBlocked: () => { autoplayBlocked = true; applyAudio(); },
        onStats: (stats) => {
          showDetails(stats);
        },
      }, { audio: !selfView, ...(friend.live?.destination ? { destination: friend.live.destination } : {}) });
      session.start();
    },
    stop() {
      panel.setImmersive(false, undefined, null);
      diagnostics.open = false;
      syncHelp();
      actionError.hidden = true;
      endedAt = undefined;
      liveSince = undefined;
      announcedQuality = "";
      watchingUltra = false;
      watchingUserId = null;
      watchingFriend = null;
      liveTitle = undefined;
      offeredOther = null;
      cancelEndedLeave();
      detachGeneration++;
      detached?.close(); detached = null;
      clearTimeout(diagnosticReset);
      diagnosticLabel("Copiar diagnóstico");
      session?.stop();
      session = null;
      audioPresent = false;
      autoplayBlocked = false;
      hasPlayed = false;
      resetMetrics();
      quality.hidden = true;
      sourceLabel.hidden = sourceValue.hidden = true;
      selfNotice.hidden = true;
      applyAudio();
      title.textContent = "Assistir";
      show("stopped");
    },
    dispose() {
      panel.stop();
      announcement.remove();
      offMuted();
      placement?.disconnect();
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onInteract, true);
      document.removeEventListener("keydown", onInteract, true);
    },
  };
  // O mini-player troca o palco por um aviso dentro do painel e o devolve ao fechar.
  const placement = options.immersive ? new MutationObserver(syncImmersive) : null;
  placement?.observe(panel.root, { childList: true });
  show("stopped");
  applyAudio();
  return panel;
}

export { ApiFailure };

export interface WatchLayout {
  getDiagnostics(): Array<ReturnType<WatchSession["getDiagnostics"]> | null>;
  root: HTMLElement;
  readonly count: number;
  readonly watchingName: string | null;
  openMiniPlayer(): Promise<boolean>;
  actionLabel(username: string): string;
  setExpanded(expanded: boolean): void;
  updateDirectory(snapshot: Snapshot): void;
  watch(friend: WatchedFriend): void;
  stop(): void;
  dispose(): void;
}

/** Duas conexões independentes; áudio, estatísticas e ciclo de vida pertencem a cada painel. */
export function createWatchLayout(client: MadClient, options: WatchOptions & {
  onAdd?(): void;
  onExpand?(): void;
  onBack?(destination: InviteDestination | null, friendId: string | undefined): void;
  onWatchChange?(stream: FriendView): void;
} = {}): WatchLayout {
  let expanded = false;
  let directory: Snapshot["servers"];
  const destinations: (InviteDestination | null)[] = [null, null];
  const friends: (WatchedFriend | null)[] = [null, null];
  const channelAt = (index: number) => {
    const destination = destinations[index];
    return directory?.find(server => server.id === destination?.serverId)?.channels.find(channel => channel.id === destination?.channelId);
  };
  let selected = 0;
  let featured: number | null = null;
  // Parte da Tela 1 na mistura (0 a 100, de 10 em 10); vale só enquanto o mesmo par está aberto.
  let mix = 100;
  let limitDialog: HTMLDialogElement | null = null;
  const users: (string | null)[] = [null, null];
  const names: string[] = ["", ""];
  const liveChoices = (index: number): FriendView[] => {
    const channel = channelAt(index);
    const current = users[index];
    const server = directory?.find(item => item.channels.some(room => room.live.some(stream => stream.username.toLowerCase() === current)));
    const lives = channel ? channel.live : server?.channels.flatMap(room => room.live) ?? [];
    return lives.filter(stream => {
      const username = stream.username.toLowerCase();
      return username === current || !users.includes(username);
    });
  };
  const grid = el("div", { class: "watch-grid" });
  const slots: HTMLElement[] = [];
  const selectors: HTMLButtonElement[] = [];
  const panels: ReturnType<typeof createWatchPanel>[] = [];
  const controls = el("div", { class: "watch-toolbar" });
  const selection = el("div", { class: "row wrap watch-selection" });
  const helpHost = el("aside", { class: "watch-help-host", hidden: true, ariaLabel: "Ajuda da transmissão" });
  const add = el("button", { class: "btn sm", type: "button" }, svg(icon("plus", "sm")), "Adicionar transmissão");
  const splitBack = el("button", { class: "btn sm glass watch-split-back", type: "button", hidden: true });
  const splitCount = el("span", { class: "watch-split-count", hidden: true, textContent: "Assistindo 2 de 2" });
  const splitBar = el("div", { class: "watch-split-bottom", hidden: true });
  const splitMasterMute = el("button", { class: "btn icon sm", type: "button", ariaLabel: "Silenciar" }, svg(icon("volume", "sm")));
  const splitMasterVolume = el("input", { class: "volume", type: "range", min: "0", max: "100", step: "1", value: "80", ariaLabel: "Volume geral" });
  const splitFullscreen = el("button", { class: "btn icon sm", type: "button", ariaLabel: "Tela cheia" }, svg(icon("fullscreen", "sm")));
  const splitPill = el("div", { class: "watch-split-pill glass" }, el("div", { class: "audio-ctl" }, splitMasterMute, splitMasterVolume), splitFullscreen);
  splitPill.dataset.theme = videoTheme();
  const splitHints = el("span", { class: "watch-shortcuts watch-split-hints", ariaHidden: "true" }, el("kbd", { class: "kbd" }, "S"), " trocar o som ", el("kbd", { class: "kbd" }, "Esc"), " sair");
  splitBar.append(splitPill, splitHints);
  const swap = el("button", { class: "btn sm", type: "button", title: "Trocar destaque (D)" }, svg(icon("miniPlayer", "sm")), "Destaque");
  const equal = el("button", { class: "btn sm", type: "button" }, svg(icon("columns", "sm")), "Lado a lado");
  const mixToggle = el("button", { class: "btn sm watch-mix-toggle", type: "button", ariaExpanded: "false", title: "Mistura do som (S alterna entre os dois)" },
    svg(icon("mixer", "sm")), "Mistura do som");
  const autoMix = el("button", { class: "btn sm watch-auto-mix", type: "button", ariaPressed: "false", title: "Acompanhar a live selecionada" },
    svg(icon("mixer", "sm")), "Auto");
  let auto = false;
  const setAuto = (value: boolean): void => {
    if (auto === value) return;
    auto = value;
    autoMix.setAttribute("aria-pressed", String(auto));
  };
  autoMix.addEventListener("click", () => {
    setAuto(!auto);
    if (auto) setMix(selected === 0 ? 100 : 0);
  });
  const mixLabels = [el("span"), el("b", { class: "mono" }), el("b", { class: "mono" }), el("span")] as const;
  const mixValues = el("span", { class: "small muted watch-mix-values" }, mixLabels[0], " ", mixLabels[1], " ", mixLabels[2], " ", mixLabels[3]);
  const mixSlider = el("input", { class: "watch-mix-slider", type: "range", min: "0", max: "100", step: "10" });
  const mixEnds = [el("span", { class: "watch-mix-end" }), el("span", { class: "watch-mix-end" })] as const;
  const mixPresets = [0, 1, 2].map(() => el("button", { class: "btn sm", type: "button" }));
  const mixPopover = el("div", { class: "watch-mix", role: "group", ariaLabel: "Mistura do som", hidden: true },
    el("div", { class: "row between" }, el("strong", {}, "Mistura do som"), mixValues),
    el("div", { class: "row watch-mix-range" }, mixEnds[0], mixSlider, mixEnds[1]),
    el("div", { class: "watch-mix-presets" }, ...mixPresets),
    el("span", { class: "small muted" }, el("kbd", { class: "kbd" }, "←"), " ", el("kbd", { class: "kbd" }, "→"), " ajustam de 10 em 10 ",
      el("kbd", { class: "kbd" }, "S"), " alterna entre os dois"));
  mixPopover.dataset.theme = videoTheme();
  add.addEventListener("click", () => options.onAdd?.());
  const hint = el("p", { class: "small faint", textContent: "Atalhos: D destaque, S som entre as duas, M silenciar, F tela cheia." });
  const splitAmbient = [0, 1].map(side => el("canvas", {
    class: `watch-split-ambient side-${side}`, width: 32, height: 18, ariaHidden: "true",
  }));
  const ambientSrc: (string | null)[] = [null, null];
  const drawAmbient = (index: number, src: string | null): void => {
    if (ambientSrc[index] === src) return;
    ambientSrc[index] = src;
    const canvas = splitAmbient[index]!;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!src) return;
    const image = new Image();
    image.onload = () => {
      if (ambientSrc[index] === src) ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    };
    image.src = src;
  };
  const root = el("div", { class: "watch-layout stack", tabIndex: -1 }, ...splitAmbient, controls, hint, grid, splitBar);
  // Fração do espaço da Tela 1; o destaque é só a tela maior. Arrastar o divisor ajusta livremente.
  let ratio = 0.5;
  const FEATURED_RATIO = 0.7, MIN_RATIO = 0.2, MAX_RATIO = 0.8;
  const setRatio = (next: number): void => {
    ratio = Math.round(Math.min(MAX_RATIO, Math.max(MIN_RATIO, next)) * 1000) / 1000;
    if (Math.abs(ratio - 0.5) < 0.02) ratio = 0.5;
    featured = ratio > 0.5 ? 0 : ratio < 0.5 ? 1 : null;
  };
  const divider = el("div", { class: "watch-divider", tabIndex: 0, hidden: true });
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-label", "Redimensionar transmissões (arraste, setas ou duplo clique para igualar)");
  divider.title = "Arraste para redimensionar, duplo clique para igualar";
  const update = (): void => {
    const count = users.filter(Boolean).length;
    if (count < 2) { featured = null; ratio = 0.5; }
    const immersive = expanded && count === 1 && Boolean(options.onBack);
    const splitImmersive = expanded && count === 2 && Boolean(options.onBack);
    if (!immersive && root.classList.contains("watch-immersive") && root.contains(document.activeElement)) root.focus({ preventScroll: true });
    root.classList.toggle("watch-immersive", immersive);
    root.classList.toggle("watch-split-immersive", splitImmersive);
    splitBack.hidden = splitCount.hidden = splitBar.hidden = !splitImmersive;
    if (splitImmersive) {
      const ch = channelAt(selected)?.name ?? destinations[selected]?.channelName ?? "geral";
      const label = `# ${ch}`;
      if (splitBack.textContent !== label) splitBack.replaceChildren(svg(icon("chevronLeft", "sm")),
        el("span", { class: "watch-back-hash", textContent: "#" }), ` ${ch}`);
      splitBack.ariaLabel = `Voltar ao canal ${ch}`;
      if (mixToggle.parentElement !== splitPill) { splitPill.insertBefore(mixToggle, splitFullscreen); splitBar.append(mixPopover); }
      splitMasterVolume.style.setProperty("--volume-level", `${splitMasterVolume.value}%`);
    } else if (mixToggle.parentElement === splitPill) {
      toolbarActions.insertBefore(mixToggle, add);
      toolbarActions.append(mixPopover);
    }
    if (splitImmersive && autoMix.parentElement !== splitPill) splitPill.insertBefore(autoMix, splitFullscreen);
    grid.style.setProperty("--split-a", `${ratio}fr`);
    grid.style.setProperty("--split-b", `${1 - ratio}fr`);
    divider.hidden = count < 2;
    divider.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    divider.setAttribute("aria-valuemin", String(MIN_RATIO * 100));
    divider.setAttribute("aria-valuemax", String(MAX_RATIO * 100));
    grid.classList.toggle("split", count === 2);
    grid.classList.toggle("featured-first", count === 2 && featured === 0);
    grid.classList.toggle("featured-second", count === 2 && featured === 1);
    swap.hidden = equal.hidden = mixToggle.hidden = count < 2;
    if (count < 2) closeMix(false);
    else {
      if (auto) {
        const target = selected === 0 ? 100 : 0;
        if (mix !== target) mix = target;
      }
      syncMix();
    }
    equal.setAttribute("aria-pressed", String(featured === null));
    swap.setAttribute("aria-pressed", String(featured !== null));
    hint.hidden = count < 2;
    if (count === 2) {
      const mixKey = watchKey("mix").toUpperCase();
      const text = `Atalhos: D destaque, ${mixKey} som entre as duas, ${watchKey("mute").toUpperCase()} silenciar, ${watchKey("fullscreen").toUpperCase()} tela cheia.`;
      if (hint.textContent !== text) hint.textContent = text;
      mixToggle.title = `Mistura do som (${mixKey} alterna entre as duas)`;
    }
    add.hidden = count === 0 || !options.onAdd;
    for (let index = 0; index < 2; index++) {
      slots[index]!.hidden = users[index] === null;
      slots[index]!.classList.toggle("selected", index === selected);
      selectors[index]!.hidden = users[index] === null;
      selectors[index]!.textContent = count === 1 ? `Assistindo, ${names[index]}` : `Tela ${index + 1}, ${names[index]}`;
      // Com uma live não há o que escolher: o botão só identifica quem está na tela.
      if (count === 2) selectors[index]!.setAttribute("aria-pressed", String(index === selected));
      else selectors[index]!.removeAttribute("aria-pressed");
      selectors[index]!.setAttribute("aria-label", `Selecionar Tela ${index + 1}: ${names[index]}${index === selected ? " (selecionada)" : ""}`);
      slots[index]!.setAttribute("aria-label", `Tela ${index + 1}: ${names[index]}${index === selected ? " (selecionada)" : ""}`);
      panels[index]!.setMix(count === 2 ? (index === 0 ? mix : 100 - mix) / 100 : null);
      const channel = channelAt(index);
      const live = channel ? channel.live.find(friend => friend.username.toLowerCase() === users[index])?.live : friends[index]?.live;
      const name = channel?.name ?? destinations[index]?.channelName;
      const server = directory?.find(item => item.id === destinations[index]?.serverId);
      const display = friends[index]?.displayName;
      const matches = display ? server?.channels.flatMap(item => item.live).filter(person => person.displayName === display) ?? [] : [];
      const spectators = matches.length === 1 ? server?.members.filter(person => person.online && person.watching === display) ?? [] : [];
      panels[index]!.setImmersive(immersive && users[index] !== null, name, live ?? null, spectators);
      if (options.onExpand) panels[index]!.setCompact(!expanded && users[index] !== null, name, live ?? friends[index]?.live ?? null);
      panels[index]!.setSplit(expanded && count === 2 && users[index] !== null, friends[index] ?? null, live ?? friends[index]?.live ?? null);
      drawAmbient(index, splitImmersive ? (live ?? friends[index]?.live)?.preview ?? null : null);
    }
  };
  /** Sem destaque, a selecionada vira a maior; com destaque, as telas trocam de tamanho (mantém o ajuste arrastado). */
  const swapFeature = (): void => {
    setRatio(featured === null ? (selected === 0 ? FEATURED_RATIO : 1 - FEATURED_RATIO) : 1 - ratio);
    selected = featured ?? selected;
    update();
  };
  swap.addEventListener("click", swapFeature);
  equal.addEventListener("click", () => { setRatio(0.5); update(); });
  // Divisor: horizontal lado a lado; vertical quando a janela estreita empilha as telas.
  const stacked = (): boolean => slots[1]!.getBoundingClientRect().top >= slots[0]!.getBoundingClientRect().bottom - 1;
  divider.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    divider.setPointerCapture(event.pointerId);
    divider.classList.add("dragging");
    const vertical = stacked();
    const box = grid.getBoundingClientRect();
    const size = (vertical ? box.height : box.width) - (vertical ? divider.offsetHeight : divider.offsetWidth);
    const move = (moveEvent: PointerEvent): void => {
      if (size <= 0) return;
      const offset = vertical ? moveEvent.clientY - box.top : moveEvent.clientX - box.left;
      setRatio((offset - (vertical ? divider.offsetHeight : divider.offsetWidth) / 2) / size);
      update();
    };
    const end = (): void => {
      divider.classList.remove("dragging");
      divider.removeEventListener("pointermove", move);
      divider.removeEventListener("pointerup", end);
      divider.removeEventListener("pointercancel", end);
    };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("pointerup", end);
    divider.addEventListener("pointercancel", end);
  });
  divider.addEventListener("dblclick", () => { setRatio(0.5); update(); });
  divider.addEventListener("keydown", event => {
    const step = { ArrowLeft: -0.05, ArrowUp: -0.05, ArrowRight: 0.05, ArrowDown: 0.05 }[event.key];
    if (step === undefined && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    setRatio(event.key === "Home" ? MIN_RATIO : event.key === "End" ? MAX_RATIO : ratio + step!);
    update();
  });
  // Mistura do som: só ajusta os ganhos dos dois <video>; seleção, destaque e divisor não a alteram.
  const syncMix = (): void => {
    [names[0]!, String(mix), String(100 - mix), names[1]!].forEach((text, index) => {
      if (mixLabels[index]!.textContent !== text) mixLabels[index]!.textContent = text;
    });
    mixSlider.value = String(100 - mix);
    mixSlider.style.setProperty("--mix-level", `${100 - mix}%`);
    mixSlider.ariaValueText = `${names[0]} ${mix} %, ${names[1]} ${100 - mix} %`;
    mixPresets.forEach((button, index) => {
      const label = index === 0 ? `Só ${names[0]}` : index === 1 ? "Meio a meio" : `Só ${names[1]}`;
      if (button.textContent !== label) button.textContent = label;
      button.setAttribute("aria-pressed", String(mix === [100, 50, 0][index]));
    });
  };
  const setMix = (value: number): void => {
    const next = Math.min(100, Math.max(0, Math.round(value / 10) * 10));
    if (next !== mix) { mix = next; update(); }
  };
  /** S toca sozinha a live que soa menos; em meio a meio, a selecionada. */
  const toggleSolo = (): void => { setAuto(false); setMix(mix > 50 ? 0 : mix < 50 ? 100 : selected === 0 ? 100 : 0); };
  const onMixPointer = (event: PointerEvent): void => {
    // O botão e os chips alternam o popover no clique; fechar aqui o reabriria.
    if (!(event.target instanceof Element && root.contains(event.target) && event.target.closest(".watch-mix, .watch-mix-toggle, .watch-mix-chip"))) closeMix(false);
  };
  const closeMix = (restoreFocus: boolean): void => {
    if (mixPopover.hidden) return;
    mixPopover.hidden = true;
    mixToggle.ariaExpanded = "false";
    document.removeEventListener("pointerdown", onMixPointer, true);
    if (restoreFocus) mixToggle.focus();
  };
  const openMix = (): void => {
    if (users.filter(Boolean).length !== 2) return;
    mixEnds.forEach((end, index) => {
      const friend = friends[index]!;
      end.replaceChildren(avatar({ ...friend, id: friend.id ?? friend.username, avatar: friend.avatar ?? null }));
    });
    syncMix();
    mixPopover.hidden = false;
    mixToggle.ariaExpanded = "true";
    document.addEventListener("pointerdown", onMixPointer, true);
    mixSlider.focus();
  };
  mixToggle.addEventListener("click", () => mixPopover.hidden ? openMix() : closeMix(true));
  mixSlider.addEventListener("input", () => { setAuto(false); setMix(100 - Number(mixSlider.value)); });
  mixPresets.forEach((button, index) => button.addEventListener("click", () => { setAuto(false); setMix([100, 50, 0][index]!); }));
  mixPopover.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    closeMix(true);
  });
  const onLayoutKey = (event: KeyboardEvent): void => {
    const key = event.key.toLowerCase();
    const mixKey = watchKey("mix");
    if ((key !== "d" && key !== mixKey) || event.repeat || event.ctrlKey || event.metaKey || event.altKey ||
      !root.isConnected || root.closest("[hidden]") || document.fullscreenElement ||
      users.filter(Boolean).length !== 2 || (options.keyboardActive && !options.keyboardActive())) return;
    const target = event.target;
    if (target instanceof HTMLElement && target !== mixSlider && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    if (target instanceof HTMLElement && target.closest(".watch-layout") && !root.contains(target)) return;
    event.preventDefault();
    if (key === mixKey) toggleSolo();
    else swapFeature();
  };
  document.addEventListener("keydown", onLayoutKey);
  for (let index = 0; index < 2; index++) {
    const selector = el("button", { class: "btn sm watch-selector", type: "button", textContent: `Tela ${index + 1}` });
    selector.addEventListener("click", () => { selected = index; update(); });
    selectors.push(selector); selection.append(selector);
    const panel = createWatchPanel(client, {
      helpHost,
      ...(options.onBack ? { immersive: {
        channel: () => channelAt(index),
        add: (friend: FriendView) => {
          if (!expanded || users[index] === null || !users.includes(null) || users.includes(friend.username.toLowerCase())) return;
          if (document.fullscreenElement) void document.exitFullscreen();
          layout.watch(friend);
        },
      } } : {}),
      // A ajuda abre do lado oposto ao da pessoa, para que o vídeo e os controles dela continuem à vista.
      onHelpShown: () => { helpHost.dataset.side = index === 1 && users.every(Boolean) ? "start" : "end"; },
      onVideoPaused: paused => { splitAmbient[index]!.hidden = paused; },
      onMixChip: silent => silent ? setMix(index === 0 ? 100 : 0) : mixPopover.hidden ? openMix() : closeMix(true),
      choices: () => liveChoices(index),
      onWatchOther: friend => {
        const existing = users.indexOf(friend.username.toLowerCase());
        if (existing >= 0 && existing !== index) { selected = existing; update(); options.onWatchChange?.(friend); return; }
        place(friend, index, true);
        options.onWatchChange?.(friend);
      },
      ...(options.popout ? { popout: options.popout } : {}),
      ...(options.onExpand ? { onExpand: options.onExpand } : {}),
      ...(options.toggleFullscreen ? { toggleFullscreen: options.toggleFullscreen } : {}),
      ...(options.exitNativeFullscreen ? { exitNativeFullscreen: options.exitNativeFullscreen } : {}),
      ...(options.preview !== undefined ? { preview: options.preview } : {}),
      ...(options.endedLeaveMs !== undefined ? { endedLeaveMs: options.endedLeaveMs } : {}),
      keyboardActive: () => (document.fullscreenElement ? slots[index]!.contains(document.fullscreenElement) : selected === index) && (options.keyboardActive?.() ?? true),
      onLeave: () => {
        users[index] = null;
        selected = users[1 - index] ? 1 - index : 0;
        update();
        if (!users.some(Boolean)) {
          if (expanded && options.onBack) options.onBack(destinations[index] ?? null, friends[index]?.id);
          else options.onLeave?.();
        }
        destinations[index] = null;
        friends[index] = null;
      },
    });
    panels.push(panel);
    const slot = el("div", { class: "watch-slot", role: "group" }, panel.root);
    slot.setAttribute("aria-label", `Tela ${index + 1}`);
    // Clicar no vídeo da tela menor (fora dos controles) troca os tamanhos: ela vira a maior.
    let swapOnClick = false;
    slot.addEventListener("pointerdown", event => {
      const target = event.target instanceof Element ? event.target : null;
      swapOnClick = event.button === 0 && featured !== null && featured !== index && users.every(Boolean) &&
        !target?.closest("button, input, select, textarea, label, a, [role=slider], [role=button], summary, .banner, .watch-diagnostics");
      selected = index; update();
    });
    slot.addEventListener("click", () => {
      if (!swapOnClick) return;
      swapOnClick = false;
      if (featured !== null && featured !== index) { setRatio(1 - ratio); selected = index; update(); }
    });
    slot.addEventListener("focusin", () => { selected = index; update(); });
    slots.push(slot); grid.append(slot);
    if (index === 0) grid.append(divider);
  }
  // A ajuda fica sobre as telas, sem cobrir a barra de troca e destaque, e vem depois delas no foco.
  grid.append(helpHost);
  splitBack.addEventListener("click", () => options.onAdd?.());
  splitMasterMute.addEventListener("click", () => panels[selected]?.root.querySelector<HTMLButtonElement>(".audio-ctl .btn")?.click());
  splitMasterVolume.addEventListener("input", () => {
    splitMasterVolume.style.setProperty("--volume-level", `${splitMasterVolume.value}%`);
    const input = panels[selected]?.root.querySelector<HTMLInputElement>(".audio-ctl .volume");
    if (input) { input.value = splitMasterVolume.value; input.dispatchEvent(new Event("input", { bubbles: true })); }
  });
  splitFullscreen.addEventListener("click", () => panels[selected]?.root.querySelector<HTMLButtonElement>(".player-fullscreen")?.click());
  const toolbarActions = el("div", { class: "row wrap watch-layout-actions" }, equal, swap, mixToggle, add, mixPopover);
  controls.append(el("div", { class: "row watch-split-head" }, splitBack, splitCount), selection, toolbarActions);
  update();
  const layout: WatchLayout = {
    setExpanded(value) { expanded = value; update(); },
    updateDirectory(snapshot) { if (snapshot.servers) { directory = snapshot.servers; update(); } },
    getDiagnostics: () => panels.map(panel => panel.getDiagnostics()),
    root,
    get count() { return users.filter(Boolean).length; },
    get watchingName() { const index = users.findIndex(Boolean); return index < 0 ? null : names[index] || null; },
    openMiniPlayer: () => {
      const panel = panels[selected]!;
      return users[selected] && panel.root.dataset.state !== "ended" ? panel.openMini() : Promise.resolve(true);
    },
    actionLabel(username) {
      if (users.includes(username.toLowerCase())) return "Voltar à transmissão";
      const count = users.filter(Boolean).length;
      return count === 0 ? "Assistir" : count === 1 ? "Assistir ao lado" : "Trocar por uma das duas";
    },
    watch(friend) {
      if (!users.includes(null) && !users.includes(friend.username.toLowerCase())) return askSwap(friend);
      place(friend, users.indexOf(null));
    },
    stop() { limitDialog?.close(); users.fill(null); destinations.fill(null); friends.fill(null); panels.forEach(panel => panel.stop()); selected = 0; update(); },
    dispose() {
      limitDialog?.close();
      closeMix(false);
      document.removeEventListener("keydown", onLayoutKey);
      users.fill(null); panels.forEach(panel => panel.dispose()); update();
    },
  };
  /** Abre a live na tela indicada; com a outra tela ocupada, a mistura do novo par começa só nela. */
  function place(friend: WatchedFriend, index: number, replace = false): void {
    const username = friend.username.toLowerCase();
    const existing = users.indexOf(username);
    if (existing >= 0 && !replace) { selected = existing; update(); return; }
    selected = index;
    if (!replace && users[1 - index]) mix = index === 0 ? 100 : 0;
    users[selected] = username;
    names[selected] = friend.displayName;
    friends[selected] = friend;
    destinations[selected] = null;
    if (options.onBack && friend.live?.destination?.kind !== "direct") {
      const target = friend.live?.destination;
      for (const server of directory ?? []) {
        const channel = server.channels.find(item => target?.kind === "channel" ? item.id === target.channelId
          : item.live.some(stream => stream.username.toLowerCase() === username));
        if (!channel) continue;
        destinations[selected] = { serverId: server.id, serverName: server.name, channelId: channel.id, channelName: channel.name };
        break;
      }
    }
    panels[selected]!.watch(friend);
    update();
  }
  /** Limite de duas lives (tela 22): Trocar diz qual reprodução sai; Cancelar mantém as duas. */
  function askSwap(friend: WatchedFriend): void {
    limitDialog?.close();
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = el("dialog", { class: "server-dialog watch-limit" });
    const titleId = `watch-limit-${crypto.randomUUID()}`;
    dialog.setAttribute("aria-labelledby", titleId);
    const cancel = el("button", { class: "btn", type: "button", textContent: "Cancelar" });
    cancel.addEventListener("click", () => dialog.close());
    const rows = [0, 1].map(index => {
      const current = friends[index]!;
      const trade = el("button", { class: "btn sm", type: "button", textContent: "Trocar", ariaLabel: `Trocar ${names[index]} por ${friend.displayName}` });
      trade.addEventListener("click", () => { dialog.close(); place(friend, index); });
      return el("div", { class: "row between watch-limit-row" },
        el("span", { class: "row" }, avatar({ ...current, id: current.id ?? current.username, avatar: current.avatar ?? null }),
          el("b", {}, [names[index], shortLiveTitle(current.live?.title)].filter(Boolean).join(", "))), trade);
    });
    dialog.append(el("div", { class: "stack" },
      el("h2", { id: titleId, textContent: "Você já assiste 2 lives" }),
      el("p", { class: "muted", textContent: `Feche uma para abrir a de ${friend.displayName}. O limite existe para não pesar no seu computador.` }),
      ...rows, el("div", { class: "row" }, cancel)));
    dialog.addEventListener("close", () => {
      if (limitDialog === dialog) limitDialog = null;
      dialog.remove();
      // O botão que abriu o diálogo pode ter sido escondido ao mostrar a tela de assistir: o foco vai para a tela selecionada.
      const target = [opener, selectors[selected]].find(node => node?.isConnected && node.getClientRects().length > 0 && !node.closest("[inert]"));
      (target ?? root).focus({ preventScroll: true });
    }, { once: true });
    limitDialog = dialog;
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
  }
  return layout;
}
