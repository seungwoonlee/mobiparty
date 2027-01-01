import { DurableObject } from "cloudflare:workers";
import { credential, hash, newToken, same, setCookie } from "./auth";
import { Live } from "./live";
import { publicKey, readSub, send, type Note } from "./push";
import { Store, type Info, type Session } from "./store";
import { clean } from "./text";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR, KICKED = 4003, MAX_BODY = 8_192;

/** 사용자에게 그대로 보여 줄 수 있는 거절 */
class Refuse extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
type Body = Record<string, unknown>;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

async function readBody(req: Request): Promise<Body> {
  const big = () => new Refuse(413, "보낸 내용이 너무 큽니다.");
  if (Number(req.headers.get("content-length")) > MAX_BODY) throw big();
  const text = await req.text();
  if (text.length > MAX_BODY) throw big();
  let v: unknown;
  try { v = JSON.parse(text); } catch { /* 아래에서 거절 */ }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Refuse(400, "보낸 내용을 읽을 수 없습니다.");
  return v as Body;
}

const withCookie = (token: string) => { const r = json({}); r.headers.set("set-cookie", setCookie(token)); return r; };
/** 쿠키로 들어오는 요청과 쿠키를 새로 주는 요청은 우리 화면에서 온 것만 받는다 */
const sameOrigin = (req: Request) => { if (req.headers.get("origin") !== new URL(req.url).origin) throw new Refuse(403, "허용되지 않은 요청입니다."); };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const info = (v: unknown): Info => {
  const o = (v && typeof v === "object" ? v : {}) as Body;
  return { realm: clean(o.realm, 20) || undefined, job: clean(o.job, 20) || undefined, level: num(o.level), cp: num(o.cp) };
};
// IPv6는 한 집이 앞 64비트를 통째로 쓰므로 그만큼만 본다
const ipOf = (req: Request) => { const ip = req.headers.get("cf-connecting-ip") ?? ""; return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip; };

