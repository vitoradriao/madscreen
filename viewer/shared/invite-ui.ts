import { ApiFailure, inviteCodeFrom, rememberInvite, type InvitePreview, type MadClient } from "./client";
import { banner, copyText, el, initials, svg, tint } from "./dom";
import { icon } from "./icons";

/** Página do link de convite. Com `live` (nome de usuário), o convite é para assistir: o navegador vem primeiro. */
export function createInviteLanding(client: MadClient, input: string, live?: string | null): HTMLElement {
  const root = el("main", { class: "invite-landing card stack" });
  let code: string;
  try { code = inviteCodeFrom(input, client.base); }
  catch (error) { root.append(banner("error", error instanceof Error ? error.message : "Convite inválido.")); return root; }
  root.append(el("h1", {}, "Você recebeu um convite"), el("p", { class: "small", role: "status", textContent: "Conferindo o convite…" }));
  void client.previewInvite(code).then(async preview => {
    const download = el("a", { class: "btn", textContent: "Baixar para Windows", ariaDisabled: "true" });
    const linux = el("a", { class: "btn", href: "https://github.com/vitoradriao/madscreen/releases/latest",
      textContent: "Ver versões para Linux" });
    const linuxFirst = /Linux/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent);
    const downloads = el("div", { class: "row wrap invite-downloads" }, ...(linuxFirst ? [linux, download] : [download, linux]));
    const hint = el("p", { class: "small muted", textContent: "Para transmitir a sua tela, instale o app. Depois de instalar, abra este link novamente para confirmar o convite." });
    const openApp = el("a", { class: "btn", href: `madscreen://invite/${code}`, textContent: "Abrir no app" });
    const web = el("a", { class: "btn primary", href: `/watch?invite=${encodeURIComponent(code)}${live ? `&u=${encodeURIComponent(live)}` : ""}`, textContent: live ? "Assistir pelo navegador" : "Entrar pelo navegador" });
    web.addEventListener("click", () => { rememberInvite(code, client.base); });
    const copy = el("button", { class: "btn sm", type: "button", textContent: "Copiar código" });
    const codeBox = el("input", { class: "input mono", defaultValue: code, readOnly: true });
    codeBox.setAttribute("aria-label", "Código do convite");
    copy.addEventListener("click", () => { void copyText(code).then(ok => { if (ok) copy.textContent = "Código copiado"; else { codeBox.focus(); codeBox.select(); } }); });
    const destination = preview.server ? `${preview.server.name}${preview.channel ? ` · # ${preview.channel.name}` : ""}` : null;
    const inviter = preview.inviter;
    const portrait = el("div", { class: "avatar", ariaHidden: "true" }, initials(inviter.displayName));
    portrait.style.setProperty("--tint", tint(inviter.id));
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
    if (directedLive) {
      hint.textContent = "Para assistir, entre com Discord ou com um nome. O convite fica guardado durante o login.";
    }
    web.prepend(svg(icon("play", "sm")));
    root.className = "invite-landing invite-page";
    root.replaceChildren(
      el("section", { class: "stack invite-copy" }, portrait, el("h1", { class: "display" }, heading),
        directedLive && destination ? el("p", { class: "lead muted" }, `${inviter.displayName} convidou você para ${destination}.`)
          : !preview.server ? el("p", { class: "lead muted" }, "Este convite adiciona vocês como amigos.") : null,
        el("div", { class: "stack invite-entry" }, web, openApp), downloads, hint),
      el("aside", { class: "card stack invite-summary" },
        el("h2", {}, preview.server?.name ?? "Convite pessoal"),
        preview.channel ? el("p", { class: "muted" }, `# ${preview.channel.name}`) : null,
        directedLive ? el("div", { class: "invite-locked", role: "note" },
          el("span", {}, "A imagem aparece depois que você entra")) : null,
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

export function createInviteManager(client: MadClient, serverId?: string): HTMLElement {
  const details = el("details", { class: "stack tight" });
  const list = el("div", { class: "stack tight" });
  const refresh = async (): Promise<void> => {
    try {
      const invites = await client.listInvites(serverId);
      list.replaceChildren(...invites.slice(0, 30).map(invite => {
        const active = !invite.revoked && invite.expires * 1000 > Date.now() && invite.uses < invite.max_uses;
        const copy = el("button", { class: "btn sm", type: "button", textContent: "Copiar", disabled: !active });
        copy.addEventListener("click", () => { void copyText(`${client.base}/i/${invite.code}`).then(ok => { copy.textContent = ok ? "Copiado" : "Não foi possível copiar"; }); });
        const revoke = el("button", { class: "btn sm", type: "button", textContent: "Revogar", disabled: !active });
        revoke.addEventListener("click", () => {
          revoke.disabled = true;
          void client.revokeInvite(invite.code).then(refresh).catch(error => {
            revoke.disabled = false;
            list.append(banner("error", error instanceof Error ? error.message : String(error)));
          });
        });
        return el("div", { class: "row" }, el("span", { class: "grow small", textContent: `${invite.code} · ${invite.uses}/${invite.max_uses} usos · até ${new Date(invite.expires * 1000).toLocaleDateString("pt-BR")}${invite.revoked ? " · revogado" : ""}` }), copy, revoke);
      }));
      if (!invites.length) list.append(el("p", { class: "small muted", textContent: "Nenhum convite criado." }));
    } catch (error) { list.replaceChildren(banner("error", error instanceof Error ? error.message : String(error))); }
  };
  details.append(el("summary", { class: "btn ghost", textContent: serverId ? "Gerenciar convites do servidor" : "Meus convites pessoais" }), list);
  details.addEventListener("toggle", () => { if (details.open) void refresh(); });
  return details;
}
