import { strict as assert } from "node:assert";
import { writeFile } from "node:fs/promises";
import path from "node:path";

export async function checkWatch({ evaluate, send, viewport, output }) {
  const mount = (app = true) => evaluate(`window.watch?.dispose(); window.watch = window.mountWatch(${app}); true`);
  const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const press = async (key, keyCode, code = key.length === 1 ? "Key" + key.toUpperCase() : key) => {
    const event = { key, code, windowsVirtualKeyCode: keyCode };
    await send("Input.dispatchKeyEvent", { ...event, type: "keyDown", text: key === "Enter" ? "\r" : key.length === 1 ? key : "" });
    await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  };
  const move = (x, y) => send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  const wait = ms => evaluate(`new Promise(resolve => setTimeout(resolve, ${ms}))`);
  const until = async (expression, label) => {
    const ok = await evaluate(`new Promise(resolve => { const end = performance.now() + 3000;
      const tick = () => (${expression}) ? resolve(true) : performance.now() > end ? resolve(false) : setTimeout(tick, 20); tick(); })`);
    assert.ok(ok, "Tempo esgotado: " + label);
  };
  const focused = () => evaluate("document.activeElement.dataset.focuskey ?? document.activeElement.getAttribute('aria-label') ?? document.activeElement.className");
  const idle = () => evaluate(`${q(".watch-immersive-stage")}.classList.contains("watch-idle")`);
  const shot = async name => {
    const image = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(path.join(output, `watch-${name}.png`), Buffer.from(image.data, "base64"));
  };
  const open = async (name = "bruno") => {
    await evaluate(`${q(`[data-focuskey="watch-${name}"]`)}.focus()`);
    await press("Enter", 13);
    await evaluate(`window.watch.tracks(${JSON.stringify(name)}); true`);
    await until(`${q(".watch-panel")}?.dataset.state === "playing" && ${q(".watch-immersive-stage video")}?.videoHeight > 0`, "live tocando");
  };
  /** Elementos visíveis da live: dentro da janela e sem sobreposição entre topo, pílula, dicas e seletor. */
  const layout = () => evaluate(`(() => {
    const box = node => { const r = node.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
    const stage = document.querySelector(".watch-immersive-stage");
    const parts = [".player-top", ".controls", ".watch-shortcuts", ".watch-alongside-picker", "#titlebar"]
      .map(selector => [selector, document.querySelector(selector)])
      .filter(([, node]) => node && !node.hidden && getComputedStyle(node).display !== "none")
      .map(([selector, node]) => [selector, box(node)]);
    const inside = parts.every(([, [l, t, r, b]]) => l >= 0 && t >= 0 && r <= innerWidth && b <= innerHeight);
    const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
    // A barra de título fica de propósito sobre a folga direita do topo.
    const overlaps = parts.flatMap(([a, ra], i) => parts.slice(i + 1).filter(([, rb]) => hit(ra, rb)).map(([b]) => a + "×" + b))
      .filter(pair => pair !== ".player-top×#titlebar");
    const clipped = [...stage.querySelectorAll(".player-top *, .controls *, .watch-alongside-picker *")].filter(node => {
      if (node.closest("[hidden]") || getComputedStyle(node).display === "none" || node.matches("svg *")) return false;
      const own = node.getBoundingClientRect(), hostNode = node.closest(".player-top, .controls, .watch-alongside-picker"), host = hostNode.getBoundingClientRect();
      const slack = 1;
      return own.width > 0 && (own.left < host.left - slack || own.right > host.right + slack || own.top < host.top - 1 || own.bottom > host.bottom + 1);
    }).map(node => node.className || node.tagName);
    return { stage: box(stage), parts: Object.fromEntries(parts), inside, overlaps, clipped };
  })()`);

  await viewport(1440, 900);
  await evaluate("document.documentElement.dataset.theme = 'dark'; document.getElementById('app-browser-qa').disabled = false; document.getElementById('web-browser-qa').disabled = true");
  // A minificação do instalador converte 2500ms em 2.5s.
  await evaluate('document.documentElement.style.setProperty("--controls-idle", "2.5s")');
  await mount();
  await open();
  assert.equal(await evaluate(`!document.fullscreenElement && !${q("[data-window-fs]")}`), true,
    "Assistir não aciona tela cheia");
  const opened = await evaluate(`(() => ({
    immersive: !!${q(".watch-layout.watch-immersive")},
    page: window.watch.page(),
    back: ${q(".watch-immersive-stage .player-top > .btn:last-child")}.textContent,
    name: ${q(".watch-immersive-stage .who h2")}.textContent,
    meta: ${q(".watch-metadata")}.textContent,
    viewers: ${q(".watch-spectators > span:last-child")}.textContent,
    rail: getComputedStyle(${q(".directory-rail")}).visibility,
    glass: [...document.querySelectorAll(".watch-immersive-stage .glass")].map(node => node.classList[0]),
    titlebarLeft: ${q("#titlebar")}.getBoundingClientRect().left,
    starts: window.watch.starts("bruno"),
  }))()`);
  assert.deepEqual({ ...opened, meta: opened.meta.split(", ")[0] }, {
    immersive: true, page: "watch", back: "# geral", name: "Bruno", meta: "Neon Run — capítulo 4", viewers: "3 assistindo",
    rail: "hidden", glass: ["who", "watch-spectators", "btn", "controls", "watch-alongside-picker"], titlebarLeft: 720, starts: 1,
  });
  await evaluate("window.watch.presence(false)");
  assert.equal(await evaluate(`document.querySelectorAll('.watch-spectator-avatars .avatar').length`), 1, "Mostra a presença identificada");
  await evaluate("window.watch.presence(true)");
  assert.equal(await evaluate(`document.querySelectorAll('.watch-spectator-avatars .avatar').length`), 0, "Não atribui presença a nomes ambíguos");
  await evaluate("window.watch.update(['bruno', 'carol', 'davi'])");
  // Teatro ocupa a janela; números técnicos ficam apenas em Detalhes.
  const theater = await evaluate(`(() => {
    const stage = ${q(".watch-immersive-stage")}.getBoundingClientRect();
    return { height: Math.round(stage.height), stats: !!document.querySelector('.player-stats, .watch-resolution') };
  })()`);
  assert.deepEqual(theater, { height: 900, stats: false }, "Modo teatro");
  await evaluate(`${q(".server-page")}.scrollTop = 0; true`);
  const full = await layout();
  assert.ok(full.inside && !full.overlaps.length && !full.clipped.length, JSON.stringify(full));

  // Tempo de inatividade: 2,5 s sem mouse; com movimento reduzido a transição é imediata, sem ele usa --dur-slow.
  await evaluate(`${q(".watch-layout")}.focus(); true`);
  await move(700, 400);
  await wait(2300);
  assert.equal(await idle(), false, "Com a duração em segundos, antes de 2,5 s os controles continuam");
  await wait(400);
  assert.equal(await idle(), true, "Depois de 2,5 s sem mouse os controles somem");
  const hidden = await evaluate(`[".player-top", ".controls", ".watch-shortcuts", "#titlebar"].map(selector => getComputedStyle(document.querySelector(selector)).opacity)`);
  assert.deepEqual(hidden, ["0", "0", "0", "1"], "No teatro a barra de título fica fora do vídeo e não some");
  assert.equal(await evaluate(`getComputedStyle(${q(".controls")}).transitionDuration`), "0s");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  assert.equal(await evaluate(`getComputedStyle(${q(".controls")}).transitionDuration`), "0.24s");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await move(720, 420);
  assert.equal(await idle(), false, "Movimento revela os controles");
  await evaluate('document.documentElement.style.removeProperty("--controls-idle")');

  // Tab revela e o foco de teclado segura os controles.
  await wait(2700);
  assert.equal(await idle(), true);
  await press("Tab", 9);
  assert.equal(await idle(), false, "Tab revela os controles");
  assert.equal(await focused(), "Voltar ao canal geral");
  await wait(2700);
  assert.equal(await idle(), false, "Com foco de teclado dentro, não somem");
  await shot("foco-voltar-1440");

  // M, I, L e Esc em ordem: Esc fecha primeiro o que estiver aberto.
  const muteLabel = () => evaluate(`${q(".audio-ctl > .btn")}.getAttribute("aria-label")`);
  const before = await muteLabel();
  await press("m", 77);
  assert.notEqual(await muteLabel(), before, "M alterna o som");
  await press("m", 77);
  assert.equal(await muteLabel(), before);
  const help = () => evaluate(`(() => { const node = ${q(".watch-diagnostics[open]")}; if (!node) return null;
    const r = node.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; })()`);
  const scrollBefore = await evaluate(`${q(".server-page")}.scrollHeight`);
  // Imagem chegando como na tela 09: 1080p, 60 fps e cerca de 5,8 Mb/s.
  await evaluate(`window.qaPaint = setInterval(window.watch.paint, 50); window.qaVideoStats = (start => () => { const s = (performance.now() - start) / 1000;
    return { framesDecoded: 60 + Math.round(s * 60), bytesReceived: 1000 + Math.round(s * 725000), frameWidth: 1920, frameHeight: 1080 }; })(performance.now()); true`);
  await until(`(() => {
    const [size, fps] = document.querySelectorAll(".watch-diagnostics dd");
    return size?.textContent === "1920 × 1080" && Math.abs(parseFloat(fps?.textContent) - 60) <= 1;
  })()`, "estatísticas da imagem");
  await press("i", 73);
  assert.equal(await help(), true, "I abre os detalhes inteiros na janela");
  // Tela 09: vidro de 352 px à direita, sobre o vídeo, com o i marcado e o foco no X.
  const details = await evaluate(`(() => {
    const panel = ${q(".watch-diagnostics[open]")}, stage = ${q(".watch-immersive-stage")}.getBoundingClientRect(), r = panel.getBoundingClientRect();
    const info = ${q(".watch-info")}, style = getComputedStyle(info), pill = ${q(".watch-immersive-stage .controls")}.getBoundingClientRect();
    const copy = panel.querySelector(".watch-help-actions > .btn").getBoundingClientRect();
    return { glass: panel.classList.contains("glass"), width: Math.round(r.width), over: r.right <= stage.right && r.left >= stage.left && r.top >= stage.top && r.bottom <= stage.bottom,
      clearOfPill: r.right <= pill.left || r.left >= pill.right || r.bottom <= pill.top || r.top >= pill.bottom, copyVisible: copy.top >= r.top && copy.bottom <= r.bottom - 1,
      scroll: ${q(".server-page")}.scrollHeight, expanded: info.getAttribute("aria-expanded"), filled: style.backgroundColor !== "rgba(0, 0, 0, 0)",
      sections: [...panel.querySelectorAll("h3")].map(node => node.textContent), rows: [...panel.querySelectorAll("dt")].map(node => node.textContent),
      health: panel.querySelector(".watch-health").dataset.state, tips: panel.querySelectorAll(".watch-tips p").length };
  })()`);
  // Tela 09: o painel desce ao lado da barra de controles, sem cobrir, e mostra Fonte quando a live informa.
  assert.deepEqual(details, { glass: true, width: 352, over: true, clearOfPill: true, copyVisible: true, scroll: scrollBefore, expanded: "true", filled: true,
    sections: ["Imagem", "Som", "Se algo der errado"], rows: ["Resolução", "Decodificação", "Composição", "Recebendo", "RTT ao servidor", "Perdidos", "NACK no intervalo", "Som", "Fonte"], health: "online", tips: 2 }, "Detalhes da live");
  assert.match(await focused(), /^Fechar detalhes/);
  await shot("ajuda-1440");
  // Copiar: o rótulo vira "Copiado" e volta depois de 2 s.
  await evaluate(`Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.copiedDiagnostic = text; } } }); true`);
  const copyButton = q(".watch-diagnostics[open] .watch-help-actions > .btn");
  await evaluate(`${copyButton}.click(); true`);
  await until(`${copyButton}.textContent === "Copiado"`, "rótulo Copiado");
  assert.deepEqual(await evaluate(`Object.keys(JSON.parse(window.copiedDiagnostic).environment)`), ["system", "webview", "userAgent"]);
  await wait(2100);
  assert.equal(await evaluate(`${copyButton}.textContent`), "Copiar diagnóstico", "Copiado volta ao rótulo após 2 s");
  // Imagem parada: o ponto vira aviso e a frase diz desde quando.
  await evaluate(`clearInterval(window.qaPaint); window.qaVideoStats = (last => () => last)(window.qaVideoStats()); true`);
  await until(`${q(".watch-diagnostics[open] .watch-health")}.dataset.state === "warn"`, "aviso de imagem travando");
  assert.match(await evaluate(`${q(".watch-diagnostics[open] .watch-health")}.textContent`), /^Sem novos quadros desde \d\d:\d\d$/);
  await evaluate(`${q(".watch-diagnostics[open] .watch-help-close")}.focus(); true`);
  await press("Escape", 27);
  assert.equal(await help(), null, "Esc fecha os detalhes antes de sair");
  assert.match(await focused(), /^Detalhes da live/);
  assert.equal(await evaluate(`${q(".watch-info")}.getAttribute("aria-expanded")`), "false");
  await press("l", 76);
  assert.deepEqual(await evaluate(`(() => ({
    open: !${q(".watch-alongside-picker")}.hidden,
    expanded: ${q(".watch-alongside")}.getAttribute("aria-expanded"),
    title: ${q(".watch-alongside-picker strong")}.textContent,
    choices: [...document.querySelectorAll(".watch-alongside-choice b")].map(node => node.textContent),
    focused: document.activeElement.classList.contains("watch-alongside-choice"),
  }))()`), { open: true, expanded: "true", title: "Abrir ao lado de Bruno", choices: ["Carol", "Davi"], focused: true });
  await wait(2700);
  assert.equal(await idle(), false, "Seletor aberto mantém os controles");
  const picker = await layout();
  assert.ok(picker.inside && !picker.overlaps.length && !picker.clipped.length, JSON.stringify(picker));
  await move(900, 300);
  await shot("seletor-1440");
  await press("Escape", 27);
  assert.equal(await evaluate(`${q(".watch-alongside-picker")}.hidden`), true, "Esc fecha o seletor antes de sair");
  assert.equal(await focused(), "Assistir outra ao lado");

  // Segunda live encerrada antes do clique não abre; a que continua abre ao lado sem refazer a primeira.
  await press("l", 76);
  await evaluate("window.watch.update(['bruno', 'davi'])");
  const carolStarts = await evaluate("window.watch.starts('carol')");
  await evaluate(`[...document.querySelectorAll(".watch-alongside-choice")].find(node => node.querySelector("b").textContent === "Carol").click()`);
  assert.match(await evaluate(`${q(".watch-alongside-picker [role=status]")}.textContent`), /terminou/);
  assert.equal(await evaluate("window.watch.starts('carol')"), carolStarts, "Live encerrada não abre conexão");
  await evaluate(`[...document.querySelectorAll(".watch-alongside-choice")].find(node => node.querySelector("b").textContent === "Davi").click()`);
  await evaluate("window.watch.tracks('davi'); true");
  await until(`!${q(".watch-layout.watch-immersive")} && [...document.querySelectorAll(".watch-panel")].every(node => node.dataset.state === "playing")`, "duas lives");
  assert.equal(await evaluate("window.watch.starts('bruno')"), 1, "Abrir ao lado não refaz a primeira conexão");
  await evaluate(`[...document.querySelectorAll(".watch-panel")][1].querySelector(".watch-leave").click()`);
  await until(`!!${q(".watch-layout.watch-immersive")}`, "volta a uma live na janela");

  // Canal sem outra live.
  await evaluate("window.watch.update(['bruno'])");
  await press("l", 76);
  assert.match(await evaluate(`${q(".watch-alongside-picker [role=status]")}.textContent`), /Nenhuma outra live/);
  await press("Escape", 27);

  // F entra e Esc sai da tela cheia sem refazer a conexão.
  const stream = await evaluate(`(window.qaStream = ${q(".watch-immersive-stage video")}.srcObject, true)`);
  assert.ok(stream);
  await press("f", 70);
  await until(`document.fullscreenElement === ${q(".watch-immersive-stage")}`, "tela cheia");
  await evaluate("document.activeElement.blur(); true");
  await wait(2700);
  assert.equal(await idle(), true, "Na tela cheia os controles somem sem mouse");
  await evaluate(`document.documentElement.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }))`);
  assert.equal(await idle(), false, "Na tela cheia o mouse em qualquer ponto da janela traz os controles");
  await wait(2700);
  assert.equal(await idle(), true, "Na tela cheia os controles somem de novo quando o mouse para");
  await press("Escape", 27);
  await until("!document.fullscreenElement", "sair da tela cheia");
  assert.deepEqual(await evaluate(`(() => {
    const stage = ${q(".watch-immersive-stage")};
    const button = stage.querySelector(".player-fullscreen");
    stage.setAttribute("data-window-fs", "");
    stage.dispatchEvent(new Event("fullscreenchange"));
    const entered = button.getAttribute("aria-label");
    stage.removeAttribute("data-window-fs");
    stage.dispatchEvent(new Event("fullscreenchange"));
    return [entered, button.getAttribute("aria-label")];
  })()`), ["Sair da tela cheia: Bruno", "Tela cheia: Bruno"], "Janela cheia sem o elemento também troca o botão");
  assert.deepEqual(await evaluate(`({ same: ${q(".watch-immersive-stage video")}.srcObject === window.qaStream, starts: window.watch.starts("bruno"), page: window.watch.page() })`),
    { same: true, starts: 1, page: "watch" }, "Tela cheia não refaz a conexão nem sai da live");

  // Segura as respostas da janela para testar comandos durante entrada e saída.
  const mockWindow = () => evaluate(`(() => {
    const saved = window.__TAURI_INTERNALS__;
    window.qaFullscreen = { calls: [], commands: [], pending: [], restore() { window.__TAURI_INTERNALS__ = saved; } };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" } },
      invoke(command, args) {
        const name = command.split("|")[1];
        window.qaFullscreen.commands.push(name === "set_fullscreen" ? name + ":" + args.value : name);
        if (name === "set_fullscreen") {
          window.qaFullscreen.calls.push(args.value);
          return new Promise((resolve, reject) => window.qaFullscreen.pending.push(ok => {
            if (ok) resolve();
            else reject(new Error("Falha simulada do comando de janela"));
          }));
        }
        return Promise.resolve(name === "is_maximized");
      }
    };
  })()`);
  await mockWindow();
  const calls = () => evaluate("window.qaFullscreen.calls");
  const reply = (ok = true) => evaluate(`window.qaFullscreen.pending.shift()(${ok}); true`);
  const pending = message => until("window.qaFullscreen.pending.length === 1", message);
  await press("f", 70);
  await pending("entrada nativa pendente");
  await press("f", 70);
  await evaluate("window.watch.showDirectory(); true");
  assert.deepEqual(await calls(), [true], "F não sobrepõe a entrada e recolher aguarda sua conclusão");
  await reply();
  await until("window.qaFullscreen.calls.length === 2", "recolher agenda a saída");
  assert.equal(await evaluate(`!!${q("[data-window-fs]")}`), true, "Marca fica enquanto a saída está pendente");
  await reply();
  await until(`!${q("[data-window-fs]")}`, "recolher limpa tela cheia");

  await evaluate(`${q('[data-focuskey="watch-bruno"]')}.click(); true`);
  await until(`!!${q(".watch-immersive-stage")}`, "volta à live recolhida");
  await press("f", 70);
  await pending("nova entrada pendente");
  await press("Escape", 27);
  await reply();
  await until("window.qaFullscreen.calls.length === 4", "Esc agenda a saída");
  await press("Escape", 27);
  await press("f", 70);
  assert.deepEqual(await calls(), [true, false, true, false], "Esc e F repetidos não sobrepõem a saída");
  await reply(false);
  assert.equal(await evaluate(`${q(".player-fullscreen")}.getAttribute("aria-label")`), "Sair da tela cheia: Bruno",
    "Falha na saída mantém a marca e o botão de sair da tela cheia");
  await press("Escape", 27);
  await until("window.qaFullscreen.calls.length === 5", "Esc permite tentar sair após uma falha");
  assert.deepEqual(await calls(), [true, false, true, false, false]);
  await reply();
  await until(`!${q("[data-window-fs]")}`, "Esc limpa tela cheia");
  assert.deepEqual(await evaluate(`({ same: ${q(".watch-immersive-stage video")}.srcObject === window.qaStream, starts: window.watch.starts("bruno"), page: window.watch.page() })`),
    { same: true, starts: 1, page: "watch" }, "Recolher e Esc mantêm a mesma live");
  await evaluate("window.qaFullscreen.restore(); true");

  // Reconexão mantém a última imagem apagada e os controles visíveis; retoma em seguida.
  await evaluate(`window.qaRoom = window.watch.room("bruno"); window.qaRoom.emit("Reconnecting"); true`);
  await until(`${q(".watch-immersive-stage")}.classList.contains("watch-reconnecting")`, "reconectando");
  assert.equal(await evaluate(`getComputedStyle(${q(".watch-immersive-stage video")}).opacity`), "1");
  assert.match(await evaluate(`${q(".watch-immersive-stage .placeholder")}.textContent`), /Reconectando/);
  await evaluate("document.activeElement.blur(); true");
  await wait(2700);
  assert.equal(await idle(), false, "Fora da reprodução os controles não somem");
  await shot("reconectando-1440");
  await evaluate(`window.qaRoom.emit("Reconnected"); true`);
  await until(`(window.watch.paint(), ${q(".watch-panel")}.dataset.state === "playing" && !${q(".watch-immersive-stage")}.classList.contains("watch-reconnecting"))`, "retomada");
  assert.equal(await evaluate(`${q(".watch-immersive-stage video")}.srcObject === window.qaStream && window.watch.starts("bruno")`), 1, "Retomada mantém a mesma conexão");

  // Fim: aviso e o Voltar continuam à vista.
  await evaluate(`window.watch.message("bruno", { type: "ended", generation: 9 }); true`);
  await until(`${q(".watch-panel")}.dataset.state === "ended"`, "encerrada");
  assert.match(await evaluate(`${q(".watch-immersive-stage .placeholder")}.textContent`), /terminou/);
  await wait(2700);
  assert.equal(await idle(), false);
  await shot("encerrada-1440");

  // Esc volta ao canal com o foco na live de origem.
  await evaluate("window.watch.update(['bruno', 'carol', 'davi']); document.activeElement.blur(); true");
  await press("Escape", 27);
  assert.deepEqual(await evaluate(`({ page: window.watch.page(), immersive: !!${q(".watch-immersive")}, focus: document.activeElement.dataset.focuskey,
    rail: getComputedStyle(${q(".directory-rail")}).visibility })`), { page: "servers", immersive: false, focus: "watch-bruno", rail: "visible" });

  // Som bloqueado: aviso central para liberar.
  await evaluate("Object.keys(localStorage).filter(key => key.startsWith('ms.audio')).forEach(key => localStorage.removeItem(key)); window.watch.blockAutoplay(); true");
  await open("carol");
  await until(`!${q(".watch-immersive-stage .audio-unlock")}.hidden`, "aviso de som bloqueado");
  const unlock = await evaluate(`(() => { const r = ${q(".audio-unlock")}.getBoundingClientRect(), s = ${q(".watch-immersive-stage")}.getBoundingClientRect();
    return [Math.round(r.left + r.width / 2 - (s.left + s.width / 2)), Math.round(r.top + r.height / 2 - (s.top + s.height / 2))]; })()`);
  assert.ok(Math.abs(unlock[0]) <= 2 && Math.abs(unlock[1]) <= 80, "Aviso de som no centro do vídeo: " + JSON.stringify(unlock));
  await shot("som-bloqueado-1440");
  await evaluate(`${q(".audio-unlock")}.click()`);
  assert.equal(await evaluate(`${q(".audio-unlock")}.hidden`), true);

  // Mini-player: o palco destacado sai do modo imersivo e volta a ele ao retornar.
  await evaluate("window.qaMiniRestore = window.watch.stubMiniPlayer(); true");
  await evaluate("window.watch.beforeMinimize(); true");
  const miniStage = `document.querySelector("iframe.qa-mini").contentDocument.querySelector(".stage")`;
  await until(`!!${miniStage} && !!${q(".popout-placeholder")}`, "mini-player aberto");
  await wait(2700);
  assert.deepEqual(await evaluate(`(() => { const stage = ${miniStage}, view = stage.ownerDocument.defaultView; return {
    immersive: stage.classList.contains("watch-immersive-stage"), idle: stage.classList.contains("watch-idle"),
    glass: stage.querySelectorAll(".glass:not([hidden])").length, alongside: view.getComputedStyle(stage.querySelector(".watch-alongside")).display,
    leave: stage.querySelector(".player-top > .btn:last-child").textContent }; })()`),
  { immersive: false, idle: false, glass: 0, alongside: "none", leave: "Sair" }, "O mini-player deixa o modo teatro e mantém só os seus controles");
  const notice = await evaluate(`(() => { const range = document.createRange(); range.selectNodeContents(${q(".popout-placeholder")});
    const { top, bottom } = range.getBoundingClientRect(); return (top + bottom) / 2; })()`);
  assert.ok(Math.abs(notice - 450) < 40, "Aviso do mini-player no centro da janela: " + notice);
  await shot("mini-player-1440");
  await evaluate("document.activeElement.blur(); true");
  await press("Escape", 27);
  assert.deepEqual(await evaluate(`({ page: window.watch.page(), state: ${q(".watch-panel")}.dataset.state,
    detached: !!${q(".popout-placeholder")} })`), { page: "watch", state: "playing", detached: true }, "Esc na janela principal não encerra a live destacada");
  await evaluate(`${q(".popout-placeholder .btn")}.click()`);
  await until(`!!${q(".watch-immersive-stage")} && !${q(".popout-placeholder")}`, "volta ao modo imersivo");
  assert.equal(await evaluate(`${q(".watch-immersive-stage .player-top > .btn:last-child")}.textContent`), "# geral");
  await evaluate("window.qaMiniRestore(); true");

  // Três temas na janela padrão e na mínima, com o seletor aberto.
  const layouts = [];
  for (const [width, height] of [[1440, 900], [860, 560]]) {
    await viewport(width, height);
    for (const [theme, label] of [["dark", "cinema"], ["light", "papel"], ["contrast", "contraste"]]) {
      await evaluate(`document.documentElement.dataset.theme = "${theme}"; true`);
      await move(width / 2, height / 3);
      if (await evaluate(`${q(".watch-alongside-picker")}.hidden`)) await press("l", 76);
      const frame = await layout();
      assert.equal(frame.stage[3] - frame.stage[1], height, "Vídeo ocupa a altura da janela");
      assert.ok(frame.inside && !frame.overlaps.length && !frame.clipped.length, `${label} ${width}: ${JSON.stringify(frame)}`);
      layouts.push({ width, height, theme: label, ...frame });
      await shot(`${label}-${width}`);
    }
    await press("Escape", 27);
  }
  await evaluate(`document.documentElement.dataset.theme = "dark"; true`);
  await viewport(1440, 900);
  await press("Escape", 27);
  assert.equal(await evaluate("window.watch.page()"), "servers");

  await open();
  await evaluate("window.qaCompactVideo=document.querySelector('.watch-immersive-stage video'); window.watch.showDirectory('jogos'); if (!document.querySelector('.server-members')?.hidden) document.querySelector('[data-focuskey=toggle-members]').click(); true");
  assert.deepEqual(await evaluate(`(() => {
    const card=${q(".watch-compact")}, stage=card.querySelector(".stage");
    return [card.getBoundingClientRect().width, stage.querySelector("video") === window.qaCompactVideo,
      [...stage.querySelectorAll(".controls button")].filter(b=>b.getClientRects().length).length];
  })()`), [340, true, 4]);
  await shot("compacto-1440");
  assert.ok(await evaluate(`${q(".channel-empty")}.textContent.includes("A live de Bruno continua no canto") && !document.querySelector('[data-focuskey="empty-share"]')`));
  await evaluate(`window.watch.message("bruno", { type: "ended", generation: 9 }); true`);
  await until(`${q(".watch-compact .stage .placeholder")}.textContent.includes("Bruno encerrou a live")`, "fim no cartão");
  assert.equal(await evaluate("window.watch.beforeMinimize()"), true, "Minimizar durante o aviso de fim deixa a janela minimizar sem abrir mini-player");
  assert.equal(await evaluate(`!!${q(".watch-compact .popout-placeholder")}`), false);
  await wait(5150);
  assert.equal(await evaluate(`${q(".watch-compact")}.hidden`), true, "Cartão sai após cinco segundos");
  assert.ok(await evaluate(`!${q(".channel-empty")}.textContent.includes("continua no canto") && !!document.querySelector('[data-focuskey="empty-share"]')`));
  await evaluate("window.watch.showDirectory(); document.querySelector('[data-focuskey=channel-geral]')?.click(); true");

  // Fecha o fullscreen do player compacto e pede o imersivo antes da maximização voltar.
  await open();
  await mockWindow();
  await evaluate(`(() => {
    window.watch.showDirectory();
    const stage = ${q(".watch-compact .stage")};
    let fullscreen = null;
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => fullscreen });
    stage.requestFullscreen = async () => { fullscreen = stage; document.dispatchEvent(new Event("fullscreenchange")); };
    window.qaFullscreen.closeElement = () => { fullscreen = null; document.dispatchEvent(new Event("fullscreenchange")); };
    stage.querySelector(".player-fullscreen").click();
  })()`);
  await pending("entrada do player compacto");
  await reply();
  await until("!!document.fullscreenElement", "fullscreen do elemento");
  await evaluate("window.qaFullscreen.closeElement(); true");
  await pending("saída do player compacto");
  await evaluate(`${q('[data-focuskey="watch-bruno"]')}.click(); true`);
  await press("f", 70);
  assert.deepEqual(await evaluate("window.qaFullscreen.commands"), ["is_maximized", "unmaximize", "set_fullscreen:true", "set_fullscreen:false"],
    "Entrada imersiva aguarda a saída do player compacto");
  await reply();
  await until("window.qaFullscreen.calls.length === 3", "entrada imersiva depois da maximização");
  assert.deepEqual(await evaluate("window.qaFullscreen.commands.slice(-4)"), ["maximize", "is_maximized", "unmaximize", "set_fullscreen:true"]);
  await reply();
  await evaluate(`delete document.fullscreenElement; window.qaStage = ${q(".watch-immersive-stage")}; window.watch.dispose(); ${q(".watch-view")}.remove(); true`);
  await until("window.qaFullscreen.calls.length === 4 && !window.qaStage.isConnected", "desmontagem pede saída nativa");
  await reply(false);
  await until(`!!${q(".fullscreen-recovery button")}`, "recuperação permanece na janela principal");
  assert.equal(await evaluate(`window.qaStage.hasAttribute("data-window-fs") && ${q(".fullscreen-recovery [role=status]")}.textContent`),
    "Não foi possível sair da tela cheia.");
  await evaluate(`${q(".fullscreen-recovery button")}.focus(); true`);
  await press("Enter", 13);
  await until("window.qaFullscreen.calls.length === 5", "botão acessível tenta sair novamente");
  await reply();
  await until(`!${q(".fullscreen-recovery")} && !window.qaStage.hasAttribute("data-window-fs")`, "saída confirmada remove aviso e marca");
  await evaluate("window.qaFullscreen.restore(); true");

  // Viewer web: mesma live na janela, Esc volta ao diretório.
  await evaluate("document.getElementById('app-browser-qa').disabled = true; document.getElementById('web-browser-qa').disabled = false");
  await mount(false);
  await open();
  const web = await layout();
  assert.equal(web.stage[3] - web.stage[1], 630, "Viewer web também abre em teatro");
  assert.equal(await evaluate(`getComputedStyle(${q(".watch-layout.watch-immersive")}).position !== "fixed" && getComputedStyle(${q(".topbar")}).display !== "none"`), true);
  await shot("web-1440");
  await press("Escape", 27);
  assert.deepEqual(await evaluate(`({ directory: !!${q("main .server-view")}, focus: document.activeElement.dataset.focuskey })`), { directory: true, focus: "watch-bruno" });
  await evaluate("window.watch.dispose(); document.getElementById('app-browser-qa').disabled = false; document.getElementById('web-browser-qa').disabled = true");

  return { layouts, checks: [
    "Assistir: vídeo ocupa a janela sem ativar a tela cheia; servidores ocultos e métricas nos detalhes",
    "Assistir: controles somem após 2,5 s sem mouse, voltam com movimento e Tab, e não somem com foco de teclado, ajuda ou seletor",
    "Assistir: transição de 240 ms e imediata com movimento reduzido",
    "Assistir: M, I, L e Esc em camadas (seletor, ajuda, tela cheia, canal)",
    "Assistir: Abrir ao lado exclui a atual, recusa live encerrada antes do clique e abre a segunda sem refazer a primeira",
    "Assistir: canal sem outra live, reconexão com última imagem a 40 %, fim da live e som bloqueado",
    "Assistir: F/Esc entram e saem da tela cheia sem refazer a conexão; os controles somem parado e voltam com o mouse",
    "Assistir: recolher e Esc aguardam o fullscreen nativo; se sair falhar, Esc permite tentar de novo preservando a live",
    "Assistir: fullscreen do elemento restaura a janela antes da entrada imersiva; erro ao desmontar deixa um botão de recuperação",
    "Assistir: Esc volta ao canal com foco na live de origem, no app e no viewer web",
    "Assistir: três temas em 1440 × 900 e 860 × 560 sem cortes ou sobreposição",
    "Assistir: mini-player fica sem vidro, sem Abrir ao lado e sem ocultar controles; Esc na principal não encerra; volta ao imersivo ao retornar",
  ] };
}