export class Guild extends DurableObject<Cloudflare.Env> {
  private store: Store;
  private live: Live;
  private sweepAt = 0;
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage);
    this.live = new Live(ctx, this.store, ({ member, title, body, tiers }) => this.notify(member, { title, body, tier: tiers[0]! }));
    ctx.blockConcurrencyWhile(async () => {
      this.sweepAt = (await ctx.storage.get<number>("sweepAt")) ?? 0;
      if (!this.sweepAt) await ctx.storage.put("sweepAt", (this.sweepAt = Date.now() + DAY));
      await this.schedule();
    });
  }

  async alarm() {
    const now = Date.now();
    if (now >= this.sweepAt) {
      this.store.sweep(now);
      await this.ctx.storage.put("sweepAt", (this.sweepAt = now + DAY));
    }
    this.live.update(now);
    await this.schedule();
  }
  /** 예약은 하나뿐이라 가장 이른 일에 맞춘다 */
  private async schedule() {
    const now = Date.now(), next = Math.max(now, Math.min(this.sweepAt, this.live.nextCheck(now)));
    if ((await this.ctx.storage.getAlarm()) !== next) await this.ctx.storage.setAlarm(next);
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) { this.live.message(ws, raw); await this.schedule(); }
  async webSocketClose(ws: WebSocket) { this.live.closed(ws); await this.schedule(); }
  async webSocketError(ws: WebSocket) { this.live.closed(ws); await this.schedule(); }

  async fetch(req: Request): Promise<Response> {
    try {
      const r = await this.route(req, new URL(req.url));
      if (req.method !== "GET" || r instanceof Response) { this.live.update(Date.now()); await this.schedule(); }
      return r instanceof Response ? r : json(r);
    } catch (e) {
      if (e instanceof Refuse) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "서버에 문제가 생겼습니다." }, 500);
    }
  }

  private async route(req: Request, url: URL): Promise<unknown> {
    switch (`${req.method} ${url.pathname}`) {
      case "POST /api/join": return this.join(req);
      case "GET /api/me": {
        const { state, name, admin, code } = await this.auth(req);
        return state === "pending" ? { state, name, admin, code } : { state, name, admin };
      }
      case "POST /api/admin/claim": return this.claim(req);
      case "GET /api/admin/members": await this.admin(req); return { members: this.store.members() };
      case "POST /api/admin/approve": return this.approve(await this.adminBody(req));
      case "POST /api/admin/reject": {
        if (!this.store.dropPending(this.id(await this.adminBody(req)))) throw new Refuse(404, "이미 처리된 신청입니다.");
        return {};
      }
      case "POST /api/admin/role": {
        const b = await this.adminBody(req);
        if (typeof b.admin !== "boolean") throw new Refuse(400, "보낸 내용을 읽을 수 없습니다.");
        const r = this.store.setAdmin(this.id(b), b.admin);
        if (r === "missing") throw new Refuse(404, "없는 회원입니다.");
        if (r === "last") throw new Refuse(409, "관리자가 한 명은 있어야 합니다.");
        return {};
      }
      case "POST /api/admin/remove": {
        const id = this.id(await this.adminBody(req)), r = this.store.remove(id, Date.now());
        if (r === "missing") throw new Refuse(404, "없는 회원입니다.");
        if (r === "last") throw new Refuse(409, "관리자가 한 명은 있어야 합니다.");
        this.kick(`m:${id}`);
        return {};
      }
      case "POST /api/admin/tier": {
        const b = await this.adminBody(req), name = clean(b.name, 20), tier = clean(b.tier, 20), whole = (v: unknown, min: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) < 10_000_000;
        const { id, size, kind, min, rec, over, resist } = b;
        if (!name || !tier) throw new Refuse(400, "던전 이름과 난이도를 1~20자로 적어 주세요.");
        if ((size !== 4 && size !== 8) || (kind !== "raid" && kind !== "abyss") || !whole(resist, 0)) throw new Refuse(400, "인원, 종류, 마도 저항을 다시 확인해 주세요.");
        if (!whole(min, 1) || !whole(rec, min) || !whole(over, rec)) throw new Refuse(400, "전투력은 최소, 권장, 압도 순으로 커야 합니다.");
        if ((id !== undefined && typeof id !== "string") || !this.store.saveTier({ id, name, tier, size, kind, min, rec, over, resist })) throw new Refuse(400, "없는 난이도입니다. 화면을 새로 열어 주세요.");
        return {};
      }
      case "POST /api/admin/tier/remove":
        if (!this.store.removeTier(String((await this.adminBody(req)).id))) throw new Refuse(404, "이미 지운 난이도입니다.");
        return {};
      case "POST /api/device/code": {
        const me = await this.active(req), expiresAt = Date.now() + 5 * MINUTE, code = this.store.newCode(me.id, me.device, expiresAt);
        return { code, url: `${url.origin}/link#${code}`, expiresAt };
      }
      case "POST /api/device/link": return this.link(req);
      case "POST /api/ticket": {
        const me = await this.active(req);
        if (me.kind !== "connector") throw new Refuse(403, "커넥터에서만 할 수 있습니다.");
        const ticket = newToken();
        this.store.addTicket("pass", await hash(ticket), me.id, me.device, Date.now() + 30_000);
        return { ticket };
      }
      case "POST /api/open": return this.open(req);
      case "GET /api/devices": {
        const me = await this.active(req), here = me.parent ?? me.device;
        return { devices: this.store.devices(me.id).map(({ member, ...d }) => ({ ...d, current: d.id === here })) };
      }
      case "POST /api/device/revoke": {
        const b = await readBody(req), me = await this.active(req), id = this.id(b);
        if (!this.store.ownsDevice(me.id, id)) throw new Refuse(404, "없는 기기입니다.");
        this.disconnect(id);
        return {};
      }
      case "POST /api/logout": this.disconnect((await this.auth(req)).device); return withCookie("");
      case "POST /api/leave": {
        const { id } = await this.auth(req);
        if (!this.store.leave(id)) throw new Refuse(409, "관리자가 한 명은 있어야 합니다. 다른 관리자를 정한 뒤 탈퇴해 주세요.");
        this.kick(`m:${id}`);
        return withCookie("");
      }
      case "GET /api/push": {
        const me = await this.active(req);
        return { key: publicKey(this.env.VAPID_PRIVATE_KEY), on: this.store.subs(me.id).some((s) => s.device === me.device) };
      }
      case "POST /api/push": {
        const b = await readBody(req), me = await this.active(req), sub = readSub(b.subscription);
        if (me.kind !== "web") throw new Refuse(403, "휴대폰이나 브라우저에서만 할 수 있습니다.");
        if (!sub) throw new Refuse(400, "이 브라우저의 알림은 쓸 수 없습니다. 크롬, 엣지, 사파리, 파이어폭스로 열어 주세요.");
        this.store.setSub(me.device, me.id, sub, url.origin);
        return {};
      }
      case "POST /api/push/off": this.store.dropSub((await this.active(req)).device); return {};
      case "POST /api/push/test": {
        const me = await this.active(req), mine = this.store.subs(me.id).find((s) => s.device === me.device), secret = this.env.VAPID_PRIVATE_KEY;
        if (!mine || !secret) throw new Refuse(409, "이 기기는 알림이 꺼져 있습니다. 먼저 알림을 켜 주세요.");
        if (!this.store.attempt("push-test", String(me.id), 10, 10 * MINUTE, Date.now())) throw new Refuse(429, "시험 알림을 너무 많이 보냈습니다. 10분 뒤에 다시 해 주세요.");
        const r = await send(secret, mine.sub, mine.origin, { title: "알림이 잘 와요", body: "이제 같이 갈 사람이 모이면 이렇게 알려 드릴게요", tier: "" });
        if (r === "gone") this.store.dropSub(me.device, mine.sub.endpoint);
        if (r !== "ok") throw new Refuse(502, "시험 알림을 보내지 못했습니다. 알림을 껐다가 다시 켜 주세요.");
        return {};
      }
      case "GET /api/ws": return this.openSocket(req, url);
    }
    throw new Refuse(404, "없는 주소입니다.");
  }

  private async auth(req: Request): Promise<Session> {
    const c = credential(req);
    const m = c && this.store.byToken(await hash(c.token), c.kind, Date.now());
    if (!m) throw new Refuse(401, "다시 연결해 주세요.");
    // 쿠키는 다른 사이트가 보낸 요청에도 붙을 수 있다
    const writes = req.method !== "GET" || req.headers.has("upgrade");
    if (c.kind === "web" && writes) sameOrigin(req);
    return m;
  }
  private async active(req: Request): Promise<Session> {
    const m = await this.auth(req);
    if (m.state !== "active") throw new Refuse(403, "길드장의 승인을 기다리고 있습니다.");
    return m;
  }
  private async admin(req: Request): Promise<Session> {
    const m = await this.active(req);
    if (!m.admin) throw new Refuse(403, "관리자만 할 수 있습니다.");
    return m;
  }
  /** 본문을 받는 동안 권한이 바뀔 수 있어 본문을 먼저 읽고 권한을 나중에 확인한다 */
  private async adminBody(req: Request): Promise<Body> {
    const b = await readBody(req);
    await this.admin(req);
    return b;
  }
  private id(b: Body): number {
    if (!Number.isSafeInteger(b.id)) throw new Refuse(400, "보낸 내용을 읽을 수 없습니다.");
    return b.id as number;
  }

  private kick(tag: string) {
    for (const ws of this.ctx.getWebSockets(tag)) ws.close(KICKED, "연결이 끊겼습니다.");
  }
  private disconnect(device: number) {
    const all = [device, ...this.store.children(device)];
    this.store.dropDevice(device);
    for (const d of all) this.kick(`d:${d}`);
  }
  /** 휴대폰으로 보내고, 하나도 닿지 않으면 커넥터로 보낸다. 기다리지 않는다 */
  private notify(member: number, note: Note, except?: number) {
    this.ctx.waitUntil((async () => {
      const secret = this.env.VAPID_PRIVATE_KEY, subs = secret ? this.store.subs(member).filter((s) => s.device !== except) : [];
      const sent = await Promise.all(subs.map(async (s) => {
        const r = await send(secret!, s.sub, s.origin, note);
        if (r === "gone") this.store.dropSub(s.device, s.sub.endpoint);
        return r;
      }));
      if (!sent.includes("ok")) this.tell(`connector:${member}`, { type: "alert", ...note });
    })());
  }
  private tell(tag: string, message: object) {
    for (const ws of this.ctx.getWebSockets(tag)) {
      try { ws.send(JSON.stringify(message)); } catch { /* 막 닫히는 중인 연결 */ }
    }
  }

  /** 연결 번호를 웹 쿠키로 바꾼다 */
  private async link(req: Request) {
    sameOrigin(req);
    const b = await readBody(req), token = newToken(), tokenHash = await hash(token), now = Date.now();
    if (!this.store.attempt("link", ipOf(req), 10, 10 * MINUTE, now)) throw new Refuse(429, "너무 여러 번 시도했습니다. 10분 뒤에 다시 해 주세요.");
    const t = this.store.useTicket("link", typeof b.code === "string" ? b.code : "", now);
    if (!t) throw new Refuse(410, "번호가 맞지 않거나 시간이 지났습니다. 새 번호를 받아 주세요.");
    const label = clean(b.label, 40) || "이름 없는 기기";
    const device = this.store.addWeb(t.member, label, tokenHash, null, now);
    this.tell(`m:${t.member}`, { type: "device_added", label });
    this.notify(t.member, { title: "새 기기가 연결됐어요", body: `${label}에서 내 계정에 연결했어요. 내가 한 게 아니면 내 기기에서 끊어 주세요`, tier: "" }, device);
    return withCookie(token);
  }

  /** 커넥터가 연 모집 화면을 로그인시킨다 */
  private async open(req: Request) {
    sameOrigin(req);
    const b = await readBody(req), c = credential(req), token = newToken(), now = Date.now();
    const [key, tokenHash, old] = await Promise.all([hash(String(b.ticket)), hash(token), c ? hash(c.token) : ""]);
    const t = this.store.useTicket("pass", key, now);
    if (!t) throw new Refuse(401, "시간이 지났습니다. 커넥터에서 다시 열어 주세요.");
    // 같은 커넥터가 전에 연 화면이면 쓰던 쿠키를 그대로 둔다. 열려 있는 창이 끊기지 않는다
    if (c?.kind === "web" && this.store.byToken(old, "web", now)?.parent === t.device) return {};
    for (const d of this.store.children(t.device)) this.disconnect(d);
    this.store.addWeb(t.member, "모집 화면", tokenHash, t.device, now);
    return withCookie(token);
  }

  /** 커넥터는 입장권, 웹은 쿠키로 들어온다 */
  private async openSocket(req: Request, url: URL): Promise<Response> {
    if (req.headers.get("upgrade") !== "websocket") throw new Refuse(426, "WebSocket으로 연결해 주세요.");
    const given = url.searchParams.get("ticket");
    let who: { member: number; device: number } | undefined, kind: "connector" | "web" = "connector";
    if (given) {
      who = this.store.useTicket("pass", await hash(given), Date.now());
      if (!who) throw new Refuse(401, "다시 연결해 주세요.");
    } else {
      const me = await this.active(req);
      who = { member: me.id, device: me.device };
      kind = me.kind;
    }
    return this.live.open(who.member, who.device, kind);
  }

  private async join(req: Request) {
    const b = await readBody(req), name = clean(b.name, 12), now = Date.now();
    if (!name) throw new Refuse(400, "캐릭터 이름을 1~12자로 적어 주세요.");
    const token = newToken(), [tokenHash, invited] = await Promise.all([hash(token), same(b.invite, this.env.INVITE)]);
    if (!this.store.attempt("join", ipOf(req), 5, HOUR, now)) throw new Refuse(429, "신청을 너무 많이 보냈습니다. 한 시간 뒤에 다시 해 주세요.");
    if (!invited) throw new Refuse(403, "초대코드가 맞지 않습니다.");
    if (this.store.pendingCount() >= 30) throw new Refuse(429, "기다리는 신청이 많습니다. 길드장에게 알려 주세요.");
    const code = this.store.addPending(name, info(b.info), clean(b.label, 40) || "이름 없는 기기", tokenHash, now);
    for (const id of this.store.admins()) this.notify(id, { title: "가입 신청이 왔어요", body: `${name} 님이 가입을 신청했어요. 확인 번호를 맞춰 보고 승인해 주세요`, tier: "" });
    return { token, code };
  }

  private async claim(req: Request) {
    const b = await readBody(req), right = await same(b.code, this.env.ADMIN_CODE), me = await this.auth(req);
    if (this.store.hasAdmin()) throw new Refuse(409, "이미 길드장이 등록되어 있습니다.");
    if (!this.store.attempt("claim", ipOf(req), 5, HOUR, Date.now())) throw new Refuse(429, "너무 여러 번 틀렸습니다. 한 시간 뒤에 다시 해 주세요.");
    if (!right) throw new Refuse(403, "관리자 코드가 맞지 않습니다.");
    this.store.activate(me.id, true);
    return {};
  }

  private approve(b: Body) {
    const m = this.store.pendingById(this.id(b));
    if (!m) throw new Refuse(404, "이미 처리된 신청입니다.");
    const old = this.store.activeNamed(m.name);
    // 길드장이 본 것과 다르면 남의 계정에 기기를 붙이게 될 수 있다
    if (b.existing !== (old !== undefined)) throw new Refuse(409, "그사이 회원 목록이 바뀌었습니다. 다시 확인해 주세요.");
    if (old === undefined) this.store.activate(m.id, false);
    else this.store.merge(m.id, old);
    return {};
  }
}
