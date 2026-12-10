// Captura o ponto de entrada real do app com IPC e dados locais simulados.
// Nunca cria arquivos para telas ainda não mapeadas.
import { build } from "../../viewer/node_modules/esbuild/lib/main.js";
import { launchChrome } from "../../viewer/tests/chrome-launch.mjs";
import { readCss } from "./read-css.mjs";
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = path.join(root, "artifacts/fidelidade/capturas");
await mkdir(output, { recursive: true });
const statesOutput = path.join(root, "artifacts/fidelidade/estados");
await mkdir(statesOutput, { recursive: true });
const captured = [];
const partial = {
  "02-entrar-sem-discord.png": "Prancha com dois formulários; a comparação de aceite é feita cartão por cartão.",
  "12-bandeja-atalhos-windows.png": "Janela real com IPC simulado sobre fundo neutro; sem área de trabalho ou bandeja nativas.",
  "13-bandeja-atalhos-linux.png": "Janela real com IPC simulado sobre fundo neutro; sem menu e portal Linux nativos.",
  "14-player-compacto-mini.png": "Cartão compacto real; não inclui a janela separada de mini-player ilustrada na referência.",
  "20-estados.png": "Montagem de estados reais capturados separadamente; pausa do transmissor substitui estado de receptor ainda indisponível.",
  "21-foco-de-teclado.png": "Foco real em Assistir; a referência também inclui anotações de ordem de foco.",
  "22-menus-e-dialogos.png": "Um diálogo real; a referência reúne vários menus e diálogos simultaneamente.",
};
const saveManifest = () => writeFile(path.join(output, "manifest.json"), JSON.stringify({ captures: captured, partial }, null, 2) + "\n");
await saveManifest();
const bundle = await build({
  entryPoints: [path.join(root, "viewer/tests/fidelidade-app.ts")], bundle: true, write: false,
  format: "esm", platform: "browser", target: "es2022", loader: { ".css": "empty" },
  alias: { "livekit-client": path.join(root, "viewer/tests/fake-sdk.mjs"), "@shared": path.join(root, "viewer/shared") },
  define: { "import.meta.env.VITE_MADSCREEN_URL": JSON.stringify("http://127.0.0.1") },
});
const webBundle = await build({
  entryPoints: [path.join(root, "viewer/web/main.ts")], bundle: true, write: false,
  format: "iife", platform: "browser", target: "es2022",
  alias: { "livekit-client": path.join(root, "viewer/tests/fake-sdk.mjs") },
});
const trayBundle = await build({
  entryPoints: [path.join(root, "viewer/tests/fidelidade-tray.ts")], bundle: true, write: false,
  format: "esm", platform: "browser", target: "es2022", loader: { ".css": "empty" },
  alias: { "@shared": path.join(root, "viewer/shared") },
});
const css = await readCss(path.join(root, "viewer/shared/tokens.css")) + "\n" +
  await readFile(path.join(root, "apps/madscreen-app/src/styles.css"), "utf8") + "\n" +
  await readFile(path.join(root, "apps/madscreen-app/src/views/picker.css"), "utf8") + "\n" +
  await readFile(path.join(root, "viewer/shared/redesign.css"), "utf8");
const html = (await readFile(path.join(root, "apps/madscreen-app/index.html"), "utf8"))
  .replace("</head>", `<style>${css}</style></head>`).replace('/src/main.ts', '/fixture.js');
