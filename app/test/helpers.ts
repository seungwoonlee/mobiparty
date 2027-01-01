import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";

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
