// 휴대폰과 브라우저로 웹 알림을 보낸다.
import { buildPushHTTPRequest } from "@pushforge/builder";

export type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
/** tier가 있으면 알림을 눌렀을 때 그 던전으로 간다 */
export type Note = { title: string; body: string; tier: string };

// 아무 주소나 받으면 우리 서버가 남의 서버로 요청을 보내는 데 쓰인다
const HOSTS = /^(fcm\.googleapis\.com|[\w.-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com|updates\.push\.services\.mozilla\.com)$/;
const bytes = (s: unknown): Uint8Array | null => {
  if (typeof s !== "string" || !/^[\w-]{1,120}$/.test(s)) return null;
  try { return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)); } catch { return null; }
};

/** 쓸 수 있는 알림 주소만 필요한 값만 남겨 돌려준다 */
export function readSub(v: unknown): Sub | null {
  const s = v as Partial<Sub> | null, p256dh = bytes(s?.keys?.p256dh), auth = bytes(s?.keys?.auth);
  if (typeof s?.endpoint !== "string" || s.endpoint.length > 1_000 || p256dh?.length !== 65 || p256dh[0] !== 4 || auth?.length !== 16) return null;
  let u: URL;
  try { u = new URL(s.endpoint); } catch { return null; }
  if (u.protocol !== "https:" || u.port || u.username || u.password || !HOSTS.test(u.hostname)) return null;
  return { endpoint: u.href, keys: { p256dh: s.keys!.p256dh, auth: s.keys!.auth } };
}

/** 브라우저가 구독할 때 쓰는 공개 키. 비밀 키가 없으면 null */
export function publicKey(secret: string | undefined): string | null {
  if (!secret) return null;
  const k = JSON.parse(secret) as JsonWebKey, x = bytes(k.x), y = bytes(k.y);
  if (!x || !y) throw new Error("VAPID_PRIVATE_KEY가 JWK 모양이 아닙니다.");
  return btoa(String.fromCharCode(4, ...x, ...y)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** gone이면 더는 쓸 수 없는 주소다 */
export async function send(secret: string, sub: Sub, contact: string, note: Note): Promise<"ok" | "gone" | "fail"> {
  for (let n = 0; n < 2; n++) {
    try {
      // 10분이 지나면 이미 상황이 바뀌었으므로 늦게 도착하지 않게 한다
      const r = await buildPushHTTPRequest({ privateJWK: JSON.parse(secret), subscription: sub, message: { payload: note, adminContact: contact, options: { ttl: 600, urgency: "high" } } });
      const res = await fetch(r.endpoint, { method: "POST", headers: r.headers, body: r.body, redirect: "manual", signal: AbortSignal.timeout(10_000) });
      await res.body?.cancel();
      if (res.ok) return "ok";
      if (res.status === 404 || res.status === 410) return "gone";
      console.warn("알림 보내기 실패", new URL(sub.endpoint).hostname, res.status);
      if (res.status < 500 && res.status !== 429) return "fail";
    } catch (e) { console.warn("알림 보내기 실패", new URL(sub.endpoint).hostname, String(e)); }
  }
  return "fail";
}