const webHtml = await readFile(path.join(root, "viewer/web/index.html"), "utf8");
const webCss = await readCss(path.join(root, "viewer/shared/tokens.css")) + "\n" + await readFile(path.join(root, "viewer/web/web.css"), "utf8");
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === "/fixture.js") { res.setHeader("Content-Type", "text/javascript"); res.end(bundle.outputFiles[0].text); return; }
    if (pathname === "/web.js") { res.setHeader("Content-Type", "text/javascript"); res.end(webBundle.outputFiles[0].text); return; }
    if (pathname === "/tray-fixture.js") { res.setHeader("Content-Type", "text/javascript"); res.end(trayBundle.outputFiles[0].text); return; }
    if (pathname === "/tray.html") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html><head><style>${css}</style></head><body><script type="module" src="/tray-fixture.js"></script></body></html>`); return;
    }
    if (pathname === "/tray-host") {
      const linux = new URL(req.url, "http://localhost").searchParams.has("linux");
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html><head><style>body{margin:0;background:#08090b}iframe{position:absolute;border:0;${linux ? "width:300px;height:360px;left:524px;top:295px" : "width:360px;height:416px;right:20px;bottom:70px"}}</style></head><body><iframe title="Controle da live" src="/tray.html"></iframe></body></html>`); return;
    }
    if (pathname === "/web.css") { res.setHeader("Content-Type", "text/css"); res.end(webCss); return; }
    if (pathname === "/i/TEST-2026") { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(webHtml); return; }
    if (pathname === "/api/invites/preview") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ kind: "server", inviter: { id: "bruno", username: "bruno", displayName: "Bruno", avatar: "/fixtures/bruno.jpg" }, expiresAt: Math.floor(Date.now() / 1000) + 604800, maxUses: 5, uses: 1, server: { id: "sempre", name: "Os de Sempre", memberCount: 9, liveCount: 3 }, channel: { id: "geral", name: "geral" } })); return;
    }
    if (pathname === "/app/info") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ downloadAvailable: true })); return; }
    if (/^\/estados\/(fim|reconexao|pausa|servico|vazio|limite)\.png$/.test(pathname)) {
      res.setHeader("Content-Type", "image/png"); res.end(await readFile(path.join(statesOutput, path.basename(pathname)))); return;
    }
    if (pathname === "/estados") {
      const items = [["fim", "A live acabou"], ["reconexao", "Reconectando"], ["pausa", "Imagem pausada"], ["servico", "Sua conexão piorou"], ["vazio", "Ninguém ao vivo"], ["limite", "Limite de lives"]];
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><style>body{margin:48px;background:#08090b;color:#f4f4f5;font:14px system-ui}h1{font-size:28px;margin:0 0 8px}p{color:#aaa;margin:0 0 28px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:24px}figure{margin:0}img{display:block;width:100%;height:244px;object-fit:contain;background:#121319;border-radius:16px}figcaption{font-weight:600;margin-top:12px}</style></head><body><h1>Estados da transmissão</h1><p>Montagem de capturas de estados reais do app com dados simulados.</p><div class="grid">${items.map(([id, label]) => `<figure><img src="/estados/${id}.png" alt=""><figcaption>${label}</figcaption></figure>`).join("")}</div></body></html>`); return;
    }
    if (/^\/fixtures\/[a-z0-9]+\.jpg$/.test(pathname)) {
      res.setHeader("Content-Type", "image/jpeg");
      res.end(await readFile(path.join(root, "viewer/tests/fixtures/fidelidade", path.basename(pathname)))); return;
    }
    if (pathname === "/textura-glitter-64.png") {
      res.setHeader("Content-Type", "image/png");
      res.end(await readFile(path.join(root, "apps/madscreen-app/public/textura-glitter-64.png"))); return;
    }
    if (/^\/vitrine\/[a-z0-9-]+\.jpg$/.test(pathname)) {
      res.setHeader("Content-Type", "image/jpeg");
      res.end(await readFile(path.join(root, "apps/madscreen-app/public/vitrine", path.basename(pathname)))); return;
    }
    if (pathname === "/") { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(html); return; }
    res.writeHead(404).end();
  } catch { res.writeHead(500).end(); }
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
let chrome, socket;
try {
  chrome = await launchChrome({ profileRoot: path.join(root, "target/fidelity-browser"), args: ["--headless=new", "--no-first-run", "--disable-background-networking", "--autoplay-policy=no-user-gesture-required"] });
  const tabs = await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json();
  socket = new WebSocket(tabs.find(tab => tab.type === "page" && tab.url === "about:blank").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let sequence = 0;
  const pending = new Map(), errors = [];
  socket.onmessage = event => {
    const value = JSON.parse(event.data);
    if (value.method === "Runtime.exceptionThrown") errors.push(value.params.exceptionDetails.exception?.description ?? value.params.exceptionDetails.text);
    if (value.id && pending.has(value.id)) {
      const item = pending.get(value.id); pending.delete(value.id);
      value.error ? item.reject(Error(value.error.message)) : item.resolve(value.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(Error(`Tempo esgotado: ${method}`)); }, 15000);
    pending.set(id, { resolve: value => { clearTimeout(timer); resolve(value); }, reject: error => { clearTimeout(timer); reject(error); } });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async expression => {
    let value;
    try { value = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }); }
    catch (error) { throw Error(`Falha ao avaliar ${expression.slice(0, 100)}: ${error.message}`); }
    if (value.exceptionDetails) throw Error(value.exceptionDetails.exception?.description ?? value.exceptionDetails.text);
    return value.result.value;
  };
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["https://*", "wss://*"] });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  const until = async (expression, label) => {
    const ready = await evaluate(`new Promise(resolve => { const end = Date.now() + 10000; const tick = () => {
      if (${expression}) resolve(true); else if (Date.now() > end) resolve(false); else setTimeout(tick, 50);
    }; tick(); })`);
    if (!ready) throw Error(`${label}: ${JSON.stringify(errors)}`);
  };
  const capture = async name => {
    if (errors.length) throw Error(`Erros ao montar o app: ${JSON.stringify(errors)}`);
    await evaluate("Promise.all(document.getAnimations().map(a => a.finished.catch(() => {}))).then(() => true)");
    const image = await send("Page.captureScreenshot", { format: "png" });
    await writeFile(path.join(output, name), Buffer.from(image.data, "base64"));
    captured.push(name);
    await saveManifest();
    console.log(`Capturada: ${name}`);
  };
  const captureState = async (selector, name) => {
    const rect = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 }; })()`);
    if (rect.width < 1 || rect.height < 1) throw Error(`Estado invisível: ${name}`);
    const image = await send("Page.captureScreenshot", { format: "png", clip: rect });
    await writeFile(path.join(statesOutput, `${name}.png`), Buffer.from(image.data, "base64"));
  };
  await until("document.querySelector('.channel-main') && document.querySelector('#titlebar .titlebar-controls')", "O app não montou o canal real");
  await evaluate(`document.querySelector('[data-focuskey="toggle-members"]').click()`);
  await evaluate("document.fonts.ready");
  await evaluate(`Promise.all([...document.images].filter(image => image.getBoundingClientRect().width > 0)
    .map(image => { image.loading = 'eager'; return image.decode(); }))`);
  await capture("05-canal.png");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await evaluate(`document.querySelector('[data-focuskey="other-servers-all"]').focus({ preventScroll: true })`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", text: "\r", unmodifiedText: "\r", windowsVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await until("document.querySelector('[data-focuskey=other-lives-back]:focus-visible')", "Foco visivel nao chegou ao botao Voltar");
  console.log("Vista outras lives:", JSON.stringify(await evaluate(`(() => {
    const back = document.querySelector('[data-focuskey="other-lives-back"]');
    const rect = element => { const r = element.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
    const style = getComputedStyle(back);
    return { back: rect(back), heading: rect(document.querySelector('.other-lives-heading h1')),
      card: rect(document.querySelector('.other-lives-grid .channel-discovery-card')),
      focus: [style.outlineStyle, style.outlineWidth, style.outlineOffset, style.outlineColor] };
  })()`)));
  await capture("05a-lives-outros-servidores.png");
  await evaluate(`document.querySelector('[data-focuskey="other-lives-back"]').click()`);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await evaluate(`document.querySelector('[data-focuskey="watch-bruno"]').focus()`);
  await until("document.querySelector('[data-focuskey=watch-bruno]:focus-visible')", "Foco no controle Assistir não apareceu");
  await capture("21-foco-de-teclado.png");
  const pressEsc = async () => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  };
  await evaluate(`document.querySelector('.server-title-menu summary').click(); document.querySelector('[data-focuskey="server-remove"]').click()`);
  await until("document.querySelector('dialog.server-dialog[open] input')", "Confirmação de apagar servidor não abriu");
  await evaluate(`document.querySelector('dialog.server-dialog[open] input').value = 'Os de Semp'; document.querySelector('dialog.server-dialog[open] input').dispatchEvent(new Event('input', { bubbles: true }))`);
  await until("document.querySelector('dialog.server-dialog[open] button[type=submit]')?.disabled === true", "Botão apagar não ficou desabilitado");
  await capture("22-menus-e-dialogos.png");
  await evaluate(`[...document.querySelectorAll('dialog.server-dialog[open] button')].find(node => node.textContent === 'Cancelar').click()`);
  await until("!document.querySelector('dialog.server-dialog[open]')", "Confirmação não fechou");
  if (await evaluate("Boolean(document.querySelector('.server-title-menu[open]'))")) {
    await pressEsc();
    await until("!document.querySelector('.server-title-menu[open]')", "Menu do servidor não fechou");
  }
  await evaluate(`document.querySelector('.server-title-menu > summary').click()`);
  await until("document.querySelector('.server-title-menu[open] [data-focuskey=server-rename]') && document.querySelector('.server-title-menu[open] [data-focuskey=server-remove]')", "Menu do servidor não exibiu ações");
  await capture("22-menu-servidor.png");
  await pressEsc();
  await until("!document.querySelector('.server-title-menu[open]')", "Menu do servidor não fechou no Esc");
  await evaluate(`document.querySelector('.server-title-menu > summary').click()`);
  await until("document.querySelector('.server-title-menu[open] [data-focuskey=server-rename]')", "Ação Renomear servidor ausente");
  await evaluate(`document.querySelector('[data-focuskey="server-rename"]').click()`);
  await until("document.querySelector('dialog.server-dialog[open] input')?.value === 'Os de Sempre' && document.querySelector('dialog.server-dialog[open] button[type=submit]')?.textContent === 'Renomear'", "Diálogo Renomear servidor não abriu");
  await capture("22-dialogo-renomear.png");
  await evaluate(`[...document.querySelectorAll('dialog.server-dialog[open] button')].find(node => node.textContent === 'Cancelar').click()`);
  await until("!document.querySelector('dialog.server-dialog[open]')", "Diálogo Renomear servidor não fechou");
  if (await evaluate("Boolean(document.querySelector('.server-title-menu[open]'))")) {
    await pressEsc();
    await until("!document.querySelector('.server-title-menu[open]')", "Menu do servidor não fechou após diálogo");
  }
  await evaluate(`document.querySelector('[data-action-menu="channel-geral"] > summary').click()`);
  await until("document.querySelector('[data-action-menu=channel-geral][open] [data-focuskey=channel-rename]')", "Menu do canal não exibiu ação");
  await capture("22-menu-canal.png");
  await pressEsc();
  await until("!document.querySelector('[data-action-menu=channel-geral][open]')", "Menu do canal não fechou no Esc");
  if (await evaluate("Boolean(document.querySelector('.server-members')?.hidden)")) {
    await evaluate(`document.querySelector('[data-focuskey="toggle-members"]').click()`);
    await until("!document.querySelector('.server-members')?.hidden", "Lista de membros não abriu");
  }
  await evaluate(`document.querySelector('[data-action-menu="member-bruno"] > summary').click()`);
  await until("document.querySelector('[data-action-menu=member-bruno][open] [data-focuskey=kick-bruno]')", "Menu do membro não exibiu ação");
  await capture("22-menu-membro.png");
  await pressEsc();
  await until("!document.querySelector('[data-action-menu=member-bruno][open]')", "Menu do membro não fechou no Esc");
  await evaluate(`document.querySelector('[data-focuskey="toggle-members"]').click()`);
  await until("document.querySelector('.server-members')?.hidden", "Lista de membros não recolheu");
  await evaluate(`document.querySelector('[data-focuskey="invite"]').click()`);
  await until("document.querySelector('dialog.server-dialog[open] [data-focuskey=close-invite]')", "Convite não abriu");
  await until(`(() => {
    const dialog = document.querySelector('dialog.server-dialog[open]');
    const section = dialog?.querySelector('.invite-active-section');
    const select = dialog?.querySelector('[data-focuskey="invite-channel"]');
    const revokeButtons = [...(section?.querySelectorAll('button') ?? [])].filter(b => b.textContent === 'Revogar' && !b.disabled);
    return Boolean(section?.textContent?.includes('Convites ativos'))
      && revokeButtons.length === 2
      && Boolean(select?.value)
      && !section?.querySelector('.banner.error');
  })()`, "Convites ativos da tela 15 não carregaram");
  await evaluate(`document.querySelector('dialog.server-dialog[open] [data-focuskey="copy-invite"]').click()`);
  await until("document.querySelector('.invite-confirm')?.textContent?.startsWith('Copiado.')", "Confirmação de cópia não apareceu");
  await capture("15-convidar-pessoas.png");
  await evaluate(`document.querySelector('dialog.server-dialog[open] [data-focuskey=close-invite]').click()`);
  await until("!document.querySelector('dialog.server-dialog[open]')", "Convite não fechou");
  await evaluate(`document.querySelector('[data-focuskey="account-settings"]').click()`);
  await until("document.querySelector('.server-view')?.dataset.page === 'settings'", "Conta não abriu");
  await until("[...document.querySelectorAll('.recovery-settings button')].some(b => b.textContent.includes('Trocar senha'))", "Senha não apareceu");
  await evaluate("[...document.querySelectorAll('.recovery-settings button')].find(b => b.textContent.includes('Trocar senha')).click()");
  for (const theme of ["dark", "light", "contrast"]) {
    await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await capture(`senha-configuracoes-${theme}.png`);
  }
  await evaluate("document.documentElement.dataset.theme = 'dark'");
  for (const [title, name] of [["Aparência", "17-conta-aparencia.png"], ["Atalhos", "18-conta-atalhos.png"]]) {
    await evaluate(`[...document.querySelectorAll('.settings-nav button')].find(node => node.textContent === ${JSON.stringify(title)}).click()`);
    await until(`document.querySelector('.settings-panel[aria-label=${JSON.stringify(title)}]:not([hidden])')`, `Seção ${title} não abriu`);
    if (title === "Aparência") await evaluate("(document.querySelectorAll('.settings-note').forEach(n => n.hidden = false), true)");
    await capture(name);
    if (title === "Atalhos") {
      const measureAtalhos = (checkReachable = false) => evaluate(`new Promise((resolve, reject) => requestAnimationFrame(() => requestAnimationFrame(() => { try {
        const panel = document.querySelector('.settings-panel[aria-label="Atalhos"]');
        const sections = document.querySelector('.settings-sections');
        const desc = panel.querySelector('.shortcut-section > p.small').getBoundingClientRect();
        const banner = panel.querySelector('.shortcut-banner').getBoundingClientRect();
        const casesEl = panel.querySelector('.shortcut-cases');
        const cases = casesEl.getBoundingClientRect();
        const rows = [...panel.querySelectorAll('.shortcut-row')];
        const r = node => ({ left: Math.round(node.left), top: Math.round(node.top), right: Math.round(node.right), bottom: Math.round(node.bottom), width: Math.round(node.width), height: Math.round(node.height) });
        const keys = rows.map(row => {
          if (${checkReachable}) row.scrollIntoView({ block: "nearest" });
          const btn = row.querySelector('.shortcut-key-btn').getBoundingClientRect();
          const st = row.querySelector('[role="status"]').getBoundingClientRect();
          const viewRect = sections.getBoundingClientRect();
          const rowRect = row.getBoundingClientRect();
          const inView = btn.top >= Math.max(viewRect.top, 0) && btn.bottom <= Math.min(viewRect.bottom, innerHeight) && btn.left >= Math.max(viewRect.left, 0) && btn.right <= Math.min(viewRect.right, innerWidth);
          const casesNow = casesEl.getBoundingClientRect();
          const overlapsCases = !(rowRect.bottom <= casesNow.top || rowRect.top >= casesNow.bottom || rowRect.right <= casesNow.left || rowRect.left >= casesNow.right);
          return { label: row.querySelector('strong').textContent, keyLeft: Math.round(btn.left), keyTop: Math.round(btn.top), keyBottom: Math.round(btn.bottom), statusRight: Math.round(st.right), inView, overlapsCases };
        });
        if (${checkReachable}) sections.scrollTop = 0;
        const overflowX = document.documentElement.scrollWidth > innerWidth || sections.scrollWidth > sections.clientWidth + 1;
        const casesClipped = casesEl.scrollWidth > casesEl.clientWidth + 1;
        resolve({
          viewport: [innerWidth, innerHeight],
          scrollWidth: [document.documentElement.scrollWidth, sections.scrollWidth, sections.clientWidth],
          scrollHeight: [sections.scrollHeight, sections.clientHeight],
          scrollable: getComputedStyle(sections).overflowY !== "visible" && sections.scrollHeight > sections.clientHeight,
          overflowX,
          casesClipped,
          desc: r(desc),
          banner: r(banner),
          cases: r(cases),
          casesRightOfBanner: cases.left >= banner.right,
          casesBelowBanner: cases.top >= banner.bottom,
          keys,
        });
      } catch (err) { reject(err); } })))`);
      const wideAtalhos = await measureAtalhos(false);
      let wideLowAtalhos, narrowAtalhos, narrowShot;
      try {
        await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 660, deviceScaleFactor: 1, mobile: false });
        wideLowAtalhos = await measureAtalhos(true);
        await send("Emulation.setDeviceMetricsOverride", { width: 1020, height: 660, deviceScaleFactor: 1, mobile: false });
        narrowAtalhos = await measureAtalhos(true);
        narrowShot = await send("Page.captureScreenshot", { format: "png" });
      } finally {
        await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      }
      await writeFile(path.join(statesOutput, "atalhos-estreito.png"), Buffer.from(narrowShot.data, "base64"));
      console.log("Atalhos medidas:", JSON.stringify({ wide: wideAtalhos, wideLow: wideLowAtalhos, narrow: narrowAtalhos }));
      if (!wideAtalhos.casesRightOfBanner || wideAtalhos.cases.right > 1440) throw Error("Quadro Outros casos fora da direita em 1440x900: " + JSON.stringify(wideAtalhos));
      if (!wideLowAtalhos.casesRightOfBanner || wideLowAtalhos.overflowX || !wideLowAtalhos.scrollable || wideLowAtalhos.keys.length !== 7 || wideLowAtalhos.keys.some(k => !k.inView || k.overlapsCases)) {
        throw Error("Geometria larga baixa de Atalhos falhou em 1440x660: " + JSON.stringify(wideLowAtalhos));
      }
      if (narrowAtalhos.overflowX || narrowAtalhos.casesClipped || !narrowAtalhos.casesBelowBanner || !narrowAtalhos.scrollable || narrowAtalhos.keys.length !== 7 || narrowAtalhos.keys.some(k => !k.inView || k.overlapsCases)) {
        throw Error("Geometria estreita de Atalhos falhou em 1020x660: " + JSON.stringify(narrowAtalhos));
      }
    }
  }
  await until("[...document.querySelectorAll('.settings-nav button')].some(node => node.textContent === 'Serviço de transmissão' && !node.hidden)", "Serviço de transmissão não abriu para o administrador");
  await evaluate(`[...document.querySelectorAll('.settings-nav button')].find(node => node.textContent === 'Serviço de transmissão').click()`);
  await until("document.querySelector('.settings-panel[aria-label=\"Serviço de transmissão\"]:not([hidden])')", "Seção do serviço não abriu");
  await capture("25-conta-servico-admin.png");
  for (const [theme, name] of [["light", "23-canal-papel.png"], ["contrast", "24-canal-alto-contraste.png"]]) {
    await evaluate(`[...document.querySelectorAll('.settings-nav button')].find(node => node.textContent === 'Aparência').click(); document.querySelector('[data-preview-theme=${JSON.stringify(theme)}]').click()`);
    await until(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`, `Tema ${theme} não foi aplicado`);
    await evaluate(`document.querySelector('[data-focuskey="server-sempre"]').click()`);
    await until("document.querySelector('.server-view')?.dataset.page === 'servers'", "O canal não reabriu");
    await capture(name);
    await evaluate(`document.querySelector('[data-focuskey="account-settings"]').click()`);
    await until("document.querySelector('.server-view')?.dataset.page === 'settings'", "Conta não reabriu");
  }
  await evaluate(`document.querySelector('[data-preview-theme="dark"]').click()`);
  await until("document.documentElement.dataset.theme === 'dark'", "Tema Cinema não foi restaurado");
  await evaluate(`document.querySelector('[data-focuskey="server-sempre"]').click()`);
  await until("document.querySelector('.server-view')?.dataset.page === 'servers' && document.querySelector('[data-focuskey=watch-bruno]')", "O canal não reabriu");
  await evaluate(`document.querySelector('[data-focuskey="share-here"]').click()`);
  await until("document.querySelector('.pk-card img')", "Seletor de fontes não abriu");
  await evaluate(`document.querySelector('.pk-card img').decode()`);
  await evaluate(`document.querySelector('.pk-card').click()`);
  await until("document.querySelector('.pk-side .share-test-status')?.textContent?.startsWith('O envio medido') && [...document.querySelectorAll('.pk-side .share-metric .share-value')].every(node => node.textContent !== '—')", "Medição da conexão não apareceu");
  await capture("10-compartilhar-tela.png");
  await evaluate(`document.querySelector('.pk-close').click()`);
  await until("!document.querySelector('.pk-overlay')", "Seletor de fontes não fechou");
  await evaluate(`document.querySelector('[data-focuskey="watch-bruno"]').click(); fidelidade.tracks('bruno', true)`);
  await until("document.querySelector('.watch-panel')?.dataset.state === 'playing' && document.querySelector('.watch-immersive-stage video')?.videoHeight > 0", "A live de Bruno não abriu");
  const theater = await evaluate(`({ rail: getComputedStyle(document.querySelector('.directory-rail')).visibility,
    fullscreen: !!document.fullscreenElement || !!document.querySelector('[data-window-fs]'), stats: !!document.querySelector('.player-stats'),
    identity: document.querySelector('.watch-immersive-stage .watch-identity')?.textContent,
    elapsed: document.querySelector('.watch-immersive-stage .watch-compact-time:not([hidden])')?.textContent })`);
  if (theater.rail !== "hidden" || theater.fullscreen || theater.stats || !theater.identity?.includes("Bruno") || !/^1:24:\d\d$/.test(theater.elapsed ?? "")) {
    throw Error(`Teatro inesperado: ${JSON.stringify(theater)}`);
  }
  await until("document.querySelectorAll('.watch-immersive-stage .watch-spectator-avatars .avatar').length === 2", "Avatares de quem assiste não apareceram");
  await evaluate(`(() => { const ambiguous = structuredClone(fidelidade.snapshot); const other = structuredClone(ambiguous.servers[0].channels[0].live[0]); other.id = 'bruno-2'; other.username = 'bruno-2'; ambiguous.servers[0].channels[1].live.push(other); fidelidade.publish(ambiguous); })()`);
  await until("document.querySelectorAll('.watch-immersive-stage .watch-spectator-avatars .avatar').length === 0", "Nome ambíguo não ocultou os avatares");
  await evaluate("fidelidade.publish(fidelidade.snapshot)");
  await until("document.querySelectorAll('.watch-immersive-stage .watch-spectator-avatars .avatar').length === 2", "Avatares não voltaram após restaurar a presença");
  await evaluate(`document.querySelector('.watch-alongside').click()`);
  await until("document.querySelector('.watch-alongside-picker:not([hidden])')", "Lista de lives não abriu");
  const captureWatching = async name => {
    await evaluate("fidelidade.assistindo()");
    await until("document.querySelector('.watch-immersive-stage .watch-metadata')?.textContent === 'Neon Run — capítulo 4'", `Cabeçalho fora do desenho em ${name}`);
    const spectators = await evaluate(`(async () => {
      const root = document.querySelector('.watch-immersive-stage .watch-spectator-avatars');
      const images = [...root.querySelectorAll('img')];
      for (const image of images) image.loading = 'eager';
      await Promise.all(images.map(image => image.decode().catch(() => undefined)));
      return { count: root.querySelectorAll('.avatar').length, widths: images.map(image => image.naturalWidth), html: root.outerHTML };
    })()`);
    if (spectators.count !== 3 || spectators.widths.length !== 2 || spectators.widths.some(width => width <= 0)) {
      throw Error(`Avatares de quem assiste incompletos em ${name}: ${spectators.html}`);
    }
    let assistindoTime = "";
    for (let attempt = 0; attempt < 3 && assistindoTime !== "1:24:08"; attempt++) {
      await evaluate("fidelidade.assistindo()");
      await new Promise(resolve => setTimeout(resolve, 50));
      assistindoTime = await evaluate("document.querySelector('.watch-immersive-stage .watch-compact-time:not([hidden])')?.textContent");
    }
    if (assistindoTime !== "1:24:08") throw Error(`Relógio fora do desenho em ${name}: ${assistindoTime}`);
    await capture(name);
    await evaluate("fidelidade.publish(fidelidade.snapshot)");
  };
  await captureWatching("07-assistindo.png");
  await evaluate(`document.querySelector('.watch-alongside').click(); fidelidade.reconnect('bruno', false)`);
  await until("document.querySelector('.watch-panel')?.dataset.state === 'connecting'", "Reconexão não apareceu");
  await captureState(".watch-immersive-stage", "reconexao");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  await until("document.querySelector('[data-focuskey=watch-bruno]')", "Canal não reabriu após reconexão simulada");
  await evaluate(`document.querySelector('[data-focuskey="watch-bruno"]').click(); fidelidade.tracks('bruno', true)`);
  await until("document.querySelector('.watch-panel')?.dataset.state === 'playing'", "Live não reabriu");
  await evaluate(`document.querySelector('.watch-info').click()`);
  await until("document.querySelector('.watch-diagnostics[open]') && document.querySelector('.watch-diagnostics[open] dd')?.textContent !== '—'", "Detalhes não abriram com métricas");
  await captureWatching("09-detalhes-da-live.png");
  await evaluate(`document.querySelector('.watch-diagnostics[open] .watch-help-close').click()`);
  await until("!document.querySelector('.watch-diagnostics[open]')", "Detalhes não fecharam");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  await until("document.querySelector('[data-focuskey=watch-bruno]')", "Canal não reabriu para duas lives");
  await evaluate("fidelidade.duasLives()");
  await until("document.body.textContent?.includes('Vale Antigo, primeira masmorra')", "Títulos de duas lives não apareceram");
  await evaluate(`document.querySelector('[data-focuskey="watch-bruno"]').click(); fidelidade.tracks('bruno', false)`);
  await until("document.querySelector('.watch-panel')?.dataset.state === 'playing'", "Bruno não abriu para duas lives");
  await evaluate(`document.querySelector('.watch-alongside').click();
    [...document.querySelectorAll('.watch-alongside-choice')].find(node => node.querySelector('b')?.textContent === 'Carol').click(); fidelidade.tracks('carol', false)`);
  await until("[...document.querySelectorAll('.watch-panel')].filter(node => node.dataset.state === 'playing').length === 2", "As duas lives não abriram");
  await evaluate(`document.querySelector('.watch-mix-toggle').click()`);
  await until("document.querySelector('.watch-mix:not([hidden])')", "Mistura não abriu");
  const splitLayout = await evaluate(`(() => {
    const stages = [...document.querySelectorAll('.watch-view .watch-grid.split .watch-slot:not([hidden]) .stage')].map(node => { const r = node.getBoundingClientRect(); return r.width / r.height; });
    const mix = document.querySelector('.watch-mix').getBoundingClientRect();
    return { stages, mixCenter: (mix.left + mix.right) / 2 };
  })()`);
  if (splitLayout.stages.length !== 2 || splitLayout.stages.some(ratio => Math.abs(ratio - 16 / 9) > 0.02) || Math.abs(splitLayout.mixCenter - 720) > 1) {
    throw Error(`Duas lives ou mistura fora da área esperada: ${JSON.stringify(splitLayout)}`);
  }
  await evaluate(`document.querySelector('.watch-mix-slider').value = '30'; document.querySelector('.watch-mix-slider').dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.watch-mix-slider').blur(); new Promise(r => setTimeout(r, 220))`);
  // A fixture usa a hora da carga nos dois since. Mantenha essa hora só enquanto captura a 08.
  await evaluate(`(() => {
    const now = Date.now;
    const bruno = fidelidade.snapshot.servers[0].channels[0].live.find(person => person.username === 'bruno');
    const capturedAt = (bruno.live.since + 84 * 60 + 8) * 1000;
    window.restoreSplitClock = () => { Date.now = now; delete window.restoreSplitClock; };
    Date.now = () => capturedAt;
  })()`);
  try {
    let clocks = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      clocks = await evaluate(`(async () => {
        fidelidade.duasLives();
        await new Promise(resolve => setTimeout(resolve, 50));
        return [...document.querySelectorAll('.watch-split-immersive .watch-compact-time:not([hidden])')].map(clock => clock.textContent);
      })()`);
      if (clocks.join(' / ') === '1:24:08 / 47:12') break;
    }
    if (clocks.join(' / ') !== '1:24:08 / 47:12') throw Error(`Relógios da 08 fora do desenho: ${JSON.stringify(clocks)}`);
    await capture("08-duas-lives-mistura.png");
  } finally {
    await evaluate("window.restoreSplitClock()");
  }
  await evaluate("fidelidade.publish(fidelidade.snapshot)");
  await evaluate(`document.querySelector('.watch-split-back').click()`);
  await until("document.querySelector('.watch-compact:not([hidden]) .watch-panel')", "Player compacto não abriu");
  await evaluate(`document.querySelector('[data-focuskey="watch-davi"]').click()`);
  await until("document.querySelector('dialog.watch-limit[open]')", "Limite de duas lives não apareceu");
  await captureState("dialog.watch-limit", "limite");
  await evaluate(`[...document.querySelectorAll('dialog.watch-limit button')].find(node => node.textContent === 'Cancelar').click()`);
  await until("!document.querySelector('dialog.watch-limit[open]')", "Diálogo de limite não fechou");
  await evaluate(`document.querySelector('.watch-split-back').click()`);
  await until("document.querySelector('.watch-compact:not([hidden]) .watch-panel')", "Player compacto não reabriu");
  await evaluate(`[...document.querySelectorAll('.watch-compact .watch-panel')][1].querySelector('[aria-label="Fechar player"]').click()`);
  await until("document.querySelectorAll('.watch-compact .watch-slot:not([hidden])').length === 1", "Segunda live não fechou");
  await evaluate(`document.querySelector('[data-focuskey="channel-jogos"]').click(); if (!document.querySelector('.server-members')?.hidden) document.querySelector('[data-focuskey="toggle-members"]').click()`);
  await captureState(".channel-main", "vazio");
  await capture("14-player-compacto-mini.png");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?live=1` });
  await until("document.querySelector('.share-dock.on [data-focuskey=open-share]')", "Doca da live não abriu");
  if (await evaluate(`document.querySelector('.share-dock').textContent.includes('Você não está ao vivo')`)) throw Error("Doca diz que a transmissão está inativa");
  await evaluate(`document.querySelector('.share-dock.on [data-focuskey="open-share"]').click()`);
  await until("document.querySelector('.server-view')?.dataset.page === 'share' && document.querySelector('.share-live')?.getClientRects().length > 0", "Sua live não abriu");
  if (await evaluate("!document.querySelector('.server-members')?.hidden")) throw Error("Lista de membros aberta ao entrar na live");
  await capture("11-voce-esta-ao-vivo.png");
  const live11Layout = await evaluate(`(() => {
    const box = sel => { const r = document.querySelector(sel).getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }; };
    return { viewport: [innerWidth, innerHeight], stage: box(".share-live-stage"), health: box(".share-live-side"), events: box(".share-events") };
  })()`);
  console.log("Tela 11 grade medidas:", JSON.stringify(live11Layout));
  if (live11Layout.stage.left !== 368 || live11Layout.stage.right !== 1072 || live11Layout.stage.width !== 704 || live11Layout.health.left !== 1088 || live11Layout.health.right !== 1424 || live11Layout.events.left !== 1088 || live11Layout.events.right !== 1424) {
    throw Error("Grade horizontal da tela 11 fora da referencia: " + JSON.stringify(live11Layout));
  }
  await evaluate(`document.querySelector('[data-focuskey="toggle-members"]').click()`);
  await until("!document.querySelector('.server-members')?.hidden", "Lista de membros não abriu na live");
  await evaluate(`document.querySelector('[data-focuskey="toggle-members"]').click()`);
  await until("document.querySelector('.server-members')?.hidden", "Lista de membros não fechou na live");
  await evaluate(`[...document.querySelectorAll('.share-live-controls button')].find(b => b.textContent?.includes('Encerrar live')).click()`);
  await until(`(() => {
    const toast = document.querySelector('.share-toast');
    const undo = [...(toast?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Desfazer');
    const countdown = toast?.querySelector('.mono')?.textContent?.trim() ?? '';
    return Boolean(toast && !toast.hidden && toast.getClientRects().length > 0 && undo && !undo.disabled && Number.parseInt(countdown, 10) >= 1 && countdown.endsWith('s'));
  })()`, "Aviso de desfazer com contagem não apareceu");
  await captureState(".share-toast", "desfazer");
  await evaluate(`[...document.querySelectorAll('.share-toast button')].find(b => b.textContent === 'Desfazer').click()`);
  await until(`(() => {
    const toast = document.querySelector('.share-toast');
    const endBtn = [...document.querySelectorAll('.share-live-controls button')].find(b => b.textContent?.includes('Encerrar live'));
    return Boolean(toast?.hidden && document.querySelector('.share-live')?.getClientRects().length > 0 && document.querySelector('.share-dock.on') && endBtn && !endBtn.disabled);
  })()`, "Desfazer não manteve a live simulada ativa");
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  // Capturas B05 usam o controlador e os eventos reais, com falha e repouso simulados pelo IPC.
  await evaluate(`window.fidelityFailStop = true; [...document.querySelectorAll('.share-live-controls button')].find(b => b.textContent?.includes('Encerrar live')).click()`);
  await until(`document.querySelector('.share-toast:not([hidden]) .share-ending-action')?.textContent === 'Desfazer'`, "B05 contagem ausente");
  await capture("b05-live-encerrando.png");
  await until(`document.querySelector('.share-toast:not([hidden]) .share-ending-action')?.textContent === 'Tentar novamente'`, "B05 falha ausente");
  await capture("b05-live-falha.png");
  await evaluate(`window.fidelityFailStop = false; document.querySelector('.share-ending-action.retry').click(); window.fidelityEmit('share-state', {phase:'idle', publishing:false, width:0, height:0, fps:0, ending:{state:'ended',deadlineMs:null}});`);
  await until(`document.querySelector('.share-toast:not([hidden])')?.textContent.includes('Live encerrada')`, "B05 fim ausente");
  await capture("b05-live-encerrada.png");
  await send("Emulation.setFocusEmulationEnabled", { enabled: false });
  for (const [query, name] of [["paused", "pausa"], ["weak", "servico"]]) {
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?live=1&${query}=1` });
    await until("document.querySelector('.share-dock.on [data-focuskey=open-share]')", "Doca da live não abriu");
    await evaluate(`document.querySelector('.share-dock.on [data-focuskey="open-share"]').click()`);
    await until("document.querySelector('.server-view')?.dataset.page === 'share' && document.querySelector('.share-live-stage')?.getClientRects().length > 0", "Estado da live não abriu");
    if (query === "weak") {
      await until(`(() => {
        const warn = document.querySelector('.share-connection-warn');
        const btn = [...(warn?.querySelectorAll('button') ?? [])].find(b => b.textContent === 'Baixar para 720p');
        return Boolean(warn && !warn.hidden && warn.getClientRects().length > 0 && warn.textContent?.includes('Sua conexão piorou') && btn && !btn.disabled);
      })()`, "Aviso de conexão piorou não apareceu");
      const measureWeak = () => evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
        const stage = document.querySelector('.share-live-stage').getBoundingClientRect();
        const topBar = document.querySelector('.share-live-top').getBoundingClientRect();
        const warn = document.querySelector('.share-connection-warn').getBoundingClientRect();
        const btn = document.querySelector('.share-connection-warn button').getBoundingClientRect();
        const controls = document.querySelector('.share-live-controls').getBoundingClientRect();
        const inside = (child, parent) => child.left >= parent.left && child.right <= parent.right && child.top >= parent.top && child.bottom <= parent.bottom;
        const buttons = [...document.querySelectorAll('.share-live-controls > .btn')].filter(node => !node.hidden && node.getClientRects().length > 0);
        const items = buttons.map(node => {
          const r = node.getBoundingClientRect();
          return {
            label: node.textContent.trim(),
            left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom),
            inside: inside(r, stage),
            clipped: node.scrollWidth > node.clientWidth + 1,
          };
        });
        let overlap = false;
        for (let i = 0; i < items.length; i++) {
          for (let j = i + 1; j < items.length; j++) {
            const a = items[i], b = items[j];
            if (!(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)) overlap = true;
          }
        }
        const end = items.find(item => item.label.includes('Encerrar live'));
        const rows = new Set(items.map(item => item.top)).size;
        resolve({
          viewport: [innerWidth, innerHeight],
          insideStage: inside(warn, stage) && inside(btn, stage) && items.length === 4 && items.every(item => item.inside && !item.clipped) && Boolean(end),
          aboveControls: warn.bottom <= controls.top && items.every(item => warn.bottom <= item.top) && warn.top >= topBar.bottom,
          noOverlap: !overlap,
          endRightAligned: Boolean(end && Math.abs(end.right - Math.round(controls.right)) <= 1),
          rows,
          stage: { left: Math.round(stage.left), top: Math.round(stage.top), right: Math.round(stage.right), bottom: Math.round(stage.bottom) },
          warn: { left: Math.round(warn.left), top: Math.round(warn.top), right: Math.round(warn.right), bottom: Math.round(warn.bottom) },
          button: { left: Math.round(btn.left), top: Math.round(btn.top), right: Math.round(btn.right), bottom: Math.round(btn.bottom) },
          controls: { top: Math.round(controls.top), bottom: Math.round(controls.bottom) },
          items,
        });
      })))`);
      const assertWeak = (m, label) => {
        if (!m.insideStage || !m.aboveControls || !m.noOverlap || !m.endRightAligned) {
          throw Error(`Controles ou aviso inválidos em ${label}: ${JSON.stringify(m)}`);
        }
      };
      const wideWeak = await measureWeak();
      assertWeak(wideWeak, "1440x900");
      if (wideWeak.rows !== 1) throw Error("Controles quebraram linha em 1440x900: " + JSON.stringify(wideWeak));
      await captureState(".share-live-stage", name);
      let narrowWeak, minWeak, pausedNarrowWeak, pausedMinWeak;
      try {
        await send("Emulation.setDeviceMetricsOverride", { width: 1020, height: 660, deviceScaleFactor: 1, mobile: false });
        narrowWeak = await measureWeak();
        assertWeak(narrowWeak, "1020x660");
        await send("Emulation.setDeviceMetricsOverride", { width: 860, height: 560, deviceScaleFactor: 1, mobile: false });
        minWeak = await measureWeak();
        assertWeak(minWeak, "860x560");
        await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?live=1&paused=1&weak=1` });
        await until("document.querySelector('.share-dock.on [data-focuskey=open-share]')", "Doca da live pausada não abriu");
        await evaluate(`document.querySelector('.share-dock.on [data-focuskey="open-share"]').click()`);
        await until("document.querySelector('.server-view')?.dataset.page === 'share' && document.querySelector('.share-connection-warn') && !document.querySelector('.share-connection-warn').hidden && [...document.querySelectorAll('.share-live-controls > .btn')].some(b => b.textContent?.includes('Voltar a imagem'))", "Estado pausado com aviso não abriu");
        await send("Emulation.setDeviceMetricsOverride", { width: 1020, height: 660, deviceScaleFactor: 1, mobile: false });
        pausedNarrowWeak = await measureWeak();
        assertWeak(pausedNarrowWeak, "1020x660 (Voltar a imagem)");
        await captureState(".share-live-stage", "live-estreito");
        await send("Emulation.setDeviceMetricsOverride", { width: 860, height: 560, deviceScaleFactor: 1, mobile: false });
        pausedMinWeak = await measureWeak();
        assertWeak(pausedMinWeak, "860x560 (Voltar a imagem)");
      } finally {
        await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      }
      console.log("Estado conexão fraca medidas:", JSON.stringify({ wide: wideWeak, narrow: narrowWeak, min: minWeak, pausedNarrow: pausedNarrowWeak, pausedMin: pausedMinWeak }));
      continue;
    }
    await captureState(".share-live-stage", name);
  }
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?live=1&updates=1` });
  await until("document.querySelector('[data-focuskey=account-settings]')", "App para 19 não abriu");
  await evaluate(`document.querySelector('[data-focuskey="account-settings"]').click()`);
  await until("document.querySelector('.server-view')?.dataset.page === 'settings'", "Conta para 19 não abriu");
  await evaluate(`[...document.querySelectorAll('.settings-nav button')].find(node => node.textContent === 'Atualizações').click()`);
  await until(`document.querySelector('.settings-panel[aria-label="Atualizações"]:not([hidden])')`, "Seção Atualizações não abriu");
  await evaluate(`[...document.querySelectorAll('.settings-updates button')].find(node => node.textContent?.includes('Verificar atualizações')).click()`);
  await until("document.querySelector('.update-progress')?.textContent?.includes('64 %')", "Progresso da atualização não apareceu");
  await evaluate("(document.querySelectorAll('.settings-note').forEach(n => n.hidden = false), true)");
  await capture("19-conta-atualizacoes.png");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?empty=1` });
  await until("document.querySelector('[data-focuskey=empty-invite]')", "Primeiro uso não abriu");
  await capture("16-primeiro-uso-sem-servidor.png");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?noservers=1` });
  await until("document.querySelector('.friends-content .empty-start [data-focuskey=empty-create]')", "Cartão sem servidor não abriu");
  const measureNoServers = () => evaluate(`new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
    const visible = node => !!node && !node.closest('[hidden]') && node.getClientRects().length > 0;
    const friendsTitle = document.querySelector('.server-navigation h1');
    const friendsPanel = document.querySelector('.friends-content .friends-panel');
    const card = document.querySelector('.friends-content .empty-start');
    const cardTitle = card?.querySelector('h2');
    const inviteInput = card?.querySelector('[data-focuskey="empty-join"]');
    const createBtn = card?.querySelector('[data-focuskey="empty-create"]');
    const friends = friendsPanel.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    const titleBox = cardTitle.getBoundingClientRect();
    const padLeft = parseFloat(getComputedStyle(card).paddingLeft);
    resolve({
      ok: friendsTitle?.textContent === 'Amigos'
        && visible(friendsPanel)
        && visible(inviteInput)
        && createBtn?.textContent === 'Criar um servidor'
        && visible(createBtn),
      wide: [innerWidth, innerHeight],
      scrollWidth: document.documentElement.scrollWidth,
      friends: { left: Math.round(friends.left), right: Math.round(friends.right), top: Math.round(friends.top), bottom: Math.round(friends.bottom) },
      card: { left: Math.round(cardBox.left), right: Math.round(cardBox.right), top: Math.round(cardBox.top), bottom: Math.round(cardBox.bottom) },
      titleLeftOffset: Math.round(titleBox.left - (cardBox.left + padLeft)),
      titleAlign: getComputedStyle(cardTitle).textAlign,
    });
  })))`);
  const wideBox = await measureNoServers();
  if (!wideBox.ok || wideBox.card.left < wideBox.friends.right || wideBox.card.right > wideBox.wide[0]
    || Math.abs(wideBox.titleLeftOffset) > 2 || wideBox.titleAlign !== 'left' || wideBox.scrollWidth > wideBox.wide[0]) {
    throw Error("Variante sem servidor 1440×900 fora do esperado: " + JSON.stringify(wideBox));
  }
  await capture("16-cartao-sem-servidor.png");
  await send("Emulation.setDeviceMetricsOverride", { width: 1020, height: 660, deviceScaleFactor: 1, mobile: false });
  const narrowBox = await measureNoServers();
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  if (!narrowBox.ok || narrowBox.card.top < narrowBox.friends.bottom || narrowBox.scrollWidth > narrowBox.wide[0]) {
    throw Error("Variante sem servidor 1020×660 fora do esperado: " + JSON.stringify(narrowBox));
  }
  console.log("Sem servidor medidas:", JSON.stringify({ wide: wideBox, narrow: narrowBox }));
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?login=1` });
  await until("document.querySelector('.login-screen .auth-fallback summary')", "Entrada não abriu");
  await until("document.querySelector('.auth-invite .auth-invite-line')?.textContent?.includes('Bruno convidou')", "Destino do convite não apareceu");
  await capture("01-entrada.png");
  await evaluate(`document.querySelector('.auth-fallback summary').click()`);
  await until("document.querySelector('.auth-fallback[open] form:not([hidden])')", "Entrada sem Discord não abriu");
  await evaluate(`(() => { const input = document.querySelector('.auth-fallback form:not([hidden]) input[autocomplete=username]'); input.value = 'ana_luz'; input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const measureAuthAlt = () => evaluate(`(() => {
    const screen = document.querySelector(".login-screen");
    const card = document.querySelector(".auth-card").getBoundingClientRect();
    const seg = document.querySelector(".auth-flow.alternative .segmented").getBoundingClientRect();
    const form = document.querySelector(".auth-fallback form:not([hidden])");
    const inputs = [...form.querySelectorAll(".input")].map(el => Math.round(el.getBoundingClientRect().height));
    const primary = form.querySelector(".btn.primary").getBoundingClientRect();
    const discord = document.querySelector(".auth-flow.alternative .auth-oauth .btn");
    const discordRect = discord.getBoundingClientRect();
    const promoVisible = (document.querySelector(".login-body > .fade-in")?.getClientRects().length ?? 0) > 0;
    const brandVisible = (document.querySelector(".login-brand")?.getClientRects().length ?? 0) > 0;
    const overflowX = document.documentElement.scrollWidth > innerWidth || screen.scrollWidth > screen.clientWidth + 1;
    const scrollable = getComputedStyle(screen).overflowY !== 'visible' && screen.scrollHeight > screen.clientHeight;
    const centered = Math.abs((card.left + card.right) / 2 - screen.clientWidth / 2) <= 2;
    return {
      viewport: [innerWidth, innerHeight],
      card: { left: Math.round(card.left), top: Math.round(card.top), right: Math.round(card.right), width: Math.round(card.width), height: Math.round(card.height) },
      centered,
      promoVisible,
      brandVisible,
      overflowX,
      scrollable,
      segmented: Math.round(seg.height),
      inputs,
      primary: Math.round(primary.height),
      discord: Math.round(discordRect.height),
      discordBorder: getComputedStyle(discord).borderTopColor,
      segBorder: getComputedStyle(document.querySelector(".auth-flow.alternative .segmented")).borderTopColor,
    };
  })()`);
  const checkAltLayout = async (tabLabel) => {
    const wide = await measureAuthAlt();
    let low;
    try {
      await send("Emulation.setDeviceMetricsOverride", { width: 860, height: 560, deviceScaleFactor: 1, mobile: false });
      low = await measureAuthAlt();
    } finally {
      await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    for (const [kind, m] of [['1440x900', wide], ['860x560', low]]) {
      if (m.promoVisible || m.brandVisible || m.overflowX || !m.centered || m.card.width > 458 || m.segmented !== 40 || m.inputs.some(h => h !== 40) || m.primary !== 48 || m.discord !== 48) {
        throw Error(`Layout da tela 02 (${tabLabel} em ${kind}) fora do esperado: ${JSON.stringify(m)}`);
      }
    }
    if (!low.scrollable) throw Error(`Tela 02 (${tabLabel}) sem rolagem em 860x560: ${JSON.stringify(low)}`);
    return { wide, low };
  };
  await capture("02-entrar-sem-discord.png");
  for (const theme of ["dark", "light", "contrast"]) {
    await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await capture(`senha-cadastro-${theme}.png`);
  }
  await evaluate("document.documentElement.dataset.theme = 'dark'");
  const createAltMeasures = await checkAltLayout("criar");
  const createCard = await evaluate(`(() => { const r = document.querySelector('.auth-card').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), scale: 1 }; })()`);
  if (createCard.width < 1 || createCard.height < 1) throw Error(`Cartão da conta invisível: ${JSON.stringify(createCard)}`);
  const createImage = await send("Page.captureScreenshot", { format: "png", clip: createCard });
  await writeFile(path.join(output, "02-criar-cartao.png"), Buffer.from(createImage.data, "base64"));
  await evaluate(`[...document.querySelectorAll('.auth-fallback .segmented button')].find(button => button.textContent === 'Entrar com senha').click()`);
  await until("document.querySelector('.auth-fallback form:not([hidden]) input#ms-password')", "Formulário com chave não abriu");
  await evaluate(`(() => {
    const key = document.querySelector('input#ms-password');
    const form = key.closest('form');
    const user = form.querySelector('input[autocomplete=username]');
    const invite = document.querySelector('.auth-invite input');
    if (invite) invite.value = '';
    user.value = 'ana_luz'; user.dispatchEvent(new Event('input', { bubbles: true }));
    key.value = 'EXEMPLO-CHAVE-NAO-UTILIZAVEL'; key.dispatchEvent(new Event('input', { bubbles: true }));
    form.requestSubmit();
  })()`);
  await until("document.querySelector('.auth-field-error:not([hidden])')", "Erro de chave não apareceu");
  await new Promise(resolve => setTimeout(resolve, 400));
  await capture("02-entrar-com-chave.png");
  for (const theme of ["dark", "light", "contrast"]) {
    await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await capture(`senha-entrar-${theme}.png`);
  }
  await evaluate("document.documentElement.dataset.theme = 'dark'");
  const keyAltMeasures = await checkAltLayout("chave");
  const keyCard = await evaluate(`(() => { const r = document.querySelector('.auth-card').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), scale: 1 }; })()`);
  if (keyCard.width < 1 || keyCard.height < 1) throw Error(`Cartão da chave invisível: ${JSON.stringify(keyCard)}`);
  const keyImage = await send("Page.captureScreenshot", { format: "png", clip: keyCard });
  await writeFile(path.join(output, "02-chave-cartao.png"), Buffer.from(keyImage.data, "base64"));
  await evaluate(`document.querySelector('.auth-fallback summary').click()`);
  await until("!document.querySelector('.auth-flow.alternative') && document.querySelector('.login-screen .login-body > .fade-in')?.getClientRects().length > 0 && document.querySelector('.login-screen .login-brand')?.getClientRects().length > 0", "Voltar da 02 não restaurou a tela 01");
  console.log("Tela 02 medidas:", JSON.stringify({ criar: createAltMeasures, chave: keyAltMeasures, backRestores01: true }));
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/i/TEST-2026` });
  await until("document.querySelector('.invite-page .invite-entry a')", "Convite web não abriu");
  const inviteCommonOk = await evaluate(`(() => {
    const title = document.querySelector('.invite-page h1')?.textContent;
    const links = [...document.querySelectorAll('.invite-page .invite-entry a')].map(a => a.textContent + '|' + a.getAttribute('href'));
    const headerHref = [...document.querySelectorAll('.topbar a')].find(a => a.textContent === 'Já tenho o app')?.getAttribute('href');
    return title === 'Bruno convidou você para Os de Sempre'
      && links[0] === 'Assistir pelo navegador|/watch?invite=TEST-2026'
      && links[1] === 'Abrir no app|madscreen://invite/TEST-2026'
      && headerHref === 'madscreen://invite/TEST-2026';
  })()`);
  if (!inviteCommonOk) throw Error("Convite web comum não conferiu título, destinos ou link do cabeçalho");
  await capture("04-convite-navegador.png");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/i/TEST-2026?u=bruno` });
  await until("document.querySelector('.invite-page .invite-entry a')", "Convite direto web não abriu");
  const inviteDirectOk = await evaluate(`(() => {
    const title = document.querySelector('.invite-page h1')?.textContent;
    const links = [...document.querySelectorAll('.invite-page .invite-entry a')].map(a => a.textContent + '|' + a.getAttribute('href'));
    const headerHref = [...document.querySelectorAll('.topbar a')].find(a => a.textContent === 'Já tenho o app')?.getAttribute('href');
    return title === 'Assistir à live de Bruno'
      && links[0] === 'Assistir pelo navegador|/watch?invite=TEST-2026&u=bruno'
      && links[1] === 'Abrir no app|madscreen://invite/TEST-2026'
      && headerHref === 'madscreen://invite/TEST-2026';
  })()`);
  if (!inviteDirectOk) throw Error("Convite web direto não conferiu título, destinos ou link do cabeçalho");
  await capture("04-convite-direto.png");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  await until("document.querySelector('[data-focuskey=watch-bruno]')", "Canal para estado de fim não abriu");
  await evaluate(`document.querySelector('[data-focuskey="watch-bruno"]').click(); fidelidade.tracks('bruno')`);
  await until("document.querySelector('.watch-panel')?.dataset.state === 'playing'", "Live para estado de fim não abriu");
  await evaluate("fidelidade.end()");
  await until("document.querySelector('.watch-panel')?.dataset.state === 'ended'", "Fim da live não apareceu");
  await captureState(".watch-immersive-stage", "fim");
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?loading=1` });
  await until("document.querySelector('.channel-skeleton')", "Esqueleto de carregamento não apareceu");
  await capture("06-muitos-canais-carregando.png");
  for (const [query, name] of [["", "12-bandeja-atalhos-windows.png"], ["?linux=1", "13-bandeja-atalhos-linux.png"]]) {
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/tray-host${query}` });
    await until("document.querySelector('iframe')?.contentDocument?.querySelector('.live-controls-source:not([hidden])')", "Controle da live não abriu");
    await until("(() => { const time = document.querySelector('iframe')?.contentDocument?.querySelector('.live-controls-time'); return Boolean(time && !time.hidden && /^\\d+:\\d{2}$/.test(time.textContent ?? '')); })()", "Tempo da live não veio do payload");
    const tray = await evaluate(`(() => {
      const doc = document.querySelector('iframe').contentDocument;
      const avatars = [...doc.querySelectorAll('.live-controls-avatar')];
      return { photos: avatars.filter(node => node.querySelector('img')).length, initials: avatars.filter(node => !node.querySelector('img')).length };
    })()`);
    if (tray.photos !== 2 || tray.initials !== 1) throw Error(`Fotos do painel não vieram do payload: ${JSON.stringify(tray)}`);
    const clipped = await evaluate(`(() => { const frame = document.querySelector('iframe'); return [...frame.contentDocument.querySelectorAll('.live-controls button:not([hidden])')].filter(button => { const r = button.getBoundingClientRect(); return r.bottom > frame.clientHeight || r.right > frame.clientWidth; }).map(button => button.textContent); })()`);
    if (clipped.length) throw Error(`Controles fora da janela: ${clipped.join(', ')}`);
    await capture(name);
    if (!query) {
      await send("Emulation.setFocusEmulationEnabled", { enabled: true });
      for (const [state, label] of [["ending", "encerrando"], ["ended", "encerrada"], ["failed", "falha"]]) {
        await evaluate(`(async () => { const frame = document.querySelector('iframe'); const emit = frame.contentWindow.fidelityTrayEmit; const live = await frame.contentWindow.__TAURI_INTERNALS__.invoke('get_state'); const payload = ${state === "ended" ? "{phase:'idle',publishing:false,width:0,height:0,fps:0}" : "live"}; payload.ending = {state:${JSON.stringify(state)}, deadlineMs:${state === "ending" ? "Date.now()+5000" : "null"}}; emit('share-state', payload); })()`);
        await until(`document.querySelector('iframe')?.contentDocument?.querySelector('.tray-ending:not([hidden])')`, "B05 bandeja ausente");
        if (state !== "ended") await evaluate(`(() => { const frame = document.querySelector('iframe'); frame.contentWindow.focus(); frame.contentDocument.querySelector('.tray-ending button').focus(); })()`);
        const bounds = await evaluate(`(() => { const frame = document.querySelector('iframe'); const doc = frame.contentDocument; const bar = doc.querySelector('.tray-ending').getBoundingClientRect(); const button = doc.querySelector('.tray-ending button:not([hidden])')?.getBoundingClientRect(); return {top:bar.top, bottom:bar.bottom, width:bar.width, height:bar.height, frame:frame.clientHeight, buttonBottom:button?.bottom ?? 0}; })()`);
        if (bounds.top < 0 || bounds.bottom > bounds.frame || bounds.width !== 328 || bounds.height !== 52 || (bounds.buttonBottom && bounds.buttonBottom + 4 > bounds.frame)) throw Error(`B05 bandeja cortada: ${JSON.stringify(bounds)}`);
        await capture(`b05-bandeja-${label}.png`);
      }
      await send("Emulation.setFocusEmulationEnabled", { enabled: false });
    }
  }
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/estados` });
  await until("document.images.length === 6 && [...document.images].every(image => image.complete && image.naturalWidth > 0)", "Montagem de estados não carregou");
  await capture("20-estados.png");
  console.log("Capturas disponíveis no manifesto; as demais ainda não estão mapeadas.");
} finally {
  socket?.close(); chrome?.close(); server.closeAllConnections(); server.close();
}
