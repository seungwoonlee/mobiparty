// 공개 서버에 넣을 비밀 값 세 개를 만들어 .env.public.json에 둔다(git에서 빠진다). 이미 있으면 그대로 둔다:
// 알림 키를 바꾸면 모든 휴대폰이 알림을 다시 켜야 한다
import { existsSync, writeFileSync } from "node:fs";
import { randomBytes, webcrypto } from "node:crypto";
const file = new URL(".env.public.json", import.meta.url), code = (n) => Array.from(randomBytes(n), (b) => "23456789ABCDEFGHJKMNPQRSTUVWXYZ"[b % 31]).join("");
if (existsSync(file)) { console.log("이미 있습니다: app/.env.public.json"); process.exit(); }
const { privateKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]), { kty, crv, x, y, d } = await webcrypto.subtle.exportKey("jwk", privateKey);
writeFileSync(file, JSON.stringify({ INVITE: code(10), ADMIN_CODE: code(16), VAPID_PRIVATE_KEY: JSON.stringify({ kty, crv, x, y, d }) }, null, 2) + "\n");
console.log("만들었습니다: app/.env.public.json (남에게 보내지 마세요)");
