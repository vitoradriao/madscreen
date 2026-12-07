import { ApiFailure, inviteCodeFrom, rememberInvite, type InvitePreview, type MadClient } from "./client";
import { banner, copyText, el, initials, svg, setTint } from "./dom";
import { icon } from "./icons";

export const inviteAppUrl = (code: string): string => `madscreen://invite/${code}`;

/** Página do link de convite. Com `live` (nome de usuário), o convite é para assistir: o navegador vem primeiro. */
export function createInviteLanding(client: MadClient, input: string, live?: string | null): HTMLElement {
  const root = el("main", { class: "invite-landing card stack" });
  let code: string;
  try { code = inviteCodeFrom(input, client.base); }
  catch (error) { root.append(banner("error", error instanceof Error ? error.message : "Convite inválido.")); return root; }
  root.append(el("h1", {}, "Você recebeu um convite"), el("p", { class: "small", role: "status", textContent: "Conferindo o convite…" }));
  void client.previewInvite(code).then(async preview => {
    const download = el("a", { textContent: "Baixar para Windows", ariaDisabled: "true" });
    const linux = el("a", { href: "https://github.com/vitoradriao/madscreen/releases/latest",
      textContent: "Baixar para Linux" });
    const linuxFirst = /Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent);
    const downloads = el("div", { class: "row wrap invite-downloads" },
      el("span", { class: "muted" }, "Ainda não tem o app?"),
      ...(linuxFirst ? [linux, download] : [download, linux]));
    const hint = el("p", { class: "small muted", textContent: "Para transmitir a sua tela, instale o app. Depois de instalar, abra este link novamente para confirmar o convite." });
    const openApp = el("a", { class: "btn", href: inviteAppUrl(code) }, svg(icon("appWindow", "sm")), "Abrir no app");
    const web = el("a", { class: "btn primary", href: `/watch?invite=${encodeURIComponent(code)}${live ? `&u=${encodeURIComponent(live)}` : ""}`, textContent: live ? "Assistir pelo navegador" : "Entrar pelo navegador" });
    web.addEventListener("click", () => { rememberInvite(code, client.base); });
    const copy = el("button", { class: "invite-copy-code", type: "button", textContent: "Copiar código" });
    const codeBox = el("input", { class: "input mono", defaultValue: code, readOnly: true });
    codeBox.setAttribute("aria-label", "Código do convite");
    copy.addEventListener("click", () => { void copyText(code).then(ok => { if (ok) copy.textContent = "Código copiado"; else { codeBox.focus(); codeBox.select(); } }); });
    const destination = preview.server ? `${preview.server.name}${preview.channel ? `, # ${preview.channel.name}` : ""}` : null;
    const inviter = preview.inviter;
    const portrait = el("div", { class: "avatar", ariaHidden: "true" }, initials(inviter.displayName));
    setTint(portrait, inviter.id);
    if (inviter.avatar) {
      const image = el("img", { src: inviter.avatar, alt: "", referrerPolicy: "no-referrer" });
      image.addEventListener("load", () => portrait.replaceChildren(image), { once: true });
    }
    const directedLive = Boolean(live && preview.server);
    const author = live?.toLowerCase() === inviter.username.toLowerCase() ? inviter.displayName : null;
    const heading = directedLive ? (author ? `Assistir à live de ${author}` : "Assistir à live")
      : preview.server ? `${inviter.displayName} convidou você para ${preview.server.name}`
        : `Adicionar ${inviter.displayName} no madscreen`;
    const terms = `Válido até ${new Date(preview.expiresAt * 1000).toLocaleDateString("pt-BR")}. Restam ${preview.maxUses - preview.uses} usos.`;
    const liveCount = preview.server?.liveCount;
    const showLocked = Boolean(preview.server) && (typeof liveCount === "number" ? liveCount > 0 : directedLive);
    const serverCounts = preview.server ? [
      typeof preview.server.memberCount === "number"
        ? `${preview.server.memberCount} ${preview.server.memberCount === 1 ? "membro" : "membros"}`
        : "",
      typeof liveCount === "number" && liveCount > 0
        ? `${liveCount} ao vivo agora`
        : "",
    ].filter(Boolean) : [];
    let summaryHead: HTMLElement;
    if (preview.server) {
      const words = preview.server.name.split(/\s+/).filter(word => word && !["de", "do", "da", "das", "dos", "e"].includes(word.toLowerCase()));
      const markText = (words.length > 1 ? `${words[0]![0]}${words.at(-1)![0]}` : (words[0] ?? "").slice(0, 2)).toUpperCase();
      const mark = el("div", { class: "invite-server-mark", ariaHidden: "true" }, markText);
      setTint(mark, preview.server.id);
      summaryHead = el("div", { class: "row invite-server-head" },
        mark,
        el("div", { class: "stack tight grow" },
          el("h2", {}, preview.server.name),
          serverCounts.length ? el("p", { class: "small muted" }, serverCounts.join(", ")) : null));
    } else {
      summaryHead = el("h2", {}, "Convite pessoal");
    }
    if (showLocked) portrait.classList.add("host-live");
    if (showLocked || directedLive) {
      hint.textContent = "Para assistir, você entra com Discord ou com um nome. O convite fica guardado durante o login.";
    }
    web.textContent = (showLocked || live) ? "Assistir pelo navegador" : "Entrar pelo navegador";
    web.prepend(svg(icon("play", "sm")));
    const lead = directedLive && destination
      ? `${inviter.displayName} convidou você para ${destination}.`
      : preview.server && showLocked
        ? `${inviter.displayName} está ao vivo agora. Entre para assistir e para compartilhar a sua tela com o grupo.`
        : preview.server
          ? "Entre para ver as lives e compartilhar a sua tela com o grupo."
          : "Este convite adiciona vocês como amigos.";
    root.className = "invite-landing invite-page";
    root.replaceChildren(
      el("section", { class: "stack invite-copy" }, portrait, el("h1", { class: "display" }, heading),
        el("p", { class: "lead muted" }, lead),
        el("div", { class: "stack invite-entry" }, web, openApp), downloads, hint),
      el("aside", { class: "card stack invite-summary" },
        summaryHead,
        showLocked ? el("div", { class: "invite-locked", role: "note" },
          el("span", { class: "invite-locked-pill" }, svg(icon("lock", "sm")), "A imagem aparece depois que você entra")) : null,
        el("p", { class: "small muted" }, terms),
        el("div", { class: "row invite-code" }, codeBox, copy)));
    try {
      const info = await client.request<{ downloadAvailable: boolean }>("GET", "/app/info", undefined, false);
      if (info.downloadAvailable) {
        download.href = "/download/windows";
        download.removeAttribute("aria-disabled");
      }
      else {
        download.setAttribute("aria-disabled", "true");
        hint.textContent = "O instalador ainda não está disponível por aqui. Assista pelo navegador ou peça o instalador a quem convidou.";
      }
    } catch {
      download.setAttribute("aria-disabled", "true");
      hint.textContent = "Não foi possível consultar o download. Você ainda pode abrir o app instalado ou assistir pelo navegador.";
    }
  }).catch(error => {
    const unavailable = error instanceof ApiFailure && (error.status === 404 || error.status === 410);
    root.replaceChildren(el("h1", {}, unavailable ? "Este convite não vale mais" : "Não foi possível abrir o convite"),
      el("p", { class: "banner", role: "status" }, unavailable ? "Peça um novo a quem convidou."
        : error instanceof Error ? error.message : "Confira o link do convite."),
      el("a", { class: "btn", href: "/watch", textContent: "Abrir madscreen" }));
  });
  return root;
}

