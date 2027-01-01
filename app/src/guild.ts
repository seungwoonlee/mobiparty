import { DurableObject } from "cloudflare:workers";
import { credential, hash, newToken, same } from "./auth";
import { Store, type Info, type Member } from "./store";

const HOUR = 3_600_000, MAX_BODY = 8_192;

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

/** 앞뒤와 겹친 공백을 정리하고, 눈에 같은 글자는 같은 값으로 만든다 */
const clean = (v: unknown, max: number): string => {
  const s = typeof v === "string" ? v.normalize("NFC").replace(/[\s\p{C}]+/gu, " ").trim() : "";
  return [...s].length <= max ? s : "";
};
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined);
const info = (v: unknown): Info => {
  const o = (v && typeof v === "object" ? v : {}) as Body;
  return { realm: clean(o.realm, 20) || undefined, job: clean(o.job, 20) || undefined, level: num(o.level), cp: num(o.cp) };
};
// IPv6는 한 집이 앞 64비트를 통째로 쓰므로 그만큼만 본다
const ipOf = (req: Request) => { const ip = req.headers.get("cf-connecting-ip") ?? ""; return ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip; };

export class Guild extends DurableObject<Cloudflare.Env> {
  private store: Store;
  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.store = new Store(ctx.storage);
  }

  async fetch(req: Request): Promise<Response> {
    try {
      return json(await this.route(req, new URL(req.url)));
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
    }
    throw new Refuse(404, "없는 주소입니다.");
  }

  private async auth(req: Request): Promise<Member> {
    const c = credential(req);
    const m = c && this.store.byToken(await hash(c.token), c.kind);
    if (!m) throw new Refuse(401, "다시 연결해 주세요.");
    // 쿠키는 다른 사이트가 보낸 요청에도 붙을 수 있다
    const writes = req.method !== "GET" || req.headers.has("upgrade");
    if (c.kind === "web" && writes && req.headers.get("origin") !== new URL(req.url).origin) throw new Refuse(403, "허용되지 않은 요청입니다.");
    return m;
  }
  private async admin(req: Request): Promise<Member> {
    const m = await this.auth(req);
    if (m.state !== "active" || !m.admin) throw new Refuse(403, "관리자만 할 수 있습니다.");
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

  private async join(req: Request) {
    const b = await readBody(req), name = clean(b.name, 12), now = Date.now();
    if (!name) throw new Refuse(400, "캐릭터 이름을 1~12자로 적어 주세요.");
    const token = newToken(), [tokenHash, invited] = await Promise.all([hash(token), same(b.invite, this.env.INVITE)]);
    if (!this.store.attempt("join", ipOf(req), 5, HOUR, now)) throw new Refuse(429, "신청을 너무 많이 보냈습니다. 한 시간 뒤에 다시 해 주세요.");
    if (!invited) throw new Refuse(403, "초대코드가 맞지 않습니다.");
    if (this.store.pendingCount() >= 30) throw new Refuse(429, "기다리는 신청이 많습니다. 길드장에게 알려 주세요.");
    return { token, code: this.store.addPending(name, info(b.info), clean(b.label, 40) || "이름 없는 기기", tokenHash, now) };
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
