import { strict as assert } from "node:assert";
import { writeFile } from "node:fs/promises";
import path from "node:path";

/** Duas lives com a Mistura do som (tela 08) e o limite de duas com Trocar (tela 22), com teclas reais via CDP. */
export async function checkMix({ evaluate, send, viewport, output }) {
  const q = selector => `document.querySelector(${JSON.stringify(selector)})`;
  const press = async (key, keyCode, code = key.length === 1 ? "Key" + key.toUpperCase() : key) => {
    const event = { key, code, windowsVirtualKeyCode: keyCode };
    await send("Input.dispatchKeyEvent", { ...event, type: "keyDown", text: key === "Enter" ? "\r" : key.length === 1 ? key : "" });
    await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  };
  const until = async (expression, label) => {
    const ok = await evaluate(`new Promise(resolve => { const end = performance.now() + 3000;
      const tick = () => (${expression}) ? resolve(true) : performance.now() > end ? resolve(false) : setTimeout(tick, 20); tick(); })`);
    assert.ok(ok, "Tempo esgotado: " + label);
  };
  const shot = async name => {
    const image = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(path.join(output, `mix-${name}.png`), Buffer.from(image.data, "base64"));
  };
  const slots = `[...document.querySelectorAll(".watch-view .watch-slot")].filter(slot => !slot.hidden)`;
  /** [nome, volume efetivo, mudo, chip] de cada live na tela. */
  const audio = () => evaluate(`${slots}.map(slot => {
    const video = slot.querySelector("video"), chip = slot.querySelector(".watch-mix-chip");
    return [slot.querySelector(".who h2").textContent, Math.round(video.volume * 1000) / 1000, video.muted, chip.hidden ? null : chip.textContent];
  })`);
  const popover = () => evaluate(`({ open: !${q(".watch-mix")}.hidden, expanded: ${q(".watch-mix-toggle")}.getAttribute("aria-expanded"),
    slider: document.activeElement === ${q(".watch-mix-slider")}, values: ${q(".watch-mix-values")}.textContent })`);
  const live = names => evaluate(`window.watch.connected().filter(name => ${JSON.stringify(names)}.includes(name)).sort()`);
  const pct = value => `Som ${value} %`;
  /** Depois do diálogo de limite o foco fica na tela selecionada, nunca no body. */
  const focus = `(document.activeElement.matches(".watch-selector[aria-pressed=true]") ? document.activeElement.textContent
    : document.activeElement.tagName + "." + document.activeElement.className)`;
  /** Entrega as faixas assim que a sala da live existir (a conexão é assíncrona). */
  const tracks = async (name, audio = true) => {
    await until(`!!window.watch.room(${JSON.stringify(name)}) && window.watch.connected().includes(${JSON.stringify(name)})`, "sala de " + name);
    await evaluate(`window.watch.tracks(${JSON.stringify(name)}, ${audio}); true`);
  };

  await viewport(1440, 900);
  await evaluate(`document.documentElement.dataset.theme = "dark";
    Object.keys(localStorage).filter(key => key.startsWith("ms.audio")).forEach(key => localStorage.removeItem(key));
    window.watch = window.mountWatch(true); true`);
  await evaluate(`${q('[data-focuskey="watch-bruno"]')}.focus()`);
  await press("Enter", 13);
  await tracks("bruno");
  await until(`${q(".watch-immersive-stage video")}?.videoHeight > 0`, "Bruno tocando");
  await evaluate(`(() => { const volume = ${q(".watch-immersive-stage .volume")}; volume.value = "60"; volume.dispatchEvent(new Event("input")); })()`);
  assert.deepEqual(await audio(), [["Bruno", 0.6, false, null]], "Uma live usa só o volume individual, sem chip");

  // Abrir ao lado (L) forma a dupla; o padrão é 100 · 0 na live selecionada, a recém-aberta.
  const brunoStarts = await evaluate("window.watch.starts('bruno')");
  await press("l", 76);
  await until(`document.activeElement.classList.contains("watch-alongside-choice")`, "seletor Abrir ao lado");
  await press("Enter", 13);
  await tracks("carol");
  await until(`[...document.querySelectorAll(".watch-view .watch-panel")].filter(node => node.dataset.state === "playing").length === 2`, "duas lives");
  assert.equal(await evaluate("window.watch.starts('bruno')"), brunoStarts, "Abrir a segunda não refaz a primeira");
  assert.deepEqual(await audio(), [["Bruno", 0, true, "Ouvir esta"], ["Carol", 0.8, false, pct(100)]]);
  const streams = () => evaluate(`(() => { const now = [...document.querySelectorAll(".watch-view video")].map(video => video.srcObject);
    return now.every(Boolean) && now.every((stream, index) => stream === window.qaStreams?.[index]); })()`);
  await evaluate(`window.qaStreams = [...document.querySelectorAll(".watch-view video")].map(video => video.srcObject); true`);

  // Popover pelo teclado: o controle recebe o foco e as setas andam de 10 em 10.
  await evaluate(`${q(".watch-mix-toggle")}.focus()`);
  await press("Enter", 13);
  assert.deepEqual(await popover(), { open: true, expanded: "true", slider: true, values: "Bruno 0 · 100 Carol" });
  for (let i = 0; i < 7; i++) await press("ArrowLeft", 37);
  assert.deepEqual(await audio(), [["Bruno", 0.42, false, pct(70)], ["Carol", 0.24, false, pct(30)]], "70 · 30 multiplica o volume individual");
  assert.deepEqual(await evaluate(`[${q(".watch-mix-values")}.textContent, ${q(".watch-mix-slider")}.getAttribute("aria-valuetext"),
    [...document.querySelectorAll(".watch-mix-chip.louder")].map(chip => chip.textContent)]`),
  ["Bruno 70 · 30 Carol", "Bruno 70 %, Carol 30 %", [pct(70)]]);
  await shot("mistura-1440");
  for (let i = 0; i < 2; i++) await press("ArrowRight", 39);
  assert.deepEqual(await audio(), [["Bruno", 0.3, false, pct(50)], ["Carol", 0.4, false, pct(50)]], "50 · 50");

  // Botões Só Bruno, Meio a meio e Só Carol com Tab e Enter.
  const presets = [
    ["Só Bruno", [["Bruno", 0.6, false, pct(100)], ["Carol", 0, true, "Ouvir esta"]]],
    ["Meio a meio", [["Bruno", 0.3, false, pct(50)], ["Carol", 0.4, false, pct(50)]]],
    ["Só Carol", [["Bruno", 0, true, "Ouvir esta"], ["Carol", 0.8, false, pct(100)]]],
  ];
  for (const [label, expected] of presets) {
    await press("Tab", 9);
    assert.equal(await evaluate("document.activeElement.textContent"), label);
    await press("Enter", 13);
    assert.deepEqual(await audio(), expected, label);
    assert.equal(await evaluate("document.activeElement.getAttribute('aria-pressed')"), "true");
  }
  await press("Escape", 27);
  assert.deepEqual(await evaluate(`({ open: !${q(".watch-mix")}.hidden, focus: document.activeElement === ${q(".watch-mix-toggle")}, page: window.watch.page(), count: ${slots}.length })`),
    { open: false, focus: true, page: "watch", count: 2 }, "Esc fecha só o popover e devolve o foco");

  // S alterna qual live toca sozinha, também com o controle focado.
  await press("s", 83);
  assert.deepEqual(await audio(), presets[0][1], "S põe o som só na outra");
  await press("Enter", 13);
  await press("s", 83);
  assert.deepEqual(await audio(), presets[2][1], "S com o controle focado");
  for (let i = 0; i < 7; i++) await press("ArrowLeft", 37);
  await press("Escape", 27);
  const adjusted = [["Bruno", 0.42, false, pct(70)], ["Carol", 0.24, false, pct(30)]];
  assert.deepEqual(await audio(), adjusted);

  // Destaque, D, seleção, foco e divisor não mexem na mistura nem na mídia.
  await evaluate(`[...document.querySelectorAll(".watch-layout-actions .btn")].find(button => button.textContent === "Trocar destaque").click()`);
  await press("d", 68);
  await evaluate(`${q('[aria-label^="Selecionar Tela 1"]')}.click(); ${q(".watch-divider")}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    ${slots}[1].querySelector(".volume").focus(); true`);
  assert.deepEqual(await audio(), adjusted, "Seleção, destaque e divisor preservam a mistura");
  assert.ok(await streams(), "Mesmos MediaStreams");

  // M silencia só a selecionada, sem perder a parte dela na mistura.
  await evaluate(`${q('[aria-label^="Selecionar Tela 2"]')}.focus(); true`);
  await press("m", 77);
  assert.deepEqual(await audio(), [adjusted[0], ["Carol", 0.24, true, pct(30)]], "Mudo da Carol");
  await press("m", 77);
  assert.deepEqual(await audio(), adjusted);

  // Som bloqueado na Carol: aviso só enquanto ela tem parte na mistura; o clique libera.
  await evaluate(`(() => { const video = ${slots}[1].querySelector("video");
    video.play = () => Promise.reject(new DOMException("autoplay", "NotAllowedError"));
    document.querySelectorAll(".watch-mix-presets .btn")[1].click(); })()`);
  const unlock = `${slots}[1].querySelector(".audio-unlock")`;
  await until(`!${unlock}.hidden`, "aviso de som bloqueado");
  assert.deepEqual(await audio(), [["Bruno", 0.3, false, pct(50)], ["Carol", 0.4, true, pct(50)]]);
  await evaluate(`document.querySelectorAll(".watch-mix-presets .btn")[0].click()`);
  assert.equal(await evaluate(`${unlock}.hidden`), true, "Sem parte na mistura, sem aviso");
  await evaluate(`document.querySelectorAll(".watch-mix-presets .btn")[1].click()`);
  assert.equal(await evaluate(`${unlock}.hidden`), false, "O bloqueio continua até o clique");
  await evaluate(`(() => { delete ${slots}[1].querySelector("video").play; ${unlock}.click(); })()`);
  assert.deepEqual(await audio(), [["Bruno", 0.3, false, pct(50)], ["Carol", 0.4, false, pct(50)]], "Clique libera o som");

  // Terceira live: diálogo de limite; Cancelar e Esc mantêm as duas sem nova conexão.
  const openDavi = async () => {
    await evaluate(`[...document.querySelectorAll(".watch-layout-actions .btn")].find(button => button.textContent === "Adicionar transmissão").click()`);
    await until(`window.watch.page() === "servers"`, "diretório");
    await evaluate(`${q('[data-focuskey="watch-davi"]')}.focus()`);
    await press("Enter", 13);
    await until(`!!${q("dialog.watch-limit[open]")}`, "diálogo de limite");
  };
  const daviStarts = await evaluate("window.watch.starts('davi')");
  await openDavi();
  assert.deepEqual(await evaluate(`(() => { const dialog = ${q("dialog.watch-limit")}; return {
    title: dialog.querySelector("h2").textContent, text: dialog.querySelector("p").textContent,
    rows: [...dialog.querySelectorAll(".watch-limit-row")].map(row => [row.querySelector("b").textContent, row.querySelector("button").getAttribute("aria-label")]),
    focus: document.activeElement.textContent }; })()`), {
    title: "Você já assiste 2 lives", text: "Feche uma para abrir a de Davi. O limite existe para não pesar no seu computador.",
    rows: [["Bruno · Neon Run — capítulo 4", "Trocar Bruno por Davi"], ["Carol · Vale Antigo", "Trocar Carol por Davi"]], focus: "Cancelar",
  });
  await shot("limite-1440");
  await press("Enter", 13);
  const kept = { page: "watch", starts: daviStarts, live: ["bruno", "carol"], focus: "Tela 2 · Carol" };
  // O evento close do <dialog> chega numa tarefa seguinte.
  const state = async () => {
    await until(`!${q("dialog.watch-limit")}`, "diálogo fechado");
    return evaluate(`({ page: window.watch.page(), starts: window.watch.starts("davi"),
      live: window.watch.connected().filter(name => ["bruno", "carol", "davi"].includes(name)).sort(), focus: ${focus} })`);
  };
  assert.deepEqual(await state(), kept, "Cancelar mantém as duas");
  assert.deepEqual(await audio(), [["Bruno", 0.3, false, pct(50)], ["Carol", 0.4, false, pct(50)]], "Cancelar mantém a mistura");
  await openDavi();
  await press("Escape", 27);
  assert.deepEqual(await state(), kept, "Esc no diálogo mantém as duas");
  assert.ok(await streams(), "Diálogo não refaz a mídia");

  // Trocar Carol: só ela sai; Davi entra sem áudio e a nova dupla começa nela.
  await openDavi();
  await evaluate(`${q('[aria-label="Trocar Carol por Davi"]')}.click()`);
  await tracks("davi", false);
  await until(`${slots}.length === 2 && ${slots}[1].querySelector(".watch-panel").dataset.state === "playing"`, "Davi tocando");
  assert.deepEqual(await state(), { page: "watch", starts: daviStarts + 1, live: ["bruno", "davi"], focus: "Tela 2 · Davi" }, "Duas conexões, nunca três, foco na live nova");
  assert.equal(await evaluate("window.watch.starts('bruno')"), brunoStarts);
  assert.deepEqual(await audio(), [["Bruno", 0, true, "Ouvir esta"], ["Davi", 0.8, true, "Sem áudio"]], "Live sem áudio");
  assert.deepEqual(await evaluate(`[${slots}[1].querySelector(".watch-mix-chip").disabled, ${slots}[1].querySelector(".watch-mix-chip").ariaLabel,
    ${slots}[1].querySelector(".who").textContent.includes("Sem faixa de áudio")]`), [true, "Davi sem áudio", true]);
  await evaluate(`${q(".watch-mix-toggle")}.focus()`);
  await press("s", 83);
  assert.deepEqual(await audio(), [["Bruno", 0.6, false, pct(100)], ["Davi", 0, true, "Sem áudio"]]);
  await press("s", 83);

  // Fechar a que tinha o som devolve à restante o volume individual, sem gravar a mistura.
  await evaluate(`${slots}[1].querySelector(".player-top > .btn:last-child").click()`);
  await until(`!!${q(".watch-layout.watch-immersive")}`, "volta a uma live");
  assert.deepEqual(await audio(), [["Bruno", 0.6, false, null]], "Volume individual de volta");
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem("ms.audio.viewer.bruno")).volume`), 0.6, "A mistura não altera a preferência gravada");

  // Reabrir forma outra dupla com a mistura padrão.
  await press("l", 76);
  await until(`document.activeElement.classList.contains("watch-alongside-choice")`, "seletor de novo");
  await press("Enter", 13);
  await tracks("carol");
  await until(`${slots}.length === 2 && [...document.querySelectorAll(".watch-view .watch-panel")].every(node => node.dataset.state === "playing")`, "dupla reaberta");
  assert.deepEqual(await audio(), [["Bruno", 0, true, "Ouvir esta"], ["Carol", 0.8, false, pct(100)]], "Mistura nova ao reabrir");

  // Popover nos três temas, na janela padrão e na mínima: dentro da janela e sem nada cortado.
  const layouts = [];
  for (const [width, height] of [[1440, 900], [860, 560]]) {
    await viewport(width, height);
    for (const [theme, label] of [["dark", "cinema"], ["light", "papel"], ["contrast", "contraste"]]) {
      await evaluate(`document.documentElement.dataset.theme = "${theme}"; true`);
      if (await evaluate(`${q(".watch-mix")}.hidden`)) { await evaluate(`${q(".watch-mix-toggle")}.focus()`); await press("Enter", 13); }
      const frame = await evaluate(`new Promise(resolve => requestAnimationFrame(() => {
        const box = node => node.getBoundingClientRect(), pop = box(${q(".watch-mix")});
        const clipped = [...document.querySelectorAll(".watch-mix *")].filter(node => !node.matches("svg *") && box(node).width > 0
          && (box(node).left < pop.left - 1 || box(node).right > pop.right + 1)).map(node => node.className || node.tagName);
        resolve({ inside: pop.left >= 0 && pop.top >= 0 && pop.right <= innerWidth && pop.bottom <= innerHeight, clipped,
          chips: [...document.querySelectorAll(".watch-view .watch-mix-chip")].every(chip => { const r = box(chip), stage = box(chip.closest(".stage")); return r.width > 0 && r.right <= stage.right && r.left >= stage.left; }) });
      }))`);
      assert.ok(frame.inside && !frame.clipped.length && frame.chips, `${label} ${width}: ${JSON.stringify(frame)}`);
      layouts.push({ width, height, theme: label, ...frame });
      await shot(`${label}-${width}`);
    }
  }
  await press("Escape", 27);
  await evaluate(`document.documentElement.dataset.theme = "dark"; window.watch.dispose(); true`);
  await viewport(1440, 900);

  // Viewer web: o diretório sai do DOM ao assistir; Cancelar, Esc e Trocar deixam o foco na tela selecionada.
  await evaluate("document.getElementById('app-browser-qa').disabled = true; document.getElementById('web-browser-qa').disabled = false; window.watch = window.mountWatch(false); true");
  await evaluate(`${q('[data-focuskey="watch-bruno"]')}.focus()`);
  await press("Enter", 13);
  await tracks("bruno");
  await press("l", 76);
  await until(`document.activeElement.classList.contains("watch-alongside-choice")`, "seletor na web");
  await press("Enter", 13);
  await tracks("carol");
  const webLimit = async key => {
    await evaluate("window.watch.showDirectory(); true");
    await evaluate(`${q('[data-focuskey="watch-davi"]')}.focus()`);
    await press("Enter", 13);
    await until(`!!${q("dialog.watch-limit[open]")}`, "diálogo de limite na web");
    if (key) await press(key, key === "Enter" ? 13 : 27);
    else await evaluate(`${q('[aria-label="Trocar Carol por Davi"]')}.click()`);
    await until(`!${q("dialog.watch-limit")}`, "diálogo fechado na web");
    return evaluate(`[${focus}, window.watch.starts("davi")]`);
  };
  const webStarts = await evaluate("window.watch.starts('davi')");
  assert.deepEqual(await webLimit("Enter"), ["Tela 2 · Carol", webStarts], "Web: Cancelar devolve o foco à tela selecionada");
  assert.deepEqual(await webLimit("Escape"), ["Tela 2 · Carol", webStarts], "Web: Esc devolve o foco à tela selecionada");
  assert.deepEqual(await webLimit(null), ["Tela 2 · Davi", webStarts + 1], "Web: Trocar deixa o foco na live nova");
  await evaluate("window.watch.dispose(); document.getElementById('app-browser-qa').disabled = false; document.getElementById('web-browser-qa').disabled = true; true");

  return { layouts, checks: [
    "Mistura: uma live usa só o volume individual; a dupla começa com 100 · 0 na live selecionada",
    "Mistura: volume efetivo = mistura × volume individual em 100/0, 70/30, 50/50 e 0/100",
    "Mistura: Enter abre com o controle focado, ←/→ de 10 em 10, Só/Meio a meio/Só com Tab e Enter, Esc fecha e devolve o foco",
    "Mistura: S alterna a live que toca sozinha, também com o controle focado",
    "Mistura: destaque, D, seleção, foco e divisor não alteram a mistura nem os MediaStreams",
    "Mistura: M silencia só a selecionada; som bloqueado avisa só com parte na mistura e libera no clique",
    "Mistura: terceira live abre o limite com Trocar por live; Cancelar e Esc mantêm as duas sem nova conexão",
    "Mistura: depois de Cancelar, Esc ou Trocar no limite, o foco fica na tela selecionada, no app e no viewer web",
    "Mistura: Trocar substitui só a escolhida, com duas conexões; live sem áudio mostra Sem áudio",
    "Mistura: fechar uma devolve o volume individual sem gravar a mistura; reabrir começa de novo",
    "Mistura: popover inteiro na janela em 1440 × 900 e 860 × 560 nos três temas",
  ] };
}
