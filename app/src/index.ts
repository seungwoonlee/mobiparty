import type { Guild } from "./guild";

export { Guild } from "./guild";

declare global {
  namespace Cloudflare {
    interface Env { GUILD: DurableObjectNamespace<Guild>; INVITE?: string; ADMIN_CODE?: string; VAPID_PRIVATE_KEY?: string }
    interface GlobalProps { mainModule: typeof import("./index") }
  }
}

export default {
  async fetch(req, env): Promise<Response> {
    if (!new URL(req.url).pathname.startsWith("/api/")) return new Response("없는 주소입니다.", { status: 404 });
    return env.GUILD.get(env.GUILD.idFromName("guild")).fetch(req);
  },
} satisfies ExportedHandler<Cloudflare.Env>;
