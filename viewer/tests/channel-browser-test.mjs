import { strict as assert } from "node:assert";
import { writeFile } from "node:fs/promises";
import path from "node:path";

export async function checkChannel({ evaluate, send, viewport, output }) {
  const mount = (app = true) => evaluate(`window.channel?.dispose(); window.channel = window.mountChannel(${app}); true`);
  const select = key => `document.querySelector('[data-focuskey="${key}"]')`;
  const focus = key => evaluate(`${select(key)}.focus()`);
  const focused = () => evaluate("document.activeElement.dataset.focuskey ?? document.activeElement.classList[0]");
  const click = key => evaluate(`${select(key)}.click()`);
  const press = async (key, keyCode) => {
    const event = { key, code: key, windowsVirtualKeyCode: keyCode };
    await send("Input.dispatchKeyEvent", { ...event, type: "keyDown", text: key === "Enter" ? "\r" : "" });
    await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  };
  const hasSkeleton = () => evaluate("!!document.querySelector('.channel-skeleton')");
  const wait = ms => evaluate(`new Promise(resolve => setTimeout(resolve, ${ms}))`);
  const sized = () => evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))");
  const shot = async name => {
    const image = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(path.join(output, `channel-${name}.png`), Buffer.from(image.data, "base64"));
  };
  const frames = (selectors) => evaluate(`(${JSON.stringify(selectors)}).map(selector => {
    const { left, top, width, height } = document.querySelector(selector).getBoundingClientRect();
    return [left, top, width, height];
  })`);
  const closeTo = (actual, expected) => assert.ok(actual.every((value, index) => Math.abs(value - expected[index]) <= 4),
    `Encontrado ${actual}; referência ${expected}`);
  const focusedBounds = () => evaluate(`(() => {
    const main = document.querySelector(".channel-main");
    const node = document.activeElement;
    const style = getComputedStyle(node);
    const outline = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const card = node.getBoundingClientRect(), panel = main.getBoundingClientRect();
    return { key: node.dataset.focuskey, scroll: main.scrollTop, top: card.top - outline - panel.top,
      bottom: panel.top + main.clientHeight - card.bottom - outline, keyboard: node.matches(":focus-visible") };
  })()`);

  const layouts = [];
  await viewport(1440, 900);
  await evaluate("document.documentElement.dataset.theme = 'dark'; document.getElementById('app-browser-qa').disabled = false; document.getElementById('web-browser-qa').disabled = true");
  await mount();
  assert.equal(await hasSkeleton(), false);
  await evaluate("window.channel.update(3, false, true)");
  await wait(340);
  assert.equal(await hasSkeleton(), false, "O primeiro resultado rápido cancela os 300 ms");

  await mount();
  assert.equal(await hasSkeleton(), false, "O esqueleto não pode aparecer no primeiro quadro");
  await wait(340);
  assert.equal(await hasSkeleton(), true);
  assert.equal(await evaluate(`[...document.querySelectorAll(".channel-skeleton .skel")].every(node => getComputedStyle(node).animationName === "none")`), true);
  const skeleton = await frames([".channel-live-grid > .skel", ".channel-live-more > .skel", ".channel-skeleton-tile > .skel"]);
  closeTo(skeleton[0], [368, 108, 704, 396]);
  closeTo(skeleton[1], [1088, 108, 336, 190]);
  closeTo(skeleton[2], [368, 570, 252, 142]);
  await shot("carregando-1440");
  await evaluate("window.channel.showError(new Error('Falha de teste'))");
  assert.equal(await hasSkeleton(), false);
  assert.match(await evaluate("document.querySelector('.server-view > .stack > .banner.error').textContent"), /Falha de teste/);
  await evaluate("window.channel.setRetryResponse('Falhou de novo')");
  await click("retry-directory");
  assert.match(await evaluate("document.querySelector('.server-view > .stack > .banner.error').textContent"), /Falhou de novo/);
  await evaluate("window.channel.setRetryResponse()");
  await click("retry-directory");
  await wait(340);
  assert.equal(await hasSkeleton(), false);
  assert.equal(await evaluate("!!document.querySelector('.server-view > .stack > .banner.error')"), false);

  await mount();
  await evaluate("window.channel.showError(new Error('Falha rápida'))");
  await wait(340);
  assert.equal(await hasSkeleton(), false, "O erro rápido cancela o relógio");
  await mount();
  await evaluate("window.channel.dispose()");
  await wait(340);
  assert.equal(await hasSkeleton(), false, "O timer não escreve no diretório desmontado");

  await mount();
  await evaluate("window.channel.update(0, true, true)");
  assert.match(await evaluate("document.querySelector('.first-use h1').textContent"), /Chame seus amigos/);
  assert.ok(await evaluate(`!${select("channel-copy-invite")}`), "Primeiro uso tem um único convite no conteúdo");

  await evaluate("window.channel.update(0)");
  assert.match(await evaluate("document.querySelector('.channel-empty h2').textContent"), /Ninguém ao vivo no # geral/);
  await click("empty-share");
  assert.deepEqual(await evaluate("window.channel.shareCalls"), ["geral"]);
  await click("toggle-members");
  await shot("vazio-1440");

  for (const count of [1, 2, 3]) {
    await evaluate(`window.channel.update(${count})`);
    assert.equal(await evaluate("document.querySelector('.channel-featured .who b').textContent"), "Bruno");
    const others = await evaluate("[...document.querySelectorAll('.channel-live-more .who b')].map(node => node.textContent)");
    assert.deepEqual(others, ["Carol", "Davi"].slice(0, count - 1));
  }
  assert.deepEqual(await evaluate("[...document.querySelectorAll('.channel-online b')].map(node => node.textContent)"),
    ["Ana (você)", "Edu", "Hugo", "Fabi"]);
  assert.equal(await evaluate("document.querySelectorAll('.channel-discovery-card').length"), 2);
  assert.equal(await evaluate("window.channel.watchCalls.length"), 0, "Montar a grade não chama o player");

  const full = await frames([".channel-featured", ".channel-live-pick", ".channel-discovery-card .tile", ".channel-discovery-card:nth-child(2) .tile"]);
  closeTo(full[0], [368, 108, 704, 396]);
  closeTo(full[1], [1088, 108, 336, 190]);
  closeTo(full[2], [368, 571, 252, 142]);
  closeTo(full[3], [636, 571, 252, 142]);
  assert.equal(await evaluate("document.querySelector('.channel-invite-card')"), null, "Não há cartão de convite na grade");
  layouts.push({ width: 1440, height: 900, full, skeleton });
  await shot("cinema-1440");

  await focus("server-channel-server");
  await press("F6", 117);
  assert.equal(await focused(), "channel-geral");
  await press("ArrowDown", 40);
  await press("Enter", 13);
  assert.equal(await focused(), "channel-jogos");
  assert.match(await evaluate("document.querySelector('.channel-empty h2').textContent"), /# jogos/);
  await press("ArrowUp", 38);
  await press("Enter", 13);
  await press("F6", 117);
  assert.equal(await focused(), "server-content");
  await press("Tab", 9);
  assert.equal(await focused(), "watch-bruno");
  await press("Enter", 13);
  await press("Tab", 9);
  assert.equal(await focused(), "alongside-bruno");
  await press("Enter", 13);
  assert.deepEqual(await evaluate("window.channel.watchCalls"), [
    { name: "Bruno", alongside: false }, { name: "Bruno", alongside: true },
  ]);
  await evaluate("window.channel.setWatchCount(2)");
  assert.ok(await evaluate(`${select("alongside-bruno")}.disabled`));
  await evaluate("window.channel.setWatchCount(0)");

  await focus("watch-carol");
  await evaluate("window.channel.setConnected(false); window.channel.update(3)");
  assert.equal(await hasSkeleton(), false, "Reconexão não substitui o último diretório pelo esqueleto");
  assert.equal(await focused(), "watch-carol");
  await evaluate("window.channel.setConnected(true); window.channel.update(1)");
  assert.equal(await focused(), "channel-geral", "Live removida devolve foco ao canal selecionado");
  await evaluate("window.channel.update(3)");
  await evaluate("const host = document.querySelector('main.content'); host.tabIndex = -1; host.focus();");
  const tabOrder = [];
  for (let step = 0; step < 40; step++) {
    await press("Tab", 9);
    const key = await focused();
    tabOrder.push(key);
    if (key === "toggle-members") break;
  }
  assert.equal(tabOrder[0], "skip-lives", "Pular para as lives deve ser o primeiro foco por Tab");
  const watchIndex = tabOrder.indexOf("watch-bruno");
  const alongsideIndex = tabOrder.indexOf("alongside-bruno");
  const membersIndex = tabOrder.indexOf("toggle-members");
  assert.ok(watchIndex > 0 && alongsideIndex > watchIndex && membersIndex > alongsideIndex,
    `Ordem de Tab inesperada: ${tabOrder.join(", ")}`);

  // Sem live em destaque o botão Convidar pessoas segue disponível na lateral.
  await evaluate("window.channel.update(0)");
  assert.ok(await evaluate(`!${select("channel-copy-invite")}`), "Sem live, o convite não duplica na grade");
  await focus("invite");
  await press("Enter", 13);
  await press("Enter", 13);
  assert.deepEqual(await evaluate("window.channel.inviteCalls"), [["channel-server", "geral"]]);
  assert.deepEqual(await evaluate("window.channel.copied"), ["https://example.invalid/i/ABCD-EFGH"]);
  assert.match(await evaluate("document.querySelector('dialog[open] [role=status]').textContent"), /^Copiado\. Vale por 7 dias, até \d{2}\/\d{2}, para 5 pessoas\.$/);
  await click("close-invite");
  await wait(30);
  assert.equal(await focused(), "invite");
  await evaluate("window.channel.update(3)");

  await viewport(860, 560);
  await sized();
  for (const [theme, label, outline] of [["dark", "cinema", 2], ["light", "papel", 2], ["contrast", "contraste", 3]]) {
    await evaluate(`document.documentElement.dataset.theme = '${theme}'; document.querySelector('.channel-main').scrollTop = 0; document.activeElement.blur(); true`);
    assert.equal(await evaluate(`(() => {
      const main = document.querySelector(".channel-main");
      const area = main.getBoundingClientRect();
      return document.documentElement.scrollWidth === innerWidth && main.scrollWidth === main.clientWidth &&
        [...main.querySelectorAll("button:not([hidden])")].filter(node => node.getClientRects().length).every(node => {
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.left >= area.left && box.right <= area.right;
        });
    })()`), true, `Controles de ${label} devem caber na largura do canal`);
    await shot(`${label}-860`);
    await focus("alongside-bruno");
    await press("Tab", 9);
    assert.equal(await focused(), "watch-carol");
    assert.ok(await evaluate(`(() => {
      const node = document.activeElement, style = getComputedStyle(node), inset = parseFloat(style.outlineOffset) + parseFloat(style.outlineWidth);
      const box = node.getBoundingClientRect(), area = node.closest(".channel-main").getBoundingClientRect();
      return node.matches(":focus-visible") && parseFloat(style.outlineWidth) === ${outline} &&
        box.top - inset >= area.top && box.bottom + inset <= area.bottom &&
        box.left - inset >= area.left && box.right + inset <= area.right;
    })()`), `O anel de foco deve aparecer inteiro em ${label}`);
    await shot(`foco-${label}-860`);
  }
  await focus("also-other-0-geral-gui");
  const scrollTop = await evaluate("document.querySelector('.channel-main').scrollTop");
  assert.ok(scrollTop > 0);
  await evaluate("window.channel.update(3)");
  assert.equal(await evaluate("document.querySelector('.channel-main').scrollTop"), scrollTop);
  assert.equal(await focused(), "also-other-0-geral-gui", "Atualização preserva a altura e o foco do cartão de outro servidor na grade");
  await focus("toggle-members");
  await press("Enter", 13);
  assert.equal(await focused(), "toggle-members");
  assert.equal(await evaluate("!document.querySelector('.server-members').hidden && document.querySelector('[data-focuskey=\"toggle-members\"]').getAttribute('aria-expanded') === 'true'"), true,
    "No modo estreito, Enter abre Membros sem perder o foco");
  await press("Enter", 13);
  assert.equal(await focused(), "toggle-members");
  assert.equal(await evaluate("document.querySelector('.server-members').hidden && document.querySelector('[data-focuskey=\"toggle-members\"]').getAttribute('aria-expanded') === 'false'"), true,
    "No modo estreito, Enter recolhe Membros mantendo o foco no botão");

  await evaluate("window.channel.update(0)");
  await focus("empty-share");
  await press("Tab", 9);
  assert.equal(await focused(), "other-servers-all", "Ver tudo vem antes dos cartões, como no título do desenho 05");
  await press("Tab", 9);
  const discovery = "also-other-0-geral-gui";
  assert.equal(await focused(), discovery);
  const initial = await focusedBounds();
  await evaluate(`document.querySelector('.channel-main').scrollTop += ${6 - initial.bottom}`);
  const before = await focusedBounds();
  assert.ok(before.keyboard && before.top >= 0 && before.bottom >= 4 && before.bottom <= 8, JSON.stringify(before));
  await evaluate("window.channel.update(0)");
  assert.deepEqual(await focusedBounds(), before, "O painel mantém a rolagem se o cartão e o anel ainda couberem");
  await shot("foco-antes-de-chegar-lives-860");
  await evaluate("window.channel.update(3)");
  const after = await focusedBounds();
  assert.ok(after.key === discovery && after.keyboard && after.top >= 0 && after.bottom >= 0 && after.bottom <= 1 &&
    after.scroll > before.scroll, JSON.stringify(after));
  await shot("foco-apos-chegar-lives-860");

  await evaluate(`window.channelTiles = [...document.querySelectorAll(".channel-live-card")];
    document.querySelector(".channel-main").scrollTop = 0`);
  await click("account-settings");
  assert.equal(await evaluate("document.querySelector('.server-view').dataset.page"), "settings");
  await evaluate(`[...document.querySelectorAll(".settings-nav button")].find(node => node.textContent === "Aparência").click();
    document.querySelector('[aria-label="Tema da interface"] button[data-preview-theme="light"]').click()`);
  await click("back-channel");
  // Sem prévia, o cartão usa --surface-3 do tema (Papel: #e6e6e3).
  assert.deepEqual(await evaluate(`(() => {
    const tiles = [...document.querySelectorAll(".channel-live-card")];
    const palette = document.documentElement;
    return { theme: palette.dataset.theme, saved: localStorage.getItem("ms.theme"), sameNodes: tiles.every((tile, i) => tile === window.channelTiles[i]),
      neutral: tiles.length === 5 && tiles.every(tile => !tile.dataset.theme && getComputedStyle(tile).backgroundColor === "rgb(230, 230, 227)"),
      media: [...document.querySelectorAll(".qa-media")].map(node => node.dataset.theme) };
  })()`), { theme: "light", saved: "light", sameNodes: true, neutral: true, media: ["dark", "dark"] });
  await shot("papel-depois-da-conta-860");

  await evaluate("document.documentElement.dataset.theme = 'dark'; document.getElementById('app-browser-qa').disabled = true; document.getElementById('web-browser-qa').disabled = false");
  await mount(false);
  await evaluate("window.channel.update(3, false, true)");
  assert.equal(await evaluate("document.querySelectorAll('.channel-live-card').length"), 5);
  await focus("watch-bruno");
  await press("Enter", 13);
  assert.equal(await evaluate("window.channel.watchCalls[0].name"), "Bruno");
  await evaluate("window.channel.update(0)");
  assert.ok(await evaluate(`!${select("empty-share")} && !!${select("invite")}`));
  await evaluate("window.channel.dispose(); document.getElementById('app-browser-qa').disabled = false; document.getElementById('web-browser-qa').disabled = true");

  return { layouts, checks: [
    "Canal: primeiro resultado, 300 ms estáticos, erro repetido e desmontagem",
    "Canal: vazio, primeiro uso, destaque estável de uma a três lives, outros servidores e presença sem duplicatas",
    "Canal: F6, setas, Enter, Abrir ao lado, reconexão e recuperação do foco",
    "Canal: convite copiado e foco/rolagem preservados após atualização",
    "Canal: a chegada de três lives ajusta apenas o necessário para o foco no cartão de outro servidor",
    "Canal: trocar para Papel pela Conta atualiza as cinco superfícies neutras montadas e mantém a paleta de mídia",
    "Canal: grade em até 4 px das referências, três temas em 860 × 560 e viewer web",
  ] };
}
