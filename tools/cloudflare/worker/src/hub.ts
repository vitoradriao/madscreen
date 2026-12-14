import { DurableObject } from "cloudflare:workers";
import { randomCode, base64urlEncode, base64urlDecode, constantTimeEqual } from "./auth";
import { ApiError, integerField, invalidBody, textField, type Env } from "./common";
import { safeAvatar } from "./oauth";
import { ServerDirectory, type InviteDestination, type DirectoryChange } from "./servers";
import { SfuControl, failoverEnabled } from "./sfu-control";
import { activeProvider, type ProviderId } from "./sfu";
import { DirectDirectory, type StreamDestination } from "./direct";

/**
 * Diretório global (instância única "hub"): usuários, identidades OAuth, amizades, convites,
 * presença (WebSockets hibernáveis) e a lista "ao vivo agora".
 *
 * Persistência em SQLite do próprio Durable Object, e não em D1: o Hub precisa de leitura
 * consistente logo após escrita (aceitar amigo, convite de uso limitado), de transação
 * implícita por requisição e do mesmo ponto de serialização que já guarda os WebSockets de
 * presença. D1 exigiria um binding e migrações extras, sem ganho para um grupo de amigos
 * (centenas de usuários, não milhões). A mídia nunca passa por aqui.
 */

export interface UserView {
  id: string;
  username: string;
  displayName: string;
  avatar: string | null;
}
export interface LiveInfo {
  since: number;
  viewers: number;
  title: string | null;
  destination?: StreamDestination;
}
export interface FriendView extends UserView {
  online: boolean;
  live: LiveInfo | null;
}
export interface Snapshot {
  me: UserView;
  friends: FriendView[];
  incoming: UserView[];
  outgoing: UserView[];
  servers: ReturnType<ServerDirectory["list"]>;
  serverInvites: { id: string; serverId: string; serverName: string; friendId: string; incoming: boolean; expiresAt: number }[];
  destination?: InviteDestination;
  inviter?: string;
  inviteStatus?: "accepted" | "already_redeemed";
  directSessions: { id: string; peerId: string; reconnecting: boolean; declined: boolean }[];
}
export interface OAuthProfile {
  sub: string;
  username: string;
  displayName: string;
  avatar: string | null;
}

interface UserRow {
  [column: string]: SqlStorageValue;
  id: string;
  username: string;
  display: string;
  avatar: string | null;
  recovery_hash: string | null;
}

const USERNAME = /^[a-z0-9_.]{3,20}$/;
const RESERVED = new Set(["admin", "madscreen", "root", "system", "suporte", "support"]);
const INVITE_TTL = 7 * 86400;
const INVITE_USES = 5;
const INVITE_MAX_USES = 10;
const MAX_ACTIVE_INVITES = 10;
/** Segundos sem renovação até uma transmissão deixar de aparecer como ao vivo. */
const LIVE_TTL = 90;

function now(): number {
  return Math.floor(Date.now() / 1000);
}

export function normalizeUsername(value: unknown): string {
  if (typeof value !== "string") invalidBody();
  const name = value.trim().replace(/^@/, "").toLowerCase();
  if (!USERNAME.test(name) || RESERVED.has(name)) {
    throw new ApiError(400, "usuario_invalido", "Use de 3 a 20 letras minúsculas, números, ponto ou sublinhado.");
  }
  return name;
}

function sanitizeUsername(value: string): string {
  const base = value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9_.]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 16);
  return base.length >= 3 ? base : `${base}${randomCode(5).toLowerCase()}`.slice(0, 20);
}

async function hashSecret(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "")));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const PASSWORD_ITERATIONS = 100_000;
async function hashPassword(password: string, salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS }, key, 256));
  return `pbkdf2$${PASSWORD_ITERATIONS}$${base64urlEncode(salt)}$${base64urlEncode(bits)}`;
}
/** Verifica a senha ou a chave antiga; calcula um hash também para conta inexistente. */
async function checkSecret(stored: string | null, input: string): Promise<boolean> {
  const text = new TextEncoder();
  if (stored?.startsWith("pbkdf2$")) {
    const [, iterations, salt, hash] = stored.split("$");
    if (Number(iterations) !== PASSWORD_ITERATIONS || !salt || !hash) return false;
    return constantTimeEqual(text.encode(await hashPassword(input, base64urlDecode(salt))), text.encode(stored));
  }
  if (!stored) { await hashPassword(input); return false; }
  return constantTimeEqual(text.encode(await hashSecret(input)), text.encode(stored));
}
function passwordField(value: unknown): string {
  if (typeof value !== "string" || value.length < 8 || value.length > 128) throw new ApiError(400, "senha_invalida", "A senha precisa ter de 8 a 128 caracteres.");
  return value;
}

