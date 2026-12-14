import { MadClient, type InvitePreview } from "../shared/client";
import { createServers } from "../shared/servers-ui";
import { confirmInvite } from "../shared/invite-ui";

export async function checkFriends(check: (value: unknown, label: string) => void, flush: () => Promise<void>) {
  const user = {id:"ana",username:"ana",displayName:"Ana",avatar:null};
  const friend = {id:"bruno",username:"bruno",displayName:"Bruno",avatar:null,online:true,live:null};
  const client = new MadClient(location.origin, {token:"fixture",exp:9999999999,user});
  let shared = "", watched = "", createdServers = 0, redeems = 0, redeemedCode = "";
  const validPreview: InvitePreview = {
    kind: "server",
    inviter: { id: "bruno", username: "bruno", displayName: "Bruno", avatar: null },
    expiresAt: 9999999999,
    maxUses: 5,
    uses: 0,
    server: { id: "srv-amigo", name: "Clube do Bruno" },
    channel: { id: "geral", name: "Geral" },
  };
  client.createServer = async () => { createdServers++; return snapshot as any; };
  client.previewInvite = async value => {
    if (value.trim().toUpperCase() === "ABCD-EFGH") return validPreview;
    throw new Error("Convite inválido.");
  };
  client.redeemInvite = async code => {
    redeems++;
    redeemedCode = code;
    return snapshot as any;
  };
  const directory = createServers(client,{onWatch:person=>{watched=person.id;},onDirectShare:person=>{shared=person.id;}});
  document.body.append(directory.root);
  const snapshot = {me:user,friends:[friend],incoming:[],outgoing:[],servers:[],directSessions:[]};
  directory.update(snapshot);
  try {
    const emptyCard = directory.root.querySelector<HTMLElement>(".friends-content .empty-start");
    const emptyJoin = emptyCard?.querySelector<HTMLInputElement>('[data-focuskey="empty-join"]');
    const menuJoin = directory.root.querySelector<HTMLInputElement>('[data-focuskey="join-code"]');
    const emptyCreate = emptyCard?.querySelector<HTMLButtonElement>('[data-focuskey="empty-create"]');
    check(directory.root.querySelector('.server-navigation h1')?.textContent === "Amigos"
      && !!directory.root.querySelector('.friends-panel')
      && !!emptyCard && !emptyCard.hidden
      && emptyCard.textContent?.includes("Sem servidor")
      && emptyCard.textContent?.includes("Você ainda não está em nenhum servidor")
      && emptyCard.querySelector('.join-submit')?.textContent === "Entrar com convite"
      && !!emptyJoin && !!menuJoin && emptyJoin.id !== menuJoin.id
      && !!emptyCreate && !document.querySelector("dialog[open]"),
      "Amigos é o início com zero servidores, sem assistente obrigatório");
    emptyCreate!.click();
    await flush();
    const createDialog = document.querySelector<HTMLDialogElement>("dialog.server-dialog[open]");
    check(!!createDialog && createDialog.textContent?.includes("Criar servidor") && createdServers === 0,
      "Criar um servidor abre o diálogo existente sem criar antes de confirmar");
    createDialog!.querySelector<HTMLButtonElement>('button[type="button"]')!.click();
    await flush();
    check(createdServers === 0 && !document.querySelector("dialog[open]"),
      "Cancelar criação no cartão sem servidor não cria servidor");
    const emptyForm = emptyCard!.querySelector<HTMLFormElement>(".join-form")!;
    emptyJoin!.value = "BAD-CODE";
    emptyJoin!.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 450));
    await flush();
    check(emptyCard!.querySelector(".join-status")?.textContent?.includes("Convite inválido.") && redeems === 0,
      "Código inválido no cartão exibe erro local sem resgatar");
    emptyJoin!.value = "abcd-efgh";
    emptyJoin!.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 450));
    await flush();
    const menuForm = menuJoin!.closest("form")!;
    check(emptyCard!.querySelector(".join-status")?.textContent?.includes("Convite de Bruno para Clube do Bruno, # Geral.")
      && emptyCard!.querySelector(".join-submit")?.textContent === "Entrar em Clube do Bruno"
      && menuJoin!.value === "abcd-efgh"
      && menuForm.querySelector(".join-status")?.textContent === emptyCard!.querySelector(".join-status")?.textContent
      && menuForm.querySelector(".join-submit")?.textContent === "Entrar em Clube do Bruno",
      "Convite digitado no cartão compartilha prévia e destino com o menu +");
    emptyForm.requestSubmit();
    await flush();
    const joinDialog = document.querySelector<HTMLDialogElement>("dialog.server-dialog[open]");
    check(!!joinDialog && joinDialog.textContent?.includes("Entrar em Clube do Bruno?") && redeems === 0,
      "Enviar convite no cartão abre confirmação sem resgatar antes do aceite");
    joinDialog!.querySelector<HTMLButtonElement>('button[type="button"]')!.click();
    await flush();
    check(redeems === 0 && !document.querySelector("dialog[open]"),
      "Cancelar confirmação do convite no cartão não resgata");
    directory.root.querySelector<HTMLFormElement>(".friends-content .empty-start .join-form")!.requestSubmit();
    await flush();
    document.querySelector<HTMLButtonElement>('dialog.server-dialog[open] .primary')!.click();
    await flush();
    check(redeems === 1 && redeemedCode === "ABCD-EFGH",
      "Confirmar convite no cartão resgata o código uma vez");
    const buttons = () => [...directory.root.querySelectorAll<HTMLButtonElement>("button")];
    buttons().find(button=>button.textContent=== "Compartilhar com Bruno")!.click();
    check(shared === "bruno", "Compartilhar usa o amigo selecionado, sem servidor oculto");
    directory.update({...snapshot,friends:[{...friend,online:false}]});
    check(buttons().find(button=>button.textContent=== "Compartilhar com Bruno")?.disabled, "Destinatário offline desabilita início privado");
    let accepted = false;
    const answer = confirmInvite({kind:"personal",inviter:user,expiresAt:9999999999,maxUses:1,uses:0}).then(value=>{accepted=value;});
    await flush(); check(!accepted && !!document.querySelector('dialog[open]'), "Convite pessoal aguarda confirmação explícita");
    document.querySelector<HTMLButtonElement>('dialog[open] .primary')!.click(); await answer;
    check(accepted, "Aceitar amizade confirma somente o convite apresentado");
    check(!watched, "Abrir Amigos e aceitar convite não inicia reprodução");
    check(!directory.root.querySelector(".friend-invite"), "Sem servidor, a lista de amigos não oferece um convite sem destino");
    const server = {id:"jogos",name:"Clube dos jogos",role:"member" as const,ownerId:"caio",members:[{...user,role:"member" as const,online:true}],channels:[{id:"geral",name:"Geral",live:[]}]};
    const joined = {...server,id:"estudo",name:"Estudos",members:[...server.members,{...friend,role:"member" as const}]};
    const base = {...snapshot, friends:[{...friend,online:false}], servers:[joined,server], serverInvites:[]};
    const invitation = {id:"server-invite",friendId:friend.id,serverId:server.id,serverName:server.name,incoming:false,expiresAt:9999999999};
    const pending = {...base,serverInvites:[invitation]};
    const incoming = {...base,servers:[],serverInvites:[{...invitation,incoming:true}]};
    let attempts = 0;
    client.inviteFriend = async (friendId,serverId) => {
      check(friendId === "bruno" && serverId === "jogos", "Convite direto aponta para o amigo e servidor escolhidos");
      if (++attempts === 1) throw new Error("Tente novamente");
      return pending;
    };
    const actions:string[] = [];
    client.answerServerInvite = async (id,action) => {
      check(id === invitation.id,"Resposta limitada ao convite exibido");
      actions.push(action);
      return action === "accept" ? {...base, destination:{serverId:server.id,serverName:server.name,channelId:"geral",channelName:"Geral"}} : base;
    };
    directory.update(base);
    const openPicker = () => directory.root.querySelector<HTMLButtonElement>(".friend-invite")!.click();
    const choices = () => [...document.querySelectorAll<HTMLButtonElement>("dialog[open] .friend-server-choices button")];
    openPicker();
    check(choices()[0]?.disabled && !choices()[1]?.disabled && attempts === 0, "Amigo offline pode receber convite, exceto para servidor do qual já é membro");
    (window as any).friendInvitePreview = { directory: directory.root.outerHTML, dialog: document.querySelector(".friend-invite-dialog")!.outerHTML };
    choices()[1]!.click();
    await flush();
    check(!!document.querySelector(".friend-invite-dialog")?.textContent?.includes("Tente novamente") && !choices()[1]?.disabled, "Falha mantém o seletor aberto para repetir");
    choices()[1]!.click();
    await flush();
    check(!document.querySelector("dialog[open]") && attempts === 2 && directory.root.textContent?.includes("Convite para Clube dos jogos enviado a Bruno."), "Envio confirmado fecha o seletor");
    buttons().find(button=>button.textContent === "Convidar para servidor")!.click();
    check(choices()[1]?.disabled && choices()[1]?.textContent === "Enviado", "Perfil sinaliza convite já enviado");
    document.querySelector<HTMLButtonElement>(".friend-invite-dialog .row button")!.click();
    await flush();
    const answerInvite = async (label:string) => {
      buttons().find(button=>button.closest(".friend-invitation") && button.textContent === label)!.click();
      await flush();
    };
    await answerInvite("Cancelar");
    directory.update(incoming);
    buttons().find(button=>button.textContent === "Pendentes")!.click();
    check(directory.root.querySelector(".friend-invitation")?.textContent?.includes("Convite de Bruno") && !!directory.root.querySelector(".friend-invite-badge"), "Convite aparece em Pendentes e sinaliza o atalho Amigos");
    await answerInvite("Recusar");
    directory.update(incoming);
    await answerInvite("Entrar");
    check(actions.join() === "cancel,decline,accept" && directory.root.querySelector(".server-navigation")?.textContent?.includes(server.name) && !watched, "Cancelar, recusar e aceitar funcionam e só o aceite abre o servidor");
  } finally {directory.dispose();directory.root.remove();}
}
