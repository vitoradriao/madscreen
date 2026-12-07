import { strict as assert } from "node:assert";
import { writeFile } from "node:fs/promises";
import path from "node:path";

export async function checkSidebar({ evaluate, send, viewport, output }) {
  const mount = (count, lives = 3, app = true, extraServers = 0) => evaluate(
    `window.sidebar?.dispose(); window.sidebar = window.mountSidebar(${count}, ${lives}, ${app}, ${extraServers}); true`
  );
  const focused = () => evaluate("document.activeElement.dataset.focuskey || document.activeElement.classList[0]");
  const press = async (key, keyCode, modifiers = 0) => {
    const event = { key, code: key === "k" ? "KeyK" : key, modifiers, windowsVirtualKeyCode: keyCode };
    await send("Input.dispatchKeyEvent", { ...event, type: "keyDown", text: key === "Enter" ? "\r" : "" });
    await send("Input.dispatchKeyEvent", { ...event, type: "keyUp" });
  };
  const type = text => send("Input.insertText", { text });
  const channels = () => evaluate("[...document.querySelectorAll('.channel-pick:not([hidden]) .grow')].map(node => node.textContent)");
  const filter = ".channel-filter input";

  await viewport(1440, 900);
  await mount(8);
  assert.equal(await evaluate("!!document.querySelector('.channel-filter')"), false);
  await mount(9);
  assert.equal(await evaluate("!!document.querySelector('.channel-filter')"), true);

  const layouts = [];
  for (const [width, height] of [[1440, 900], [860, 560]]) {
    await viewport(width, height);
    for (const count of [4, 14]) {
      await mount(count);
      const layout = await evaluate(`new Promise(resolve => requestAnimationFrame(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect();
        const rail = box(".directory-rail"), side = box(".server-navigation"), dock = box(".share-dock");
        const profile = box(".channel-profile"), bar = box("#titlebar"), drag = box(".titlebar-drag");
        const scroller = document.querySelector(".side-channel-scroll");
        resolve({
          rail: rail.width, side: side.width, serverTitleWidth: box(".server-title-menu > summary").width, dockInSide: dock.left >= side.left && dock.right <= side.right,
          dockVisible: dock.top >= scroller.getBoundingClientRect().bottom && dock.bottom <= profile.top,
          profileBottom: profile.bottom, pageHeight: document.documentElement.scrollHeight,
          scrolls: scroller.scrollHeight > scroller.clientHeight && getComputedStyle(scroller).overflowY === "auto",
          titlebar: [bar.left, bar.top, bar.right, bar.height, drag.width],
          anchors: [box(".directory-brand").top, box(".side-invite").top, box(".side-label").top, box(".channel-pick").top, dock.top]
        });
      }))`);
      assert.deepEqual([layout.rail, layout.side, layout.pageHeight, layout.profileBottom], [72, 264, height, height]);
      assert.ok(layout.dockInSide && layout.dockVisible && layout.serverTitleWidth >= 236, JSON.stringify(layout));
      if (count === 14) assert.ok(layout.scrolls, JSON.stringify(layout));
      assert.deepEqual(layout.titlebar.slice(0, 4), [336, 0, width, 36]);
      assert.ok(layout.titlebar[4] > 0);
      // Medido nos PNGs 05 e 06: canal selecionado em y=154; com 14 canais, o primeiro canal em y=202.
      const expectedAnchors = [18, 78, 126, count === 4 ? 154 : 202, height - 177];
      assert.ok(layout.anchors.every((anchor, index) => Math.abs(anchor - expectedAnchors[index]) <= 4),
        JSON.stringify({ width, count, anchors: layout.anchors, expectedAnchors }));
      layouts.push({ width, height, channels: count, ...layout });
      const screenshot = await send("Page.captureScreenshot", { format: "png" });
      await writeFile(path.join(output, `sidebar-${count}-${width}.png`), Buffer.from(screenshot.data, "base64"));
    }
  }

  await viewport(860, 560);
  for (const [theme, width] of [["dark", 2], ["light", 2], ["contrast", 3]]) {
    await mount(14);
    await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    for (const label of ["Minimizar", "Maximizar", "Fechar"]) {
      await press("Tab", 9);
      const outline = await evaluate(`(() => {
        const active = document.activeElement;
        const style = getComputedStyle(active);
        return [active.ariaLabel, active.matches(":focus-visible"), parseFloat(style.outlineWidth), parseFloat(style.outlineOffset)];
      })()`);
      assert.deepEqual(outline, [label, true, width, -width]);
    }
  }
  await evaluate("document.documentElement.dataset.theme = 'dark'");
  await mount(9);
  await press("Tab", 9);
  assert.equal(await focused(), "titlebar-btn");
  await press("k", 75, 2);
  const titlebarShortcut = await focused();

  await evaluate(`document.querySelector(".server-view").hidden = true; document.querySelector("#titlebar button").focus()`);
  await press("k", 75, 2);
  assert.equal(await focused(), "titlebar-btn", "O atalho deve ignorar o diretório oculto");
  await evaluate(`document.querySelector(".server-view").hidden = false; window.sidebar.dispose()`);
  await press("k", 75, 2);
  assert.equal(await focused(), "titlebar-btn", "O atalho deve sair ao desmontar o diretório");

  const extraServers = 12;
  await mount(8, 3, true, extraServers);
  await press("Tab", 9);
  await press("k", 75, 2);
  assert.equal(await focused(), "titlebar-btn", "Sem filtro, o atalho não muda o foco");
  const lastServer = "server-qa-extra-" + extraServers;
  const railPositions = () => evaluate(`(() => {
    const rail = document.querySelector(".server-rail");
    const item = rail.querySelector('[data-focuskey="${lastServer}"]');
    const area = rail.getBoundingClientRect(), button = item.getBoundingClientRect();
    return { scrollTop: rail.scrollTop, visible: button.top >= area.top && button.bottom <= area.bottom,
      focused: item === document.activeElement, selected: item.getAttribute("aria-pressed") === "true" };
  })()`);
  assert.equal((await railPositions()).visible, false, "O servidor alvo começa fora da área visível");
  await evaluate(`document.querySelector(".server-pick[aria-pressed=true]").focus()`);
  for (let index = 0; index < extraServers + 2; index++) await press("ArrowDown", 40);
  const beforeEnter = await railPositions();
  assert.ok(beforeEnter.scrollTop > 0 && beforeEnter.visible && beforeEnter.focused, JSON.stringify(beforeEnter));
  await press("Enter", 13);
  const afterEnter = await railPositions();
  assert.ok(afterEnter.selected && afterEnter.focused, JSON.stringify(afterEnter));
  assert.deepEqual({ titlebarShortcut, focusedServerVisible: afterEnter.visible },
    { titlebarShortcut: "channel-filter", focusedServerVisible: true });

  await evaluate("document.getElementById('app-browser-qa').disabled = true; document.getElementById('web-browser-qa').disabled = false");
  await mount(14, 3, false);
  assert.ok(await evaluate(`(() => {
    const scroll = document.querySelector(".side-channel-scroll");
    return scroll.scrollHeight > scroll.clientHeight && document.querySelector(".channel-profile").getBoundingClientRect().bottom <= innerHeight;
  })()`), "A lista do viewer web deve rolar dentro da lateral");
  assert.equal(await evaluate("!!document.querySelector('#titlebar')"), false);
  await evaluate("document.querySelector('.server-pick[aria-pressed=true]').focus()");
  assert.equal(await focused(), "server-qa-server");
  assert.equal(await evaluate("document.querySelectorAll('.server-rail [tabindex=\"0\"]').length"), 1);
  await press("ArrowDown", 40);
  assert.equal(await focused(), "server-qa-ranked");
  assert.equal(await evaluate("document.activeElement.tabIndex"), 0);
  await press("ArrowUp", 38);
  assert.equal(await focused(), "server-qa-server");

  await press("F6", 117);
  assert.equal(await focused(), "channel-filter");
  await press("F6", 117);
  assert.equal(await focused(), "server-content");
  await press("F6", 117);
  assert.equal(await focused(), "server-qa-server");
  await press("F6", 117, 8);
  assert.equal(await focused(), "server-content");

  await press("k", 75, 2);
  assert.equal(await focused(), "channel-filter");
  await type("val");
  assert.deepEqual(await channels(), ["valorant"]);
  await evaluate("document.activeElement.setSelectionRange(1, 2); window.sidebar.update(); true");
  assert.deepEqual(await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(filter)}); return [input === document.activeElement, input.value, input.selectionStart, input.selectionEnd] })()`),
    [true, "val", 1, 2]);
  await press("ArrowDown", 40);
  assert.equal(await focused(), "channel-8");
  await press("Enter", 13);
  assert.deepEqual(await evaluate("[document.querySelector('.channel-pick[aria-current=true]').dataset.focuskey, document.querySelector('.topbar-title h1').textContent]"),
    ["channel-8", "#valorant"]);
  await press("Escape", 27);
  assert.equal((await channels()).length, 14);
  assert.equal(await focused(), "channel-filter");
  await type("MUSICA");
  assert.deepEqual(await channels(), ["música"]);
  await press("Escape", 27);
  await press("ArrowDown", 40);
  assert.equal(await focused(), "channel-0");
  await press("ArrowDown", 40);
  assert.equal(await focused(), "channel-1");
  await press("ArrowUp", 38);
  assert.equal(await focused(), "channel-0");
  await press("k", 75, 2);
  await type("xyz");
  assert.equal(await evaluate("document.querySelector('.channel-filter-empty [role=status]').textContent"), "Nenhum canal com 'xyz'");
  await evaluate("document.querySelector('.channel-filter-empty button').click()");
  assert.equal((await channels()).length, 14);
  assert.equal(await focused(), "channel-filter");

  await evaluate("document.querySelector('[data-focuskey=side-live-Carol]').click()");
  assert.deepEqual(await evaluate("window.sidebar.watched"), ["Carol"]);
  await evaluate("window.sidebar.update(14, 4)");
  assert.deepEqual(await evaluate("[document.querySelectorAll('.side-live-avatar').length, document.querySelector('.side-live-more').textContent]"), [3, "+1"]);
  await evaluate("window.sidebar.update(14, 0)");
  assert.equal(await evaluate("!!document.querySelector('.side-live')"), false);
  assert.ok(await evaluate(`(() => {
    const name = [...document.querySelectorAll(".channel-pick .grow")].at(-1);
    return name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === "ellipsis";
  })()`));
  await evaluate("window.sidebar.update(0); window.sidebar.showError(new Error('Falha de teste')); true");
  assert.deepEqual(await channels(), []);
  assert.ok(await evaluate("document.querySelector('.server-view .banner.error').textContent.includes('Falha de teste')"));
  await evaluate("window.sidebar.dispose(); document.querySelector('.server-pick[aria-pressed=true]').focus()");
  assert.equal(await evaluate(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {key:"F6", bubbles:true, cancelable:true}))`), true);
  assert.equal(await focused(), "server-qa-server");
  return layouts;
}
