import type { Guild } from "./guild";

export { Guild } from "./guild";

declare global {
  namespace Cloudflare {
    interface Env { GUILD: DurableObjectNamespace<Guild>; INVITE?: string; ADMIN_CODE?: string; VAPID_PRIVATE_KEY?: string }
    interface GlobalProps { mainModule: typeof import("./index") }
  }
}

/** 커넥터 창의 출처. 쿠키는 허용하지 않으므로 Bearer 인증만 쓸 수 있다 */
const CONNECTOR = "http://tauri.localhost";

export default {
  async fetch(req, env): Promise<Response> {
    const url = new URL(req.url), origin = req.headers.get("origin");
    if (!url.pathname.startsWith("/api/")) return new Response("없는 주소입니다.", { status: 404 });
    if (origin && origin !== url.origin && origin !== CONNECTOR) return Response.json({ error: "허용되지 않은 요청입니다." }, { status: 403 });
    const cors: Record<string, string> = origin === CONNECTOR ? { "access-control-allow-origin": CONNECTOR, vary: "origin" } : {};
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "GET, POST", "access-control-max-age": "86400" } });
    const res = await env.GUILD.get(env.GUILD.idFromName("guild")).fetch(req);
    if (origin !== CONNECTOR || res.status === 101) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
} satisfies ExportedHandler<Cloudflare.Env>;
