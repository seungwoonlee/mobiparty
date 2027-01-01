import { env, exports } from "cloudflare:workers";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";

export const ORIGIN = "https://mobiparty.test";
type Opt = { token?: string; cookie?: string; origin?: string; ip?: string; method?: string };

/** body를 주면 POST, 안 주면 GET */
export async function call(path: string, body?: unknown, o: Opt = {}) {
  const headers: Record<string, string> = { "cf-connecting-ip": o.ip ?? "203.0.113.1" };
  if (o.token) headers.authorization = `Bearer ${o.token}`;
  if (o.cookie) headers.cookie = `__Host-mp=${o.cookie}`;
  if (o.origin) headers.origin = o.origin;
  const r = await exports.default.fetch(ORIGIN + path, {
    method: o.method ?? (body === undefined ? "GET" : "POST"), headers,
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: (text ? JSON.parse(text) : null) as any };
}

let ips = 0;
/** 가입 신청. 횟수 제한에 걸리지 않게 매번 다른 주소에서 보낸다 */
export const join = async (name: string, more: object = {}) =>
  (await call("/api/join", { invite: "test-invite", name, label: "내 PC", ...more }, { ip: `198.51.100.${++ips}` })).body as { token: string; code: string };

export async function leader(name = "길드장") {
  const { token } = await join(name);
  const r = await call("/api/admin/claim", { code: "test-admin-code" }, { token });
  if (r.status !== 200) throw new Error(`길드장 등록 실패 ${r.status}`);
  return token;
}

export const members = async (token: string) => (await call("/api/admin/members", undefined, { token })).body.members as any[];

export async function approve(admin: string, name: string) {
  const m = (await members(admin)).find((x) => x.name === name && x.state === "pending");
  return call("/api/admin/approve", { id: m.id, existing: m.existing }, { token: admin });
}

export const sql = (q: string, ...v: (string | number | null)[]) =>
  runInDurableObject(env.GUILD.get(env.GUILD.idFromName("guild")), (_, s) => s.storage.sql.exec(q, ...v).toArray());

/** 승인까지 끝난 길드원의 커넥터 토큰 */
export async function joined(admin: string, name: string) {
  const { token } = await join(name);
  const r = await approve(admin, name);
  if (r.status !== 200) throw new Error(`승인 실패 ${r.status}`);
  return token;
}

/** 쿠키를 주는 주소로 보내고 쿠키 값을 꺼낸다 */
export async function cookieFrom(path: string, body: unknown, o: { ip?: string; origin?: string | null; cookie?: string } = {}) {
  const headers: Record<string, string> = { "cf-connecting-ip": o.ip ?? "203.0.113.9" };
  if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
  if (o.cookie) headers.cookie = `__Host-mp=${o.cookie}`;
  const r = await exports.default.fetch(ORIGIN + path, { method: "POST", headers, body: JSON.stringify(body) });
  const set = r.headers.get("set-cookie") ?? "";
  await r.text();
  return { status: r.status, set, cookie: set.match(/^__Host-mp=([^;]*)/)?.[1] };
}

export const ticket = async (token: string) => (await call("/api/ticket", {}, { token })).body.ticket as string;

/** 휴대폰을 연결하고 쿠키를 돌려준다 */
export async function phone(token: string, label = "휴대폰", ip?: string) {
  const { code } = (await call("/api/device/code", {}, { token })).body;
  return (await cookieFrom("/api/device/link", { code, label }, { ip })).cookie!;
}

export async function socket(o: { ticket?: string; cookie?: string; origin?: string }) {
  const headers: Record<string, string> = { upgrade: "websocket" };
  if (o.cookie) { headers.cookie = `__Host-mp=${o.cookie}`; headers.origin = o.origin ?? ORIGIN; }
  const r = await exports.default.fetch(ORIGIN + "/api/ws" + (o.ticket ? `?ticket=${o.ticket}` : ""), { headers });
  const ws = r.webSocket, got: any[] = [];
  const closed = new Promise<number>((done) => ws?.addEventListener("close", (e) => done(e.code)));
  ws?.addEventListener("message", (e) => got.push(JSON.parse(e.data as string)));
  ws?.accept();
  return { status: r.status, ws, got, closed };
}

export const INFO = { type: "info", realm: "알리사", job: "전사", level: 100, cp: 200_000, resist: 9_000, raidLeft: 4, abyssLeft: 3, cleared: [] as string[], busy: false };
const settle = () => new Promise((r) => setTimeout(r, 40));

/** 커넥터로 접속한다. info를 주면 게임도 켠다 */
export async function connector(token: string, info?: Partial<typeof INFO>) {
  const s = await socket({ ticket: await ticket(token) });
  const send = async (m: unknown) => { s.ws!.send(typeof m === "string" ? m : JSON.stringify(m)); await settle(); };
  if (info) await send({ ...INFO, ...info });
  return { ...s, send, info: (i: Partial<typeof INFO> = {}) => send({ ...INFO, ...info, ...i }), close: async () => { s.ws!.close(1000); await settle(); },
    last: (type: string) => s.got.filter((m) => m.type === type).at(-1), all: (type: string) => s.got.filter((m) => m.type === type) };
}

/** 모집 화면을 연다. state()는 가장 최근 상태 */
export async function board(token: string) {
  const { cookie } = await cookieFrom("/api/open", { ticket: await ticket(token) });
  const s = await socket({ cookie });
  await settle();
  const state = () => s.got.filter((m) => m.type === "state").at(-1);
  return { ...s, cookie: cookie!, state, list: (tier: string) => state().lists.find((l: any) => l.tier === tier),
    names: (tier: string) => state().lists.find((l: any) => l.tier === tier).joined.map((j: any) => j.name),
    /** 보내고, 거절됐으면 그 이유를 돌려준다 */
    send: async (m: unknown) => { const n = s.got.length; s.ws!.send(typeof m === "string" ? m : JSON.stringify(m)); await settle(); return s.got.slice(n).find((x) => x.type === "error")?.message as string | undefined; } };
}
export const tick = async () => { await runDurableObjectAlarm(env.GUILD.get(env.GUILD.idFromName("guild"))); await settle(); };
