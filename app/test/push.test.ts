import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readSub } from "../src/push";
import { ORIGIN, board, call, connector, join, joined, leader, phone, sql, tick } from "./helpers";

const T0 = Date.parse("2027-01-15T21:00:00+09:00"), ABYSS = "abyss-hard", FCM = "https://fcm.googleapis.com/fcm/send/";
const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sub(endpoint: string) {
  const k = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  return { endpoint, keys: { p256dh: b64(await crypto.subtle.exportKey("raw", k.publicKey) as ArrayBuffer), auth: b64(crypto.getRandomValues(new Uint8Array(16))) } };
}
let sent: string[], answer: (url: string) => number;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
  sent = []; answer = () => 201;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (u) => { sent.push(String(u)); return new Response(null, { status: answer(String(u)) }); });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => { vi.restoreAllMocks(); vi.useRealTimers(); await reset(); });
const web = (path: string, cookie: string, body?: unknown) => call(path, body, { cookie, origin: ORIGIN });
const alerts = (c: { all: (t: string) => any[] }) => c.all("alert").map((a) => a.body).filter((b) => b.includes("다 모였어요"));
/** 휴대폰을 연결하고 알림을 켠다 */
async function buzz(token: string, name: string) {
  const cookie = await phone(token, name);
  expect((await web("/api/push", cookie, { subscription: await sub(FCM + name) })).status).toBe(200);
  return cookie;
}
/** 넷이 모두 누르면 다 모임 알림이 간다 */
async function full(phones: number[]) {
  const a = await leader(), tokens = [a, await joined(a, "가"), await joined(a, "나"), await joined(a, "다")], out = [];
  for (const [i, token] of tokens.entries()) {
    if (phones.includes(i)) await buzz(token, `p${i}`);
    out.push({ token, c: await connector(token, { raidLeft: 0, job: ["전사", "사제", "궁수", "궁수"][i] }), b: await board(token) });
  }
  sent.length = 0;
  for (const x of out) await x.b.send({ type: "join", tier: ABYSS });
  await tick();
  return out;
}

describe("알림 보내기", () => {
  test("휴대폰을 연결한 사람은 휴대폰으로만, 아니면 커넥터로만", async () => {
    const p = await full([0]);
    await vi.waitFor(() => expect(sent).toEqual([FCM + "p0"]));
    expect(p.map((x) => alerts(x.c).length)).toEqual([0, 1, 1, 1]);
    expect(p[1]!.c.last("alert")).toEqual({ type: "alert", title: "시즌3 어비스 어려움", body: "시즌3 어비스에 4명 다 모였어요. 게임에서 만나요", tier: ABYSS });
  });
  test("없어진 주소는 지우고 같은 알림을 커넥터로 보낸다", async () => {
    answer = (u) => (u.endsWith("p0") ? 410 : u.endsWith("p1") ? 404 : 201);
    const p = await full([0, 1, 2]);
    await vi.waitFor(() => expect(p.map((x) => alerts(x.c).length)).toEqual([1, 1, 0, 1]));
    expect(await sql("SELECT count(*) AS n FROM push_sub")).toEqual([{ n: 1 }]);
  });
  test("500이면 한 번만 더 해 보고, 안 되면 커넥터로 보낸다. 다른 사람 것은 간다", async () => {
    answer = (u) => (u.endsWith("p0") ? 500 : 201);
    const p = await full([0, 1]);
    await vi.waitFor(() => expect(alerts(p[0]!.c)).toHaveLength(1));
    expect(sent.slice().sort()).toEqual([FCM + "p0", FCM + "p0", FCM + "p1"]);
    expect(await sql("SELECT count(*) AS n FROM push_sub")).toEqual([{ n: 2 }]);
  });
  test("가입 신청은 관리자에게, 새 기기는 본인의 다른 기기에 알린다", async () => {
    const a = await leader(), g = await joined(a, "가람");
    await buzz(a, "길드장폰"); await buzz(g, "가람폰");
    await vi.waitFor(() => expect(sent.length).toBe(0));
    await join("새사람");
    await vi.waitFor(() => expect(sent).toEqual([new URL(FCM + "길드장폰").href]));
    sent.length = 0;
    await phone(g, "새폰");
    await vi.waitFor(() => expect(sent).toEqual([new URL(FCM + "가람폰").href]));
  });
});

describe("알림 켜기", () => {
  test("알려진 알림 서비스의 https 주소만 받는다", async () => {
    const good = await sub(FCM + "x"), to = (endpoint: string) => readSub({ ...good, endpoint });
    for (const u of [FCM + "x", "https://web.push.apple.com/x", "https://db5p.notify.windows.com/w/?token=x", "https://updates.push.services.mozilla.com/wpush/v2/x"]) expect(to(u)?.endpoint).toBe(u);
    for (const u of ["http://fcm.googleapis.com/x", "https://example.com/x", "https://fcm.googleapis.com.evil.test/x", "https://evilfcm.googleapis.com/x", "https://push.apple.com.evil.test/", "https://fcm.googleapis.com:8443/x", "https://a@fcm.googleapis.com/x", "https://127.0.0.1/", "x"]) expect(to(u)).toBeNull();
    for (const keys of [undefined, {}, { ...good.keys, auth: "짧음" }, { ...good.keys, p256dh: "AAAA" }]) expect(readSub({ ...good, keys })).toBeNull();
    for (const v of [null, 1, "x", {}]) expect(readSub(v)).toBeNull();
  });
  test("잘못된 주소는 400, 커넥터와 로그인 안 한 사람은 거절", async () => {
    const a = await leader(), cookie = await phone(a), good = await sub(FCM + "x");
    expect((await web("/api/push", cookie, { subscription: { ...good, endpoint: "https://example.com/x" } })).status).toBe(400);
    expect((await call("/api/push", { subscription: good }, { token: a })).status).toBe(403);
    expect((await call("/api/push", { subscription: good })).status).toBe(401);
  });
  test("켰는지 알려 주고, 시험 알림을 이 기기에만 보내고, 끌 수 있다", async () => {
    const a = await leader(), cookie = await buzz(a, "one"); await buzz(a, "two");
    await vi.waitFor(() => expect(sent.length).toBe(1)); sent.length = 0;
    expect((await web("/api/push", cookie)).body).toEqual({ key: expect.stringMatching(/^B[\w-]{86}$/), on: true });
    expect((await web("/api/push/test", cookie, {})).status).toBe(200);
    expect(sent).toEqual([FCM + "one"]);
    expect((await web("/api/push/off", cookie, {})).status).toBe(200);
    expect((await web("/api/push", cookie)).body).toMatchObject({ on: false });
    expect((await web("/api/push/test", cookie, {})).status).toBe(409);
  });
  test("같은 휴대폰을 다시 연결하면 주소는 하나만 남고, 기기를 끊으면 지워진다", async () => {
    const a = await leader(), s = await sub(FCM + "same"), one = await phone(a), two = await phone(a);
    await web("/api/push", one, { subscription: s }); await web("/api/push", two, { subscription: s });
    expect(await sql("SELECT count(*) AS n FROM push_sub")).toEqual([{ n: 1 }]);
    await web("/api/logout", two, {});
    expect(await sql("SELECT count(*) AS n FROM push_sub")).toEqual([{ n: 0 }]);
  });
  test("탈퇴하면 알림 주소도 지워진다", async () => {
    const a = await leader(), g = await joined(a, "가람"); await buzz(g, "x");
    await call("/api/leave", {}, { token: g });
    expect(await sql("SELECT count(*) AS n FROM push_sub")).toEqual([{ n: 0 }]);
  });
});