export function confirmInvite(preview: InvitePreview): Promise<boolean> {
  return new Promise(resolve => {
    const dialog = el("dialog", { class: "server-dialog" });
    const title = el("h2", { id: `invite-${crypto.randomUUID()}`, textContent: preview.kind === "personal" ? `Adicionar ${preview.inviter.displayName}?` : `Entrar em ${preview.server?.name ?? "servidor"}?` });
    dialog.setAttribute("aria-labelledby", title.id);
    const accept = el("button", { class: "btn primary", type: "button", textContent: preview.kind === "personal" ? "Aceitar amizade" : "Entrar no servidor" });
    const cancel = el("button", { class: "btn", type: "button", textContent: "Agora não" });
    let accepted = false;
    accept.addEventListener("click", () => { accepted = true; dialog.close(); });
    cancel.addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => { dialog.remove(); resolve(accepted); }, { once: true });
    dialog.append(title, el("p", { textContent: preview.kind === "personal" ? "Este convite cria somente a amizade. Você escolhe com quem compartilhar." : "Este convite dá acesso somente a este servidor. Nenhuma amizade será criada." }), el("div", { class: "row" }, cancel, accept));
    document.body.append(dialog); dialog.showModal(); cancel.focus();
  });
}

export interface InviteManagerOptions {
  embedded?: boolean;
  signal?: AbortSignal;
  onRefreshReady?(refresh: () => Promise<void>): void;
}

