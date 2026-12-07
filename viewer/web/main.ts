import { confirmInvite, createInviteLanding, inviteAppUrl } from "../shared/invite-ui";
import { ApiFailure, MadClient, clearPkce, clearInvite, inviteCodeFrom, pendingInvite, rememberInvite, type FriendView, type Snapshot } from "../shared/client";
import { banner, el, svg } from "../shared/dom";
import { icon } from "../shared/icons";
import { createLogin, createWatchLayout, avatar } from "../shared/ui";
import { createServers } from "../shared/servers-ui";

const client = new MadClient(location.origin);
const app = document.getElementById("app")!;
const params = new URLSearchParams(location.search);
const inviteMatch = /^\/i\/([^/]+)$/.exec(location.pathname);
let hub: { close(): void } | null = null;
let disposeWorkspace = (): void => {};
let renderVersion = 0;
let loginAbort: AbortController | null = null;
let startupInviteError = "";

function storedWatch(): string | null { try { return sessionStorage.getItem("ms.watch"); } catch { return null; } }
function rememberWatch(username: string | null): void {
  try { if (username) sessionStorage.setItem("ms.watch", username); else sessionStorage.removeItem("ms.watch"); } catch { /* Sem armazenamento: vale só nesta página. */ }
}
function topbar(right?: HTMLElement, invite = false): HTMLElement {
  const brand = invite
    ? el("div", { class: "brand invite-brand" }, el("span", { class: "invite-brand-mark", ariaHidden: "true" }, "m."), "madscreen")
    : el("div", { class: "brand" }, svg(icon("logo")), "madscreen");
  return el("header", { class: `topbar${invite ? " invite-topbar" : ""}` }, brand, right ?? null);
}
function mount(...nodes: HTMLElement[]): void {
  disposeWorkspace(); hub?.close(); hub = null; app.replaceChildren(...nodes);
}
function showLogin(): void {
  renderVersion++;
  loginAbort?.abort(); loginAbort = new AbortController();
  document.title = "madscreen · entrar";
  const holder = el("div", { class: "auth-card card" });
  const afterLogin = (): void => { clearPkce(); void showWorkspace(); };
  if (startupInviteError) holder.append(banner("error", startupInviteError));
  holder.append(createLogin(client, { openUrl: url => { location.href = url; }, onLoggedIn: afterLogin, ...(pendingInvite() ? { invite: pendingInvite() ?? undefined } : {}), signal: loginAbort.signal }));
  mount(topbar(), el("main", { class: "hero" }, el("div", { class: "fade-in" },
    el("h1", { class: "display", textContent: "Entrar no madscreen" }),
    el("p", { class: "lead", textContent: "Acesse seus servidores e transmissões." })), holder));
}

