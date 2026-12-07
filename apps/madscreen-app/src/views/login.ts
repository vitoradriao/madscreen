import { clearPkce } from "@shared/client";
import { icon } from "@shared/icons";
import { createLogin } from "@shared/ui";
import { el, svg } from "../dom";
import { client, openExternal } from "../session";

const showcaseItems: [string, string, string, string][] = [
  ["Bruno", "Neon Run", "live-neon", "av-bruno"],
  ["Carol", "Vale Antigo", "live-vale", "av-carol"],
  ["Davi", "Areia Vermelha", "live-areia", "av-davi"],
];

/** Tela Entrar: Discord/Google abrem o navegador; o app recebe a sessão por polling seguro. */
export function createLoginScreen(onDone: () => void, signal?: AbortSignal): HTMLElement {
  const holder = el("div", { class: "auth-card card" });
  const defaultTitle = "Compartilhe a tela e o som do jogo com seus amigos";
  const defaultLead = "Lives privadas no seu servidor. Quem está jogando não é interrompido.";
  const title = el("h1", { class: "display" }, defaultTitle);
  const lead = el("p", { class: "lead", textContent: defaultLead });
  const afterLogin = (): void => { clearPkce(); onDone(); };
  const showcase = el("figure", { class: "login-showcase" },
    el("figcaption", { class: "small muted" }, svg(icon("layoutGrid", "sm")), "Assim fica o seu servidor: as lives como imagem, lado a lado"),
    el("div", { class: "login-showcase-row", ariaHidden: "true" }, ...showcaseItems.map(([name, game, shot, face]) =>
      el("div", { class: "login-showcase-tile" },
        el("div", { class: "login-showcase-shot" }, el("img", { src: `/vitrine/${shot}.jpg`, alt: "" }), el("span", { class: "badge live" }, "Ao vivo")),
        el("div", { class: "login-showcase-who" }, el("img", { src: `/vitrine/${face}.jpg`, alt: "" }), el("b", {}, name), el("span", {}, game))))));
  holder.append(createLogin(client, { openUrl: (url) => openExternal(url), onLoggedIn: afterLogin,
    ...(signal ? { signal } : {}) }));
  const screen = el(
    "div",
    { class: "login-screen" },
    el("div", { class: "login-brand" }, el("span", { class: "directory-brand", ariaHidden: "true" }, "m."), "madscreen"),
    el(
      "main",
      { class: "login-body" },
      el(
        "div",
        { class: "fade-in" },
        title, lead, showcase,
      ),
      holder,
    ),
  );
  return screen;
}