export function createInviteManager(client: MadClient, serverId?: string, options: InviteManagerOptions = {}): HTMLElement {
  const embedded = options.embedded === true;
  const list = el("div", { class: "stack tight" });
  const errorBox = el("div", { class: "stack tight" });
  const noticeBox = el("div", { class: "stack tight" });
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let noticeSerial = 0;
  const hideNotice = (serial: number): void => {
    if (serial !== noticeSerial) return;
    clearTimeout(noticeTimer);
    noticeTimer = undefined;
    noticeBox.replaceChildren();
  };
  const clearNotice = (): void => {
    noticeSerial++;
    clearTimeout(noticeTimer);
    noticeTimer = undefined;
    noticeBox.replaceChildren();
  };
  const showNotice = (code: string, undoToken: string | undefined, focusNotice: boolean): void => {
    clearNotice();
    const serial = noticeSerial;
    const undo = undoToken === undefined ? null : el("button", { class: "btn sm", type: "button", textContent: "Desfazer" });
    if (undo) undo.dataset.focusNotice = "undo-invite";
    const notice = el("div", { class: "row invite-undo-notice", role: "status", tabIndex: -1 }, el("span", { textContent: "Convite revogado" }), undo);
    noticeBox.replaceChildren(notice);
    noticeTimer = setTimeout(() => hideNotice(serial), 5000);
    if (focusNotice) (undo ?? notice).focus();
    if (!undo || undoToken === undefined) return;
    undo.addEventListener("click", () => {
      if (undo.disabled) return;
      undo.disabled = true;
      errorBox.replaceChildren();
      void client.restoreInvite(code, undoToken)
        .then(() => {
          if (options.signal?.aborted) return;
          hideNotice(serial);
          return refresh();
        })
        .catch(error => {
          if (options.signal?.aborted || serial !== noticeSerial) return;
          hideNotice(serial);
          errorBox.replaceChildren(banner("error", error instanceof Error ? error.message : "Não foi possível desfazer a revogação."));
        });
    });
  };
  let refreshVersion = 0;
  const isActive = (invite: { revoked: number; expires: number; uses: number; max_uses: number }): boolean =>
    !invite.revoked && invite.expires * 1000 > Date.now() && invite.uses < invite.max_uses;
  const refresh = async (): Promise<void> => {
    const version = ++refreshVersion;
    try {
      const invites = await client.listInvites(serverId);
      if (version !== refreshVersion || options.signal?.aborted) return;
      errorBox.replaceChildren();
      const visible = (embedded ? invites.filter(isActive) : invites).slice(0, 30);
      list.replaceChildren(...visible.map(invite => {
        const active = isActive(invite);
        const copy = el("button", { class: "btn sm", type: "button", textContent: "Copiar", disabled: !active });
        copy.addEventListener("click", () => { void copyText(`${client.base}/i/${invite.code}`).then(ok => { copy.textContent = ok ? "Copiado" : "Não foi possível copiar"; }); });
        const revoke = el("button", { class: "btn sm", type: "button", textContent: "Revogar", disabled: !active });
        revoke.addEventListener("click", () => {
          const hadFocus = document.activeElement === revoke;
          revoke.disabled = true;
          errorBox.replaceChildren();
          const row = revoke.closest<HTMLElement>(".invite-active-row");
          void client.revokeInvite(invite.code)
            .then(result => {
              if (options.signal?.aborted) return;
              if (!embedded) return refresh();
              row?.remove();
              if (!list.querySelector(".invite-active-row") && !list.querySelector(".invite-empty")) {
                list.append(el("p", { class: "small muted invite-empty", textContent: "Nenhum convite ativo." }));
              }
              showNotice(invite.code, result?.undoToken, hadFocus);
            })
            .catch(error => {
              if (options.signal?.aborted) return;
              revoke.disabled = false;
              errorBox.replaceChildren(banner("error", error instanceof Error ? error.message : String(error)));
            });
        });
        if (embedded) {
          const creator = invite.creator ?? null;
          const own = creator !== null && creator.id === client.session?.user.id;
          const author = creator ? (own ? "Seu" : creator.displayName) : "Autor indisponível";
          const portrait = el("div", { class: "avatar", ariaHidden: "true" }, creator ? initials(creator.displayName) : "?");
          if (creator) setTint(portrait, creator.id);
          if (creator?.avatar) {
            const image = el("img", { src: creator.avatar, alt: "", referrerPolicy: "no-referrer" });
            image.addEventListener("load", () => portrait.replaceChildren(image), { once: true });
          }
          const date = new Date(invite.expires * 1000);
          const until = `${String(date.getDate()).padStart(2, "0")}/${String(date.getMonth() + 1).padStart(2, "0")}`;
          return el("div", { class: "row invite-active-row" }, portrait,
            el("div", { class: "stack tight grow" },
              el("strong", { textContent: `${author}, ${invite.code}` }),
              el("span", { class: "small muted", textContent: `usado por ${invite.uses} de ${invite.max_uses}, até ${until}` })),
            revoke);
        }
        return el("div", { class: "row" }, el("span", { class: "grow small", textContent: `${invite.code}, ${invite.uses}/${invite.max_uses} usos, até ${new Date(invite.expires * 1000).toLocaleDateString("pt-BR")}${invite.revoked ? ", revogado" : ""}` }), copy, revoke);
      }));
      if (!visible.length) list.append(el("p", { class: "small muted invite-empty", textContent: embedded ? "Nenhum convite ativo." : "Nenhum convite criado." }));
    } catch (error) {
      if (version !== refreshVersion || options.signal?.aborted) return;
      list.replaceChildren();
      errorBox.replaceChildren(banner("error", error instanceof Error ? error.message : String(error)));
    }
  };
  options.onRefreshReady?.(refresh);
  if (embedded) {
    const headingId = `invite-active-${crypto.randomUUID()}`;
    const section = el("section", { class: "stack tight invite-active-section" },
      el("div", { class: "row invite-active-head" },
        el("h3", { id: headingId, class: "eyebrow grow", textContent: "Convites ativos" }),
        el("span", { class: "small muted", textContent: "só dono e admin veem" })),
      list,
      noticeBox,
      errorBox);
    section.setAttribute("aria-labelledby", headingId);
    options.signal?.addEventListener("abort", clearNotice, { once: true });
    void refresh();
    return section;
  }
  const details = el("details", { class: "stack tight" },
    el("summary", { class: "btn ghost", textContent: serverId ? "Gerenciar convites" : "Meus convites pessoais" }),
    list,
    errorBox);
  details.addEventListener("toggle", () => { if (details.open) void refresh(); });
  return details;
}
