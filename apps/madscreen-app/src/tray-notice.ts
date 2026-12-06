import { banner, el } from "./dom";

/** Mantém a janela aberta até a primeira explicação ser confirmada. */
export function showTrayNotice(hide: () => Promise<void>, hasTray = true): void {
  if (document.querySelector("#tray-notice")) return;
  const previous = document.activeElement;
  const status = el("div", { class: "alerts" });
  const cancel = el("button", { class: "btn", type: "button", textContent: "Continuar no app" });
  const confirm = el("button", { class: "btn primary", type: "button", textContent: hasTray ? "Entendi, ir para a bandeja" : "Entendi, minimizar" });
  const dialog = el("dialog", { id: "tray-notice", class: "server-dialog" },
    el("div", { class: "stack" }, el("h2", { id: "tray-notice-title" }, hasTray ? "O madscreen continua na bandeja" : "O madscreen será minimizado"),
      el("p", {}, hasTray ? "Fechar a janela mantém sua transmissão e as lives abertas. Para voltar, clique no ícone do madscreen na bandeja."
        : "Sua sessão não tem bandeja disponível. Fechar a janela minimiza o app e mantém sua transmissão e as lives abertas."),
      hasTray ? el("div", { class: "taskbar", ariaLabel: "Bandeja do sistema" }, el("span", { class: "mine" }, "m."), el("span", {}, "Bandeja do sistema")) : null,
      el("p", {}, hasTray ? "No menu do ícone, use Encerrar live para parar a transmissão ou Sair para fechar o aplicativo."
        : "Abra a janela de novo pela barra de tarefas. Na sua live, use Abrir controle da live para ter os controles em uma janela menor."),
      el("div", { class: "row" }, cancel, confirm), status));
  dialog.setAttribute("aria-labelledby", "tray-notice-title");
  // O evento close é assíncrono; encerrar aqui deixa o diálogo removido assim que fechar.
  const finish = (): void => { dialog.remove(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  dialog.addEventListener("close", finish);
  cancel.addEventListener("click", () => { dialog.close(); finish(); });
  confirm.addEventListener("click", async () => {
    confirm.disabled = true;
    try { await hide(); dialog.close(); finish(); }
    catch { status.replaceChildren(banner("error", "Não foi possível recolher a janela. Tente novamente.")); }
    finally { confirm.disabled = false; }
  });
  document.body.append(dialog); dialog.showModal(); cancel.focus();
}