async function showWorkspace(): Promise<void> {
  if (!client.session) return showLogin();
  const version = ++renderVersion;
  loginAbort?.abort();
  try { await client.me(); }
  catch (error) { if (version !== renderVersion) return; if (error instanceof ApiFailure && error.status === 401) return showLogin(); }
  if (version !== renderVersion || !client.session) return;
  const user = client.session.user;
  document.title = "madscreen";
  const main = el("main", { class: "web-directory stack" });
  const alerts = el("div", { class: "stack tight" });
  if (startupInviteError) alerts.append(banner("error", startupInviteError));
  let disposed = false;
  let receivedSnapshot = false;
  let opened = false;
  // A live pedida sobrevive ao login pelo Discord, que sai e volta para a página.
  let wanted = params.get("u") ?? storedWatch();
  if (wanted) rememberWatch(wanted);
  const watchPanel = createWatchLayout(client, {
    onAdd: () => chooseAnother(),
    onWatchChange: stream => history.replaceState(null, "", `/watch?u=${encodeURIComponent(stream.username)}`),
    onBack: (destination, friendId) => {
      showDirectory();
      if (destination) servers.select(destination);
      servers.focusWatchReturn(friendId);
    },
  });
  const resume = el("button", { class: "btn sm", type: "button", textContent: "Voltar às transmissões" });
  resume.addEventListener("click", showWatching);
  const back = el("button", { class: "btn sm", type: "button", textContent: "Parar de assistir e voltar aos servidores" });
  const watching = el("div", { class: "stack web-watching" }, back, watchPanel.root);
  const servers = createServers(client, {
    watchLabel: username => watchPanel.actionLabel(username),
    watchCount: () => watchPanel.count,
    onWatch: open,
    onSnapshot: next => { receivedSnapshot = true; const loading = (client as { channelLoading?: boolean }).channelLoading === true; if (loading) servers.showChannelLoading(next); else update(next); },
  });
  function showDirectory(): void { watchPanel.setExpanded(false); watchPanel.stop(); servers.show(); opened = false; wanted = null; rememberWatch(null); history.replaceState(null, "", "/watch"); main.replaceChildren(alerts, servers.root); }
  function showWatching(): void {
    main.replaceChildren(watching);
    watchPanel.setExpanded(true);
    watchPanel.root.focus({ preventScroll: true });
  }
  function chooseAnother(): void { watchPanel.setExpanded(false); wanted = null; servers.show(); main.replaceChildren(alerts, resume, servers.root); }
  function open(stream: Pick<FriendView, "username" | "displayName">, alongside = false): void {
    opened = true; wanted = null; rememberWatch(null);
    watchPanel.watch(stream);
    if (alongside && watchPanel.count < 2) {
      if (resume.parentElement !== main) {
        chooseAnother();
        resume.focus();
      } else {
        servers.show();
      }
    } else {
      showWatching();
    }
    // Com duas lives, a terceira espera o diálogo de limite; Cancelar deixa a URL na live que já estava.
    if (watchPanel.actionLabel(stream.username) === "Voltar à transmissão") history.replaceState(null, "", `/watch?u=${encodeURIComponent(stream.username)}`);
  }
  back.addEventListener("click", showDirectory);
  const logout = el("button", { class: "btn ghost sm", type: "button", textContent: "Sair" });
  logout.addEventListener("click", () => { watchPanel.stop(); void client.logout().then(showLogin); });
  const chip = el("div", { class: "user-chip" }, avatar(user), el("span", { class: "small", textContent: user.displayName }), logout);
  main.append(alerts, servers.root);
  mount(topbar(chip), main);
  disposeWorkspace = () => { disposed = true; servers.dispose(); watchPanel.dispose(); };
  const update = (next: Snapshot): void => {
    if (disposed) return;
    servers.update(next);
    watchPanel.updateDirectory(next);
    if (wanted && !opened) {
      const username = wanted.toLowerCase();
      const stream = (next.servers ?? []).flatMap(server => server.channels.flatMap(channel => channel.live)).find(item => item.username === username);
      if (stream) open(stream);
    }
  };
  hub = client.connectHub({ onSnapshot: next => { receivedSnapshot = true; const loading = (client as { channelLoading?: boolean }).channelLoading === true; if (loading) servers.showChannelLoading(next); else update(next); },
    onState: connected => { if (!disposed) servers.setConnected(connected); },
    onAuthLost: () => { if (!disposed) void client.logout().then(showLogin); } });
  void client.servers().then(next => { if (!receivedSnapshot) update(next); }).catch(error => { if (!disposed && !receivedSnapshot) servers.showError(error); });
  const joinPending = async (): Promise<void> => {
    if (disposed || !pendingInvite()) return;
    alerts.replaceChildren(banner("info", "Conferindo o convite…"));
    try {
      const next = await client.completeInvite(confirmInvite);
      if (disposed || !next) return;
      receivedSnapshot = true;
      // Convite para assistir (`?u=`): a live abre assim que aparecer no servidor recém-acessado.
      update(next); if (next.destination) servers.select(next.destination);
      if (!opened) history.replaceState(null, "", wanted ? `/watch?u=${encodeURIComponent(wanted)}` : "/watch");
      alerts.replaceChildren(banner("ok", next.inviteStatus === "already_redeemed" ? "Este convite já foi usado por você. Nenhuma relação foi recriada; peça outro link se necessário." : next.destination ? `Você entrou em ${next.destination.serverName}.` : "Convite pessoal aceito. Abra Amigos para compartilhar."));
    } catch (error) {
      if (disposed) return;
      const retry = el("button", { class: "btn sm", type: "button", textContent: "Tentar novamente" });
      retry.addEventListener("click", () => { void joinPending(); });
      const dismiss = el("button", { class: "btn ghost sm", type: "button", textContent: "Descartar convite" });
      dismiss.addEventListener("click", () => { clearInvite(); alerts.replaceChildren(); });
      alerts.replaceChildren(banner("error", error instanceof Error ? error.message : "Não foi possível entrar no servidor."), el("div", { class: "row" }, retry, dismiss));
    }
  };
  void joinPending();
}

if (inviteMatch?.[1]) {
  let appLink: HTMLElement | undefined;
  try {
    appLink = el("a", { class: "invite-app-link", href: inviteAppUrl(inviteCodeFrom(inviteMatch[1], client.base)), textContent: "Já tenho o app" });
  } catch { /* Código inválido na URL: a página exibe o erro sem link no cabeçalho. */ }
  mount(topbar(appLink, true), createInviteLanding(client, inviteMatch[1], params.get("u")));
}
else {
  const invite = params.get("invite");
  if (invite) { try { rememberInvite(invite, client.base); } catch (error) { clearInvite(); startupInviteError = error instanceof Error ? error.message : "Convite inválido."; } }
  if (client.session) void showWorkspace(); else showLogin();
}
