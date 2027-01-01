const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export const COOKIE = "__Host-mp";

/** 임의 32바이트 */
export const newToken = (): string => b64url(crypto.getRandomValues(new Uint8Array(32)));

export const hash = async (token: string): Promise<string> =>
  b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));

/** 비밀 값 비교. 해시끼리 비교해 걸린 시간으로 값을 짐작할 수 없게 한다. 비밀 값이 없으면 항상 거절 */
export const same = async (given: unknown, secret: string | undefined): Promise<boolean> =>
  typeof given === "string" && !!secret && (await hash(given)) === (await hash(secret));

/** 400일은 브라우저가 허용하는 가장 긴 기간. 실제 만료는 서버가 90일 미사용으로 정한다 */
export const setCookie = (token: string): string => `${COOKIE}=${token}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${token ? 34_560_000 : 0}`;

/** 커넥터는 Bearer, 웹은 쿠키 */
export function credential(req: Request): { token: string; kind: "connector" | "web" } | null {
  const bearer = req.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (bearer) return { token: bearer, kind: "connector" };
  const cookie = req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
  return cookie ? { token: cookie, kind: "web" } : null;
}