function cleanCode(value: unknown): string {
  if (typeof value !== "string") invalidBody();
  const code = value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 8) throw new ApiError(400, "convite_invalido", "Código de convite inválido.");
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export class HubDO extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  private readonly directory: ServerDirectory;
  private readonly direct: DirectDirectory;
  private readonly lastSnapshots = new WeakMap<WebSocket, string>();
  private sfuControl: SfuControl | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, display TEXT NOT NULL,
        avatar TEXT, recovery_hash TEXT, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS identities (
        provider TEXT NOT NULL, sub TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (provider, sub));
      CREATE TABLE IF NOT EXISTS friends (
        a TEXT NOT NULL, b TEXT NOT NULL, status TEXT NOT NULL, requester TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY (a, b));
      CREATE TABLE IF NOT EXISTS invites (
        code TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL, max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS oauth_state (
        state TEXT PRIMARY KEY, provider TEXT NOT NULL, challenge TEXT NOT NULL, invite TEXT, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS handoff (
        challenge TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS revoked_sessions (
        digest TEXT PRIMARY KEY, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS session_cutoffs (
        user_id TEXT PRIMARY KEY, issued_after INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS rate (
        key TEXT PRIMARY KEY, window_start INTEGER NOT NULL, count INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS live (
        user_id TEXT PRIMARY KEY, title TEXT, since INTEGER NOT NULL, viewers INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS live_watchers (
        owner_id TEXT NOT NULL, viewer_id TEXT NOT NULL, PRIMARY KEY(owner_id, viewer_id));
    `);
    try {
      this.sql.exec("ALTER TABLE live ADD COLUMN updated INTEGER NOT NULL DEFAULT 0");
    } catch {
      // Coluna já existe.
    }
    this.directory = new ServerDirectory(ctx.storage);
    for (const [table, column, type] of [["invites", "kind", "TEXT NOT NULL DEFAULT 'server'"], ["invites", "revoked", "INTEGER NOT NULL DEFAULT 0"], ["invites", "revoke_token", "TEXT"], ["invites", "revoked_by", "TEXT"], ["live", "direct_id", "TEXT"]]) {
      if (!this.sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray().some(row => row.name === column)) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
    this.sql.exec("CREATE TABLE IF NOT EXISTS invite_redemptions (code TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(code,user_id))");
    this.direct = new DirectDirectory(this.sql, uid => this.online(uid));
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    if (failoverEnabled(env)) void ctx.blockConcurrencyWhile(async () => {
      if (await ctx.storage.getAlarm() === null) await ctx.storage.setAlarm(Date.now() + 30_000);
    });
  }

  private mediaControl(): SfuControl {
    if (!failoverEnabled(this.env)) throw new ApiError(503, "sfu_desabilitado", "A política automática de mídia não está habilitada.");
    return this.sfuControl ??= new SfuControl(this.sql, this.env);
  }

  async selectSfu(): Promise<ProviderId> {
    return failoverEnabled(this.env) ? this.mediaControl().select() : activeProvider(this.env);
  }

  recordMediaUsage(owner: string, generation: number, provider: ProviderId | null, viewers: number): void {
    if (failoverEnabled(this.env)) this.mediaControl().noteUsage(owner, generation, provider, viewers);
  }

  recordSfuOutcome(provider: ProviderId, ok: boolean, latencyMs: number, status: number): void {
    if (failoverEnabled(this.env)) this.mediaControl().outcome(provider, ok, latencyMs, status, !ok);
  }

  async sfuAdmin(uid: string, change?: { mode?: unknown; refresh?: unknown }): Promise<Record<string, unknown>> {
    this.require(uid);
    if (!(this.env.SFU_ADMIN_USER_IDS ?? "").split(",").map(value => value.trim()).includes(uid)) {
      throw new ApiError(403, "sem_permissao", "Só o administrador pode consultar a política de mídia.");
    }
    const control = this.mediaControl();
    if (change) {
      if (change.mode === undefined && change.refresh !== true) invalidBody();
      if (change.mode !== undefined) control.setMode(change.mode);
      if (change.refresh === true) await control.check();
    }
    return control.status();
  }

  override async alarm(): Promise<void> {
    try {
      this.direct.expire();
      await this.cleanDirect();
      if (failoverEnabled(this.env)) await this.mediaControl().check();
    } finally {
      if (failoverEnabled(this.env) || this.direct.needsAlarm()) await this.ctx.storage.setAlarm(Date.now() + 1000);
    }
  }

  private async scheduleDirect(): Promise<void> {
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm === null || alarm > Date.now() + 1000) await this.ctx.storage.setAlarm(Date.now() + 1000);
  }

  async cleanDirect(): Promise<void> {
    for (const row of this.direct.pending()) {
      await Promise.all([row.a, row.b].map(uid => this.env.STREAM.get(this.env.STREAM.idFromName(uid)).forceStopDirect(uid, row.id)));
      this.direct.cleaned(row.id);
      this.push(row.a); this.push(row.b);
    }
  }

  async startDirect(uid: string, peerInput: unknown) {
    this.require(uid);
    await this.rateLimit(`direct:${uid}`, 10, 60);
    const session = this.direct.start(uid, textField(peerInput, 64));
    await this.scheduleDirect();
    this.push(session.a); this.push(session.b);
    return { sessionId: session.id };
  }

  async endDirect(uid: string, sessionId: string): Promise<void> {
    const session = this.direct.require(uid, sessionId);
    this.direct.end(session.id);
    await this.scheduleDirect();
    this.push(session.a); this.push(session.b);
  }

  async declineDirect(uid: string, sessionId: string): Promise<void> {
    const session = this.direct.require(uid, sessionId);
    this.direct.decline(uid, sessionId);
    this.push(session.a); this.push(session.b);
  }

  // ---- utilidades ---------------------------------------------------------------------------

  assertSession(uid: string, digest: string, iat: number): void {
    this.require(uid);
    if (this.sql.exec("SELECT digest FROM revoked_sessions WHERE digest = ? AND expires > ?", digest, Math.floor(Date.now() / 1000)).toArray().length) {
      throw new ApiError(401, "sessao_revogada", "Esta sessão foi encerrada. Entre novamente.");
    }
    // shortcut: sessão emitida no mesmo segundo da troca da chave ainda vale; upgrade se a conta exigir corte exato.
    const cutoff = this.sql.exec<{ issued_after: number }>("SELECT issued_after FROM session_cutoffs WHERE user_id = ?", uid).toArray()[0];
    if (cutoff && iat < cutoff.issued_after) throw new ApiError(401, "sessao_revogada", "Esta sessão foi encerrada. Entre novamente.");
  }

  activeMediaOwners(uid: string): string[] {
    this.require(uid);
    return [...new Set([uid, ...this.direct.list(uid).flatMap(row => [row.a, row.b]), ...this.sql.exec<{ user_id: string }>(
      "SELECT DISTINCT live.user_id FROM live JOIN channels ON channels.id = live.channel_id JOIN members ON members.server_id = channels.server_id WHERE members.user_id = ?", uid
    ).toArray().map(row => row.user_id)])];
  }

  revokeSession(uid: string, digest: string, exp: number): string[] {
    const owners = this.activeMediaOwners(uid);
    this.direct.endFor(uid);
    void this.scheduleDirect();
    this.sql.exec("DELETE FROM revoked_sessions WHERE expires <= ?", Math.floor(Date.now() / 1000));
    this.sql.exec("INSERT OR REPLACE INTO revoked_sessions (digest, expires) VALUES (?, ?)", digest, Math.max(exp, Math.floor(Date.now() / 1000) + 90 * 86400));
    for (const socket of this.ctx.getWebSockets(`u:${uid}`)) {
      try { socket.close(4001, "sessao encerrada"); } catch { /* Already closed. */ }
    }
    return owners;
  }

  private find(id: string): UserRow | undefined {
    return this.sql.exec<UserRow>("SELECT id, username, display, avatar, recovery_hash FROM users WHERE id = ?", id).toArray()[0];
  }

  private require(id: string): UserRow {
    const user = this.find(id);
    if (!user) throw new ApiError(401, "sessao_invalida", "Conta não encontrada. Entre novamente.");
    return user;
  }

  private findByName(username: string): UserRow | undefined {
    return this.sql.exec<UserRow>("SELECT id, username, display, avatar, recovery_hash FROM users WHERE username = ?", username).toArray()[0];
  }

  private view(user: UserRow): UserView {
    return { id: user.id, username: user.username, displayName: user.display, avatar: safeAvatar(user.avatar) };
  }

  private pair(left: string, right: string): [string, string] {
    return left < right ? [left, right] : [right, left];
  }

  private friendshipStatus(left: string, right: string): { status: string; requester: string } | undefined {
    const [a, b] = this.pair(left, right);
    return this.sql.exec<{ status: string; requester: string }>("SELECT status, requester FROM friends WHERE a = ? AND b = ?", a, b).toArray()[0];
  }

  private online(uid: string): boolean {
    return this.ctx.getWebSockets(`u:${uid}`).some((socket) => socket.readyState === WebSocket.READY_STATE_OPEN);
  }

  private friendIds(uid: string): string[] {
    return this.sql.exec<{ other: string }>(
      "SELECT CASE WHEN a = ?1 THEN b ELSE a END AS other FROM friends WHERE status = 'accepted' AND (a = ?1 OR b = ?1)", uid,
    ).toArray().map((row) => row.other);
  }

  private snapshot(uid: string): Snapshot {
    const me = this.require(uid);
    const rows = this.sql.exec<{ other: string; status: string; requester: string }>(
      "SELECT CASE WHEN a = ?1 THEN b ELSE a END AS other, status, requester FROM friends WHERE a = ?1 OR b = ?1", uid,
    ).toArray();
    const friends: FriendView[] = [];
    const incoming: UserView[] = [];
    const outgoing: UserView[] = [];
    for (const row of rows) {
      const user = this.find(row.other);
      if (!user) continue;
      if (row.status === "accepted") {
        let live: LiveInfo | undefined = this.sql.exec<{ title: string | null; since: number; viewers: number }>(
          "SELECT l.title,l.since,l.viewers FROM live l JOIN channels c ON c.id = l.channel_id JOIN members m ON m.server_id = c.server_id WHERE l.user_id = ? AND l.updated >= ? AND m.user_id = ?", user.id, now() - LIVE_TTL, uid,
        ).toArray()[0];
        const directLive = this.sql.exec<{ title: string | null; since: number; viewers: number; direct_id: string }>("SELECT title,since,viewers,direct_id FROM live WHERE user_id = ? AND direct_id IS NOT NULL AND updated >= ?", user.id, now() - LIVE_TTL).toArray()[0];
        if (directLive) {
          try { this.direct.require(uid, directLive.direct_id); live = { title: directLive.title, since: directLive.since, viewers: directLive.viewers, destination: { kind: "direct", sessionId: directLive.direct_id } }; }
          catch { /* A private audience never falls back to common servers. */ }
        }
        friends.push({ ...this.view(user), online: this.online(user.id), live: live ? { since: live.since, viewers: live.viewers, title: live.title, ...(live.destination ? { destination: live.destination } : {}) } : null });
      } else if (row.requester === uid) {
        outgoing.push(this.view(user));
      } else {
        incoming.push(this.view(user));
      }
    }
    friends.sort((x, y) => Number(y.live !== null) - Number(x.live !== null) || Number(y.online) - Number(x.online) || x.displayName.localeCompare(y.displayName));
    return { me: this.view(me), friends, incoming, outgoing, serverInvites: this.serverInvites(uid), servers: this.directory.list(uid, id => this.online(id)),
      directSessions: this.direct.list(uid).filter(row => !this.direct.expired(row)).map(row => ({ id: row.id, peerId: row.a === uid ? row.b : row.a, reconnecting: row.absent_a !== null || row.absent_b !== null, declined: (row.a === uid ? row.declined_a : row.declined_b) === 1 })) };
  }

  private push(uid: string): void {
    const sockets = this.ctx.getWebSockets(`u:${uid}`).filter((socket) => socket.readyState === WebSocket.READY_STATE_OPEN);
    if (!sockets.length) return;
    const message = JSON.stringify({ type: "snapshot", ...this.snapshot(uid) });
    for (const socket of sockets) {
      if (this.lastSnapshots.get(socket) === message) continue;
      try {
        socket.send(message);
        this.lastSnapshots.set(socket, message);
      } catch {
        // Conexão já encerrada: o evento de close limpa.
      }
    }
  }

  private pushWithFriends(uid: string): void {
    this.push(uid);
    for (const peer of new Set([...this.friendIds(uid), ...this.directory.peerIds(uid)])) this.push(peer);
  }

  private async rateLimit(key: string, limit: number, windowSeconds: number): Promise<void> {
    const at = now();
    this.sql.exec("DELETE FROM rate WHERE window_start <= ?", at - 3600);
    const row = this.sql.exec<{ window_start: number; count: number }>("SELECT window_start, count FROM rate WHERE key = ?", key).toArray()[0];
    if (row && at - row.window_start < windowSeconds) {
      if (row.count >= limit) throw new ApiError(429, "limite_requisicoes", "Muitas tentativas. Aguarde um pouco.");
      this.sql.exec("UPDATE rate SET count = count + 1 WHERE key = ?", key);
    } else {
      this.sql.exec("INSERT INTO rate (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1", key, at);
    }
  }

  private createUser(username: string, display: string, avatar: string | null, recoveryHash: string | null): UserRow {
    const id = `u_${[...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    this.sql.exec("INSERT INTO users (id, username, display, avatar, recovery_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id, username, display.slice(0, 40) || username, avatar, recoveryHash, now(), now());
    return { id, username, display, avatar, recovery_hash: recoveryHash };
  }

  private befriend(left: string, right: string): void {
    const [a, b] = this.pair(left, right);
    this.sql.exec(
      "INSERT INTO friends (a, b, status, requester, created_at) VALUES (?, ?, 'accepted', ?, ?) ON CONFLICT(a, b) DO UPDATE SET status = 'accepted'",
      a, b, left, now(),
    );
  }

  private readInvite(code: string) {
    const row = this.sql.exec<{ user_id: string; expires: number; max_uses: number; uses: number; channel_id: string | null; kind: "personal" | "server"; revoked: number }>(
      "SELECT user_id,expires,max_uses,uses,channel_id,kind,revoked FROM invites WHERE code = ?", code,
    ).toArray()[0];
    if (!row || !this.find(row.user_id)) throw new ApiError(404, "convite_invalido", "Este convite não é válido.");
    if (row.revoked) throw new ApiError(410, "convite_revogado", "Este convite foi revogado. Peça um novo convite.");
    if (row.expires <= now()) throw new ApiError(410, "convite_expirado", "Este convite expirou. Peça um novo convite.");
    const destination = row.kind === "server" ? this.directory.destination(row.channel_id ?? "") : undefined;
    return { ...row, destination };
  }

  private takeInvite(code: string) {
    const row = this.readInvite(code);
    if (row.uses >= row.max_uses) throw new ApiError(410, "convite_esgotado", "Este convite atingiu o limite de usos. Peça um novo convite.");
    this.sql.exec("UPDATE invites SET uses = uses + 1 WHERE code = ?", code);
    return row;
  }

  /** Resgate idempotente: reabrir um convite válido não gasta uso de quem já é membro. */
  private acceptInvite(uid: string, code: string): { inviter: string; destination?: InviteDestination; inviteStatus: "accepted" | "already_redeemed" } {
    return this.ctx.storage.transactionSync(() => {
      const row = this.readInvite(code);
      if (uid === row.user_id) throw new ApiError(400, "convite_proprio", "Você não pode aceitar seu próprio convite.");
      if (this.sql.exec("SELECT code FROM invite_redemptions WHERE code = ? AND user_id = ?", code, uid).toArray().length) return { inviter: row.user_id, inviteStatus: "already_redeemed", ...(row.destination && this.directory.isMember(uid, row.destination.serverId) ? { destination: row.destination } : {}) };
      this.takeInvite(code);
      if (row.kind === "personal") this.befriend(uid, row.user_id);
      else if (row.destination) this.directory.join(uid, row.destination);
      this.sql.exec("INSERT INTO invite_redemptions (code,user_id) VALUES (?,?)", code, uid);
      return { inviter: row.user_id, inviteStatus: "accepted", ...(row.destination ? { destination: row.destination } : {}) };
    });
  }

  // ---- entrada ------------------------------------------------------------------------------

  async isEmpty(): Promise<boolean> {
    return (this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM users").toArray()[0]?.n ?? 0) === 0;
  }

  /** Cadastro por nome, senha e convite de amigo. O primeiro usuário do sistema entra sem convite. */
  async register(ip: string, usernameInput: unknown, codeInput: unknown, displayInput?: unknown, passwordInput?: unknown): Promise<{ uid: string }> {
    await this.rateLimit(`reg:${ip}`, 10, 600);
    const password = passwordField(passwordInput);
    const username = normalizeUsername(usernameInput);
    if (this.findByName(username)) throw new ApiError(409, "usuario_em_uso", "Este nome de usuário já existe.");
    const display = typeof displayInput === "string" && displayInput.trim() ? displayInput.trim().slice(0, 40) : username;
    const recoveryHash = await hashPassword(password);
    const user = this.ctx.storage.transactionSync(() => {
      // O hash cede a execução: confira o nome novamente antes de consumir o convite.
      if (this.findByName(username)) throw new ApiError(409, "usuario_em_uso", "Este nome de usuário já existe.");
      const count = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM users").toArray()[0]?.n ?? 0;
      const code = count > 0 || (typeof codeInput === "string" && codeInput.trim()) ? cleanCode(codeInput) : null;
      if (code) this.readInvite(code);
      const created = this.createUser(username, display, null, recoveryHash);
      if (code) this.acceptInvite(created.id, code);
      return created;
    });
    this.pushWithFriends(user.id);
    return { uid: user.id };
  }

  /** Volta à conta com nome e senha ou chave antiga. */
  async login(ip: string, usernameInput: unknown, passwordInput: unknown): Promise<{ uid: string }> {
    await this.rateLimit(`login:${ip}`, 10, 600);
    if (typeof passwordInput !== "string") invalidBody();
    const username = normalizeUsername(usernameInput);
    await this.rateLimit(`login-user:${username.toLowerCase()}`, 10, 900);
    const user = this.findByName(username);
    const ok = await checkSecret(user?.recovery_hash ?? null, passwordInput);
    if (!user || !ok) throw new ApiError(401, "credenciais_invalidas", "Usuário ou senha incorretos.");
    return { uid: user.id };
  }

  async oauthBegin(provider: string, challenge: string, invite: string | null): Promise<string> {
    this.sql.exec("DELETE FROM oauth_state WHERE expires <= ?", now());
    this.sql.exec("DELETE FROM handoff WHERE expires <= ?", now());
    const state = randomCode(32);
    this.sql.exec("INSERT INTO oauth_state (state, provider, challenge, invite, expires) VALUES (?, ?, ?, ?, ?)",
      state, provider, challenge, invite ? cleanCode(invite) : null, now() + 600);
    return state;
  }

  /** Conclui o OAuth: cria ou encontra o usuário e deixa uma credencial de uso único para o app buscar. */
  async oauthFinish(state: string, provider: string, profile: OAuthProfile): Promise<void> {
    const row = this.sql.exec<{ provider: string; challenge: string; invite: string | null; expires: number }>(
      "SELECT provider, challenge, invite, expires FROM oauth_state WHERE state = ?", state,
    ).toArray()[0];
    this.sql.exec("DELETE FROM oauth_state WHERE state = ?", state);
    if (!row || row.provider !== provider || row.expires <= now()) throw new ApiError(400, "estado_invalido", "O login expirou. Tente entrar novamente.");
    let identity = this.sql.exec<{ user_id: string }>("SELECT user_id FROM identities WHERE provider = ? AND sub = ?", provider, profile.sub).toArray()[0];
    let uid = identity?.user_id;
    if (!uid || !this.find(uid)) {
      let username = sanitizeUsername(profile.username);
      while (this.findByName(username) || RESERVED.has(username)) username = `${sanitizeUsername(profile.username).slice(0, 15)}${randomCode(4).toLowerCase()}`.slice(0, 20);
      const user = this.createUser(username, profile.displayName || profile.username, profile.avatar, null);
      uid = user.id;
      this.sql.exec("INSERT OR REPLACE INTO identities (provider, sub, user_id) VALUES (?, ?, ?)", provider, profile.sub, uid);
      identity = { user_id: uid };
    } else {
      this.sql.exec("UPDATE users SET avatar = COALESCE(?, avatar), last_seen = ? WHERE id = ?", profile.avatar, now(), uid);
    }
    // The authenticated client presents the invitation again for explicit consent.
    // OAuth itself grants neither friendship nor server membership.
    this.sql.exec("INSERT OR REPLACE INTO handoff (challenge, user_id, expires) VALUES (?, ?, ?)", row.challenge, uid, now() + 300);
    this.pushWithFriends(uid);
  }

  /** O app/navegador troca o verificador PKCE pelo usuário (uso único). `null` = ainda não concluído. */
  async exchange(challenge: string): Promise<string | null> {
    const row = this.sql.exec<{ user_id: string; expires: number }>("SELECT user_id, expires FROM handoff WHERE challenge = ?", challenge).toArray()[0];
    if (!row) return null;
    this.sql.exec("DELETE FROM handoff WHERE challenge = ?", challenge);
    return row.expires > now() ? row.user_id : null;
  }

  // ---- conta --------------------------------------------------------------------------------

  /** Conta criada com nome de usuário usa senha; conta de Discord/Google não. */
  async me(uid: string): Promise<{ user: UserView; password: boolean; provider: string | null }> {
    const row = this.require(uid);
    const provider = this.sql.exec<{ provider: string }>("SELECT provider FROM identities WHERE user_id = ? ORDER BY provider LIMIT 1", uid).toArray()[0]?.provider ?? null;
    return { user: this.view(row), password: row.recovery_hash !== null, provider };
  }

  /** Troca a senha e derruba as sessões emitidas antes desta troca. */
  async changePassword(uid: string, currentInput: unknown, nextInput: unknown): Promise<void> {
    const user = this.require(uid);
    if (!user.recovery_hash) throw new ApiError(409, "sem_senha", "Esta conta entra pelo Discord ou Google e não usa senha.");
    await this.rateLimit(`password:${uid}`, 5, 3600);
    if (typeof currentInput !== "string") invalidBody();
    if (!(await checkSecret(user.recovery_hash, currentInput))) throw new ApiError(401, "senha_incorreta", "Senha atual incorreta.");
    const next = passwordField(nextInput);
    this.sql.exec("UPDATE users SET recovery_hash = ? WHERE id = ?", await hashPassword(next), uid);
    this.sql.exec("INSERT OR REPLACE INTO session_cutoffs (user_id, issued_after) VALUES (?, ?)", uid, Math.floor(Date.now() / 1000));
    for (const socket of this.ctx.getWebSockets(`u:${uid}`)) {
      try { socket.close(4001, "sessao encerrada"); } catch { /* Already closed. */ }
    }
  }

  async updateMe(uid: string, displayInput: unknown): Promise<UserView> {
    this.require(uid);
    if (typeof displayInput !== "string" || !displayInput.trim() || displayInput.length > 40) invalidBody();
    this.sql.exec("UPDATE users SET display = ? WHERE id = ?", displayInput.trim(), uid);
    this.pushWithFriends(uid);
    return this.view(this.require(uid));
  }

  async deleteMe(uid: string): Promise<void> {
    this.require(uid);
    if (this.sql.exec("SELECT id FROM servers WHERE owner_id = ? LIMIT 1", uid).toArray().length) throw new ApiError(409, "transfira_propriedade", "Transfira ou exclua seus servidores antes de excluir a conta.");
    this.direct.endFor(uid);
    await this.scheduleDirect();
    const friends = [...new Set([...this.friendIds(uid), ...this.directory.peerIds(uid)])];
    const memberships = this.sql.exec<{ server_id: string }>("SELECT server_id FROM members WHERE user_id = ?", uid).toArray();
    for (const membership of memberships) this.directory.leave(uid, membership.server_id);
    for (const table of ["identities", "invites", "live", "handoff", "session_cutoffs"]) this.sql.exec(`DELETE FROM ${table} WHERE user_id = ?`, uid);
    this.sql.exec("DELETE FROM friend_server_invites WHERE sender = ? OR recipient = ?", uid, uid);
    this.sql.exec("DELETE FROM friends WHERE a = ? OR b = ?", uid, uid);
    this.sql.exec("DELETE FROM users WHERE id = ?", uid);
    for (const socket of this.ctx.getWebSockets(`u:${uid}`)) {
      try {
        socket.close(4001, "conta removida");
      } catch {
        // Já fechado.
      }
    }
    for (const friend of friends) this.push(friend);
  }

  // ---- amigos -------------------------------------------------------------------------------

  async friends(uid: string): Promise<Snapshot> {
    return this.snapshot(uid);
  }

  async requestFriend(uid: string, usernameInput: unknown): Promise<Snapshot> {
    this.require(uid);
    const target = this.findByName(normalizeUsername(usernameInput));
    if (!target) throw new ApiError(404, "usuario_nao_encontrado", "Nenhum usuário com esse nome.");
    if (target.id === uid) throw new ApiError(400, "usuario_invalido", "Você não pode adicionar a si mesmo.");
    const existing = this.friendshipStatus(uid, target.id);
    if (existing?.status === "accepted") throw new ApiError(409, "ja_amigos", "Vocês já são amigos.");
    if (existing && existing.requester === uid) throw new ApiError(409, "pedido_pendente", "Pedido já enviado.");
    if (existing) {
      this.befriend(uid, target.id);
    } else {
      const [a, b] = this.pair(uid, target.id);
      this.sql.exec("INSERT INTO friends (a, b, status, requester, created_at) VALUES (?, ?, 'pending', ?, ?)", a, b, uid, now());
    }
    this.push(uid);
    this.push(target.id);
    return this.snapshot(uid);
  }

  async answerRequest(uid: string, otherId: unknown, accept: boolean): Promise<Snapshot> {
    this.require(uid);
    if (typeof otherId !== "string") invalidBody();
    const existing = this.friendshipStatus(uid, otherId);
    if (!existing || existing.status !== "pending" || existing.requester === uid) {
      throw new ApiError(404, "pedido_nao_encontrado", "Pedido de amizade não encontrado.");
    }
    if (accept) {
      this.befriend(uid, otherId);
    } else {
      const [a, b] = this.pair(uid, otherId);
      this.sql.exec("DELETE FROM friends WHERE a = ? AND b = ?", a, b);
    }
    this.push(uid);
    this.push(otherId);
    return this.snapshot(uid);
  }

  /** Desfaz amizade ou cancela pedido enviado. */
  async removeFriend(uid: string, otherId: string): Promise<Snapshot> {
    this.require(uid);
    const [a, b] = this.pair(uid, otherId);
    this.sql.exec("DELETE FROM friends WHERE a = ? AND b = ?", a, b);
    this.sql.exec("DELETE FROM friend_server_invites WHERE (sender = ?1 AND recipient = ?2) OR (sender = ?2 AND recipient = ?1)", uid, otherId);
    this.direct.endFor(uid, otherId);
    await this.scheduleDirect();
    this.push(uid);
    this.push(otherId);
    return this.snapshot(uid);
  }

  // ---- convites -----------------------------------------------------------------------------

  // These invitations are addressed to a specific account and never create a public link.
  private serverInvites(uid: string): Snapshot["serverInvites"] {
    return this.sql.exec<{ id: string; serverId: string; serverName: string; sender: string; recipient: string; expiresAt: number }>(
      `SELECT i.id, i.server_id AS serverId, s.name AS serverName, i.sender, i.recipient, i.expires AS expiresAt
       FROM friend_server_invites i JOIN servers s ON s.id = i.server_id
       WHERE (i.sender = ?1 OR i.recipient = ?1) AND i.expires > ?2 ORDER BY i.expires DESC, i.id`, uid, now(),
    ).toArray().map(({ sender, recipient, ...invite }) => ({
      ...invite, friendId: sender === uid ? recipient : sender, incoming: recipient === uid,
    }));
  }

  async inviteFriend(uid: string, friendInput: unknown, serverInput: unknown): Promise<Snapshot> {
    await this.rateLimit(`invite:${uid}`, 20, 600);
    this.require(uid);
    const friendId = textField(friendInput, 64);
    const serverId = textField(serverInput, 64);
    if (this.friendshipStatus(uid, friendId)?.status !== "accepted") {
      throw new ApiError(403, "amizade_obrigatoria", "Só é possível convidar amigos confirmados.");
    }
    this.directory.inviteTarget(uid, serverId);
    if (this.directory.isMember(friendId, serverId)) throw new ApiError(409, "ja_membro", "Seu amigo já está neste servidor.");
    this.sql.exec("DELETE FROM friend_server_invites WHERE expires <= ?", now());
    if (!this.sql.exec("SELECT id FROM friend_server_invites WHERE server_id = ? AND sender = ? AND recipient = ?", serverId, uid, friendId).toArray().length) {
      this.assertInviteQuota(uid);
      this.sql.exec("INSERT INTO friend_server_invites (id, server_id, sender, recipient, expires) VALUES (?, ?, ?, ?, ?)",
        crypto.randomUUID(), serverId, uid, friendId, now() + INVITE_TTL);
    }
    this.push(friendId);
    this.push(uid);
    return this.snapshot(uid);
  }

  async answerServerInvite(uid: string, idInput: unknown, action: unknown): Promise<Snapshot> {
    this.require(uid);
    const id = textField(idInput, 64);
    if (action !== "accept" && action !== "decline" && action !== "cancel") invalidBody();
    const result = this.ctx.storage.transactionSync(() => {
      const row = this.sql.exec<{ server_id: string; sender: string; recipient: string }>(
        "SELECT server_id, sender, recipient FROM friend_server_invites WHERE id = ? AND expires > ?", id, now(),
      ).toArray()[0];
      if (!row || (action === "cancel" ? row.sender : row.recipient) !== uid) {
        throw new ApiError(404, "convite_indisponivel", "Este convite expirou ou não está mais disponível.");
      }
      if (action === "accept") {
        if (this.friendshipStatus(uid, row.sender)?.status !== "accepted") throw new ApiError(403, "amizade_obrigatoria", "A amizade terminou.");
        const destination = this.directory.inviteTarget(row.sender, row.server_id);
        this.directory.join(uid, destination);
        return { destination, peer: row.sender };
      }
      this.sql.exec("DELETE FROM friend_server_invites WHERE id = ?", id);
      return { peer: action === "cancel" ? row.recipient : row.sender };
    });
    if (result.destination) this.pushWithFriends(uid);
    else { this.push(uid); this.push(result.peer); }
    return { ...this.snapshot(uid), ...(result.destination ? { destination: result.destination } : {}) };
  }

  async createInvite(uid: string, serverInput?: unknown, channelInput?: unknown, kind: unknown = "server",
    options: { expiresInDays?: unknown; maxUses?: unknown } = {}) {
    await this.rateLimit(`invite:${uid}`, 20, 600);
    this.require(uid);
    if (kind !== "personal" && kind !== "server") invalidBody();
    if (kind === "personal" && (options.expiresInDays !== undefined || options.maxUses !== undefined)) invalidBody();
    const ttl = options.expiresInDays === undefined ? INVITE_TTL : integerField(options.expiresInDays, 1, 7) * 86400;
    const maxUses = kind === "personal" ? 1 : options.maxUses === undefined ? INVITE_USES : integerField(options.maxUses, 1, INVITE_MAX_USES);
    const destination = kind === "personal" ? undefined : this.directory.inviteTarget(uid,
      serverInput === undefined ? undefined : textField(serverInput, 64),
      channelInput === undefined ? undefined : textField(channelInput, 64));
    this.assertInviteQuota(uid);
    let code: string;
    do { const raw = randomCode(8); code = `${raw.slice(0, 4)}-${raw.slice(4)}`; }
    while (this.sql.exec("SELECT code FROM invites WHERE code = ?", code).toArray().length);
    const expiresAt = now() + ttl;
    this.sql.exec("INSERT INTO invites (code,user_id,expires,max_uses,uses,server_id,channel_id,kind) VALUES (?,?,?,?,0,?,?,?)", code, uid, expiresAt, maxUses, destination?.serverId ?? null, destination?.channelId ?? null, kind);
    return { code, kind, expiresAt, maxUses, destination };
  }

  async listInvites(uid: string, serverId?: string) {
    this.require(uid);
    if (serverId) {
      this.directory.assertManage(uid, serverId);
      return this.sql.exec<{ code: string; kind: string; expires: number; max_uses: number; uses: number; revoked: number; creator_id: string | null; creator_display: string | null; creator_avatar: string | null }>(
        "SELECT i.code,i.kind,i.expires,i.max_uses,i.uses,i.revoked,u.id AS creator_id,u.display AS creator_display,u.avatar AS creator_avatar FROM invites i LEFT JOIN users u ON u.id = i.user_id WHERE i.server_id = ? ORDER BY i.expires DESC", serverId).toArray()
        .map(({ creator_id, creator_display, creator_avatar, ...invite }) => ({ ...invite, creator: creator_id ? { id: creator_id, displayName: creator_display ?? "", avatar: safeAvatar(creator_avatar) } : null }));
    }
    return this.sql.exec<{ code: string; kind: string; expires: number; max_uses: number; uses: number; revoked: number }>(
      "SELECT code,kind,expires,max_uses,uses,revoked FROM invites WHERE user_id = ? AND kind = 'personal' ORDER BY expires DESC", uid).toArray();
  }

  private assertInviteQuota(uid: string): void {
    const active = this.sql.exec<{ n: number }>("SELECT (SELECT COUNT(*) FROM invites WHERE user_id = ?1 AND uses < max_uses AND revoked = 0 AND expires > ?2) + (SELECT COUNT(*) FROM friend_server_invites WHERE sender = ?1 AND expires > ?2) AS n", uid, now()).toArray()[0]?.n ?? 0;
    if (active >= MAX_ACTIVE_INVITES) throw new ApiError(429, "limite_convites", "Você já tem convites demais ativos. Aguarde algum expirar.");
  }

  async revokeInvite(uid: string, input: string): Promise<{ undoToken?: string }> {
    this.require(uid);
    const code = cleanCode(input);
    const row = this.sql.exec<{ user_id: string; server_id: string | null; kind: string; revoked: number }>("SELECT user_id,server_id,kind,revoked FROM invites WHERE code = ?", code).toArray()[0];
    if (!row) throw new ApiError(404, "convite_invalido", "Convite não encontrado.");
    if (row.kind === "server" && row.server_id && row.user_id !== uid) this.directory.assertManage(uid, row.server_id);
    else if (row.kind !== "server" && row.user_id !== uid) throw new ApiError(403, "sem_permissao", "Este convite pertence a outra pessoa.");
    if (row.revoked) {
      // Revogação antiga não concede Desfazer: invalida qualquer token anterior.
      this.sql.exec("UPDATE invites SET revoke_token = NULL, revoked_by = NULL WHERE code = ?", code);
      return {};
    }
    const undoToken = crypto.randomUUID();
    this.sql.exec("UPDATE invites SET revoked = 1, revoke_token = ?, revoked_by = ? WHERE code = ?", undoToken, uid, code);
    return { undoToken };
  }

  /** Desfazer a revogação atual. Tudo entre a leitura e o UPDATE é síncrono, sem await. */
  async restoreInvite(uid: string, input: string, tokenInput: unknown): Promise<void> {
    this.require(uid);
    const code = cleanCode(input);
    const undoToken = textField(tokenInput, 64);
    const row = this.sql.exec<{ user_id: string; server_id: string | null; kind: string; expires: number; max_uses: number; uses: number; revoked: number; revoke_token: string | null; revoked_by: string | null }>(
      "SELECT user_id,server_id,kind,expires,max_uses,uses,revoked,revoke_token,revoked_by FROM invites WHERE code = ?", code).toArray()[0];
    if (!row) throw new ApiError(404, "convite_invalido", "Convite não encontrado.");
    if (!row.revoked) throw new ApiError(409, "convite_nao_revogado", "Este convite não está revogado.");
    if (!row.revoke_token || row.revoke_token !== undoToken || row.revoked_by !== uid) throw new ApiError(403, "desfazer_invalido", "Não é mais possível desfazer esta revogação.");
    if (!this.find(row.user_id)) throw new ApiError(404, "convite_invalido", "Este convite não é válido.");
    if (row.kind === "server") {
      if (!row.server_id) throw new ApiError(409, "convite_invalido", "Este convite não pode ser restaurado.");
      this.directory.assertManage(uid, row.server_id);
    } else if (row.user_id !== uid) throw new ApiError(403, "sem_permissao", "Este convite pertence a outra pessoa.");
    if (row.expires <= now()) throw new ApiError(410, "convite_expirado", "Este convite expirou. Peça um novo convite.");
    if (row.uses >= row.max_uses) throw new ApiError(410, "convite_esgotado", "Este convite atingiu o limite de usos. Peça um novo convite.");
    this.assertInviteQuota(row.user_id);
    this.sql.exec("UPDATE invites SET revoked = 0, revoke_token = NULL, revoked_by = NULL WHERE code = ? AND revoked = 1 AND revoke_token = ?", code, undoToken);
  }

  async previewInvite(ip: string, codeInput: unknown, uid?: string) {
    await this.rateLimit(`prev:${ip}`, 30, 600);
    const code = cleanCode(codeInput);
    const row = this.readInvite(code);
    const redeemed = uid ? this.sql.exec("SELECT code FROM invite_redemptions WHERE code = ? AND user_id = ?", code, uid).toArray().length > 0 : false;
    if (!redeemed && row.uses >= row.max_uses) throw new ApiError(410, "convite_esgotado", "Este convite atingiu o limite de usos. Peça um novo convite.");
    const counts = row.destination ? this.directory.counts(row.destination.serverId) : null;
    return { kind: row.kind, redeemed, inviter: this.view(this.require(row.user_id)), expiresAt: row.expires, maxUses: row.max_uses, uses: row.uses,
      ...(row.destination && counts ? { server: { id: row.destination.serverId, name: row.destination.serverName, memberCount: counts.members, liveCount: counts.live }, channel: { id: row.destination.channelId, name: row.destination.channelName } } : {}) };
  }

  async redeemInvite(uid: string, ip: string, codeInput: unknown): Promise<Snapshot> {
    await this.rateLimit(`redeem:${ip}`, 10, 600);
    this.require(uid);
    const joined = this.acceptInvite(uid, cleanCode(codeInput));
    this.pushWithFriends(uid);
    return { ...this.snapshot(uid), ...(joined.destination ? { destination: joined.destination } : {}), inviter: joined.inviter, inviteStatus: joined.inviteStatus };
  }

  // ---- servidores e canais ------------------------------------------------------------------

  async directorySnapshot(uid: string, serverId?: string): Promise<Snapshot> {
    this.require(uid);
    if (serverId) this.directory.role(uid, serverId);
    return this.snapshot(uid);
  }

  async changeDirectory(uid: string, action: string, target: string, value?: unknown, memberId?: string) {
    await this.rateLimit(`directory:${uid}`, 30, 60);
    this.require(uid);
    let cleanup: DirectoryChange | null = null;
    let destination: InviteDestination | undefined;
    let notify: string[] = [];
    switch (action) {
      case "create": destination = this.directory.create(uid, value); break;
      case "rename": this.directory.rename(uid, target, value); notify = [...this.directory.memberIds(target), ...this.directory.invitedPeers(target)]; break;
      case "remove": cleanup = this.directory.remove(uid, target); break;
      case "channel_create": this.directory.createChannel(uid, target, value); notify = this.directory.memberIds(target); break;
      case "channel_rename": notify = this.directory.memberIds(this.directory.renameChannel(uid, target, value)); break;
      case "channel_remove": cleanup = this.directory.removeChannel(uid, target); break;
      case "leave": cleanup = this.directory.leave(uid, target); break;
      case "kick": cleanup = this.directory.removeMember(uid, target, textField(memberId, 64)); break;
      case "role": this.directory.setRole(uid, target, textField(memberId, 64), value); notify = this.directory.memberIds(target); break;
      case "transfer": this.directory.transfer(uid, target, textField(memberId, 64)); notify = this.directory.memberIds(target); break;
      default: invalidBody();
    }
    for (const peer of new Set([uid, ...notify, ...(cleanup?.notify ?? [])])) this.push(peer);
    return { snapshot: { ...this.snapshot(uid), ...(destination ? { destination } : {}) }, cleanup };
  }

  async resolveShare(uid: string, input?: unknown, starting = false): Promise<{ displayName: string; destination: StreamDestination }> {
    const user = this.require(uid);
    // Explicit legacy channel IDs remain valid; an omitted audience never gets a default.
    const target = typeof input === "string" ? { kind: "channel", channelId: input } : input;
    if (!target || typeof target !== "object") throw new ApiError(409, "destino_obrigatorio", "Escolha com quem compartilhar. Atualize o app se necessário.");
    const value = target as Record<string, unknown>;
    let destination: StreamDestination;
    if (value.kind === "channel") {
      const channel = this.directory.destination(textField(value.channelId, 64), uid);
      destination = { kind: "channel", channelId: channel.channelId };
    } else if (value.kind === "direct") {
      const session = this.direct.require(uid, value.sessionId);
      if (starting && (!this.online(session.a) || !this.online(session.b))) throw new ApiError(409, "amigo_offline", "Seu amigo está offline. Aguarde ele voltar para compartilhar.");
      destination = { kind: "direct", sessionId: session.id };
    } else invalidBody();
    return { destination, displayName: user.display };
  }

  async resolvePublished(uid: string, target?: StreamDestination | string) {
    const previous = this.sql.exec<{ channel_id: string | null; direct_id: string | null }>("SELECT channel_id,direct_id FROM live WHERE user_id = ?", uid).toArray()[0];
    return this.resolveShare(uid, target ?? (previous?.direct_id ? {kind:"direct",sessionId:previous.direct_id} : previous?.channel_id));
  }

  /** Called by StreamDO with the exact audience of its persisted generation. */
  async setLive(uid: string, info: { since: number; viewers: number; viewerUids?: string[]; title: string | null; channelId?: string; destination?: StreamDestination } | null): Promise<boolean> {
    if (!this.find(uid)) return false;
    let target: StreamDestination | null = null;
    if (info) {
      try {
        const previous = this.sql.exec<{ channel_id: string | null; direct_id: string | null }>("SELECT channel_id,direct_id FROM live WHERE user_id = ?", uid).toArray()[0];
        const input = info.destination ?? info.channelId ?? (previous?.direct_id ? { kind: "direct", sessionId: previous.direct_id } : previous?.channel_id);
        target = (await this.resolveShare(uid, input)).destination;
      } catch { return false; }
    }
    const currentWatchers = info && target?.kind === "channel"
      ? [...new Set(info.viewerUids ?? [])].filter(id => id !== uid && !!this.find(id)) : [];
    this.ctx.storage.transactionSync(() => {
      if (info && target) this.sql.exec("INSERT INTO live (user_id,title,since,viewers,updated,channel_id,direct_id) VALUES (?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET title=excluded.title,since=excluded.since,viewers=excluded.viewers,updated=excluded.updated,channel_id=excluded.channel_id,direct_id=excluded.direct_id",
        uid, info.title, info.since, info.viewers, now(), target.kind === "channel" ? target.channelId : null, target.kind === "direct" ? target.sessionId : null);
      else this.sql.exec("DELETE FROM live WHERE user_id = ?", uid);
      this.sql.exec("DELETE FROM live_watchers WHERE owner_id = ?", uid);
      for (const viewer of currentWatchers) this.sql.exec("INSERT INTO live_watchers (owner_id, viewer_id) VALUES (?, ?)", uid, viewer);
    });
    this.pushWithFriends(uid);
    return true;
  }

  async canWatch(viewerId: string, ownerRef: string, input?: StreamDestination | string): Promise<{ ownerId: string; ownerName: string; viewerName: string }> {
    const viewer = this.require(viewerId);
    const owner = /^u_[0-9a-f]{16}$/.test(ownerRef) ? this.find(ownerRef) : this.findByName(normalizeUsername(ownerRef));
    if (!owner) throw new ApiError(404, "usuario_nao_encontrado", "Nenhum usuário com esse nome.");
    const live = this.sql.exec<{ channel_id: string | null; direct_id: string | null }>("SELECT channel_id,direct_id FROM live WHERE user_id = ?", owner.id).toArray()[0];
    const target = typeof input === "string" ? { kind: "channel" as const, channelId: input } : input ?? (live?.direct_id ? { kind: "direct" as const, sessionId: live.direct_id } : live?.channel_id ? { kind: "channel" as const, channelId: live.channel_id } : null);
    if (target?.kind === "direct") {
      const session = this.direct.require(viewerId, target.sessionId);
      if (owner.id !== session.a && owner.id !== session.b) throw new ApiError(403, "sem_permissao", "Esta sessão é privada.");
    } else if (target?.kind === "channel") {
      this.directory.destination(target.channelId, viewerId);
      this.directory.destination(target.channelId, owner.id);
    } else if (owner.id !== viewerId) throw new ApiError(403, "sem_permissao", "Esta transmissão não está disponível para você.");
    return { ownerId: owner.id, ownerName: owner.display, viewerName: viewer.display };
  }

  // ---- WebSocket de presença ------------------------------------------------------------------

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") throw new ApiError(400, "corpo_invalido", "Esperado WebSocket.");
    const uid = request.headers.get("x-ms-uid") ?? "";
    this.require(uid);
    const pair = new WebSocketPair();
    const first = !this.online(uid);
    this.ctx.acceptWebSocket(pair[1], [`u:${uid}`]);
    this.direct.presence(uid);
    if (this.direct.needsAlarm()) await this.scheduleDirect();
    this.sql.exec("UPDATE users SET last_seen = ? WHERE id = ?", now(), uid);
    const message = JSON.stringify({ type: "snapshot", ...this.snapshot(uid) });
    pair[1].send(message);
    this.lastSnapshots.set(pair[1], message);
    if (first) for (const peer of new Set([...this.friendIds(uid), ...this.directory.peerIds(uid)])) this.push(peer);
    const headers = new Headers();
    const protocol = request.headers.get("x-ms-protocol");
    if (protocol) headers.set("Sec-WebSocket-Protocol", protocol);
    return new Response(null, { status: 101, webSocket: pair[0], headers });
  }

  override webSocketMessage(): void {
    // O cliente só envia "ping" (resposta automática); mensagens extras são ignoradas.
  }

  override webSocketClose(socket: WebSocket): void {
    this.afterClose(socket);
  }

  override webSocketError(socket: WebSocket): void {
    this.afterClose(socket);
  }

  private afterClose(socket: WebSocket): void {
    const tag = this.ctx.getTags(socket).find((item) => item.startsWith("u:"));
    try {
      socket.close(1000, "bye");
    } catch {
      // Já fechado.
    }
    if (!tag) return;
    const uid = tag.slice(2);
    if (this.online(uid)) return;
    this.direct.presence(uid);
    if (this.direct.needsAlarm()) void this.scheduleDirect();
    this.sql.exec("UPDATE users SET last_seen = ? WHERE id = ?", now(), uid);
    for (const peer of new Set([...this.friendIds(uid), ...this.directory.peerIds(uid)])) this.push(peer);
  }
}
