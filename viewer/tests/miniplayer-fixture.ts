import { openMiniPlayerWithHost, type MiniPlayerHost } from "../../apps/madscreen-app/src/mini-player";
import { checkRendererRecovery } from "../../apps/madscreen-app/src/renderer-recovery";

export async function checkMiniPlayer(check: (ok: unknown, label: string) => void, flush: () => Promise<void>) {
  const open = window.open;
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const stage = document.createElement("div");
  stage.className = "stage";
  stage.setAttribute("style", "height:240px");
  const video = document.createElement("video");
  const stream = document.createElement("canvas").captureStream(1);
  video.srcObject = stream; video.muted = true; video.volume = 0.37;
  const audio = document.createElement("div"); audio.className = "audio-ctl";
  const mute = document.createElement("button"); mute.textContent = "Som";
  let mutedClicks = 0; mute.addEventListener("click", () => { mutedClicks++; });
  audio.append(mute);
  stage.append(video, audio); document.body.append(stage);
  let popupClosed = false;
  let listeners: Array<{ event: string; handler: (event: {payload:string}) => void }> = [];
  let calls: Array<{ command: string; args: Record<string,unknown> }> = [];
  let token = "";
  let failShow = false;
  let failTop = false;
  const host: MiniPlayerHost = {
    invoke: async <T>(command: string, args: Record<string, unknown>) => {
      calls.push({command,args});
      if (command === "prepare_miniplayer") { token = String(args.token); popupClosed = false; }
      if (args.action === "show" && failShow) throw Error("falha de janela simulada");
      if (args.action === "top" && failTop) throw Error("fixação recusada pelo compositor");
      if (args.action === "close" || args.action === "return") popupClosed = true;
      return undefined as T;
    },
    listen: async (event, handler) => {
      const entry = {event,handler}; listeners.push(entry);
      return () => { listeners = listeners.filter(value => value !== entry); };
    },
  };
  window.open = (() => ({get document(){return iframe.contentDocument!;},get closed(){return popupClosed;}})) as typeof window.open;
  try {
    check(await checkRendererRecovery(async()=>false)===null, "Inicialização normal não inventa falha de renderer");
    const recovery=await checkRendererRecovery(async()=>true);
    check(recovery?.getAttribute("role")==="alert" && recovery.textContent?.includes("Abra novamente")
      && !recovery.textContent?.includes("continuou"), "Recuperação de renderer anuncia interrupção e pede reabrir lives");
    recovery?.querySelector<HTMLButtonElement>("button")?.click();
    check(!document.querySelector("[data-renderer-recovery]"), "Aviso de recuperação pode ser dispensado sem controlar mídia");
    check(await checkRendererRecovery(async()=>{throw Error("engine antigo");})===null, "Ausência do comando de recuperação não quebra cliente antigo");
    let handle = await openMiniPlayerWithHost(stage,"Fonte própria",host);
    check(video.ownerDocument === iframe.contentDocument && video.srcObject === stream
      && video.muted && video.volume === 0.37, "Mini-player adota o mesmo vídeo/MediaStream e preserva áudio");
    check(document.body.textContent?.includes("Esta transmissão está no mini-player.")
      && listeners.length === 2, "Principal mantém retorno acessível e registra ciclo de vida");
    let duplicateRejected = false;
    try { await openMiniPlayerWithHost(stage,"Outra",host); } catch { duplicateRejected = true; }
    check(duplicateRejected, "Segundo mini-player é recusado sem criar assinatura adicional");
    const toolbar=iframe.contentDocument!.querySelector(".mini-toolbar")!;
    const top=toolbar.querySelector<HTMLButtonElement>("[aria-pressed]")!;
    check(top.textContent==="Fixar" && top.getAttribute("aria-pressed")==="true", "Fixar só indica ativo após confirmação do host");
    top.click(); await flush();
    check(top.getAttribute("aria-pressed")==="false" && calls.at(-1)?.args.action==="top", "Sempre no topo só muda estado após confirmação nativa");
    check(mute.parentElement===toolbar, "O mini-player reaproveita o botão de som");
    mute.click();
    check(mutedClicks===1, "O som usa o mesmo controle da transmissão");
    listeners[0].handler({payload:"token-antigo"});
    check(video.ownerDocument===iframe.contentDocument, "Evento de janela antiga não fecha mini-player atual");
    listeners[0].handler({payload:token}); await flush();
    check(video.ownerDocument===document && video.srcObject===stream && mute.parentElement===audio
      && stage.getAttribute("style")==="height:240px" && listeners.length===0, "Fechar nativo retorna palco e limpa estado/assinaturas de eventos");
    const count=calls.length;handle.close();
    check(calls.length===count, "Limpeza repetida é idempotente");
    handle=await openMiniPlayerWithHost(stage,"Palco removido",host);
    iframe.contentDocument!.body.replaceChildren();
    check(!popupClosed && !stage.isConnected, "Perda do palco ocorre com janela ainda aberta e sem evento nativo de fechamento");
    await new Promise(resolve=>setTimeout(resolve,650));
    check(stage.isConnected && stage.ownerDocument===document && video.srcObject===stream
      && video.muted && video.volume===0.37 && stage.getAttribute("style")==="height:240px"
      && listeners.length===0, "Watchdog recupera o mesmo palco quando o documento vivo perde o conteúdo");
    handle.close();
    handle=await openMiniPlayerWithHost(stage,"Documento substituído",host);
    const previousDocument=iframe.contentDocument;
    const loaded=new Promise(resolve=>iframe.addEventListener("load",resolve,{once:true}));
    iframe.src="about:blank?miniplayer-replacement";
    await loaded;
    check(iframe.contentDocument!==previousDocument, "Regressão substitui o documento real da janela relacionada");
    await new Promise(resolve=>setTimeout(resolve,650));
    check(stage.isConnected && stage.ownerDocument===document && video.srcObject===stream
      && stage.querySelector("video")===video && video.muted && video.volume===0.37
      && listeners.length===0, "Troca de documento recupera vídeo e sessão sem deixar mini-player reservado");
    handle.close();
    failTop=true;
    handle=await openMiniPlayerWithHost(stage,"Compositor sem fixação",host); await flush();
    const unsupported=iframe.contentDocument!.querySelector(".mini-toolbar")!;
    check(unsupported.querySelector<HTMLButtonElement>("[aria-pressed]")!.hidden
      && !unsupported.querySelector<HTMLElement>(".mini-top-hint")!.hidden, "Compositor sem fixação esconde Fixar e explica o motivo");
    handle.close();failTop=false;
    failShow=true;
    let failed=false;try { await openMiniPlayerWithHost(stage,"Falha",host); } catch { failed=true; }
    check(failed && stage.ownerDocument===document && listeners.length===0, "Falha de exibição restaura palco e permite nova tentativa");
    failShow=false;handle=await openMiniPlayerWithHost(stage,"Novamente",host);
    handle.close();
    check(stage.ownerDocument===document && calls.at(-1)?.args.action==="close", "Fim/logout fecha janela e conserva o elemento para limpeza da sessão");
    // Duas transmissões do layout podem ir para mini-players ao mesmo tempo; uma terceira não.
    const iframe2=document.createElement("iframe");document.body.append(iframe2);
    const stage2=document.createElement("div");stage2.className="stage";
    const video2=document.createElement("video");stage2.append(video2);document.body.append(stage2);
    const stage3=document.createElement("div");document.body.append(stage3);
    try {
      const first=await openMiniPlayerWithHost(stage,"Primeira",host);
      const firstToken=token;
      window.open=(() => ({document:iframe2.contentDocument!,get closed(){return popupClosed;}})) as typeof window.open;
      const second=await openMiniPlayerWithHost(stage2,"Segunda",host);
      check(video.ownerDocument===iframe.contentDocument && video2.ownerDocument===iframe2.contentDocument && firstToken!==token,
        "Duas transmissões abrem mini-players simultâneos com tokens próprios");
      let thirdRejected=false;
      try { await openMiniPlayerWithHost(stage3,"Terceira",host); } catch { thirdRejected=true; }
      check(thirdRejected && stage3.ownerDocument===document && stage3.isConnected, "Terceiro mini-player é recusado");
      second.close();first.close();
      check(video.ownerDocument===document && video2.ownerDocument===document, "Fechar os dois devolve ambos os palcos");
    } finally {
      window.open=(() => ({document:iframe.contentDocument!,get closed(){return popupClosed;}})) as typeof window.open;
      stage2.remove();stage3.remove();iframe2.remove();
    }
  } finally {
    for (const entry of [...listeners]) entry.handler({payload:token});
    window.open=open;stage.remove();iframe.remove();
    for (const track of stream.getTracks()) track.stop();
  }
}
