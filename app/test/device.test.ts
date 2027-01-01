import { env } from "cloudflare:workers";
import { reset, runDurableObjectAlarm } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { call, cookieFrom, join, joined, leader, members, ORIGIN, phone, socket, sql, ticket } from "./helpers";

const T0 = 1_800_000_000_000, MIN = 60_000, DAY = 86_400_000;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: T0 }); });
afterEach(async () => { vi.useRealTimers(); await reset(); });
const after = (ms: number) => vi.setSystemTime(T0 + ms);
const sweep = () => runDurableObjectAlarm(env.GUILD.get(env.GUILD.idFromName("guild")));
const me = async (o: { token?: string; cookie?: string }) => (await call("/api/me", undefined, o)).status;
const code = async (token: string) => (await call("/api/device/code", {}, { token })).body as { code: string; url: string; expiresAt: number };
const link = (c: unknown, ip?: string) => cookieFrom("/api/device/link", { code: c, label: "휴대폰" }, { ip });
const wrong = (c: string, i = 1) => String((Number(c) + i) % 1_000_000).padStart(6, "0");
const idOf = async (admin: string, name: string) => (await members(admin)).find((m) => m.name === name).id;

describe("연결 번호", () => {
  test("번호로 휴대폰을 연결한다", async () => {
    const a = await leader(), c = await code(a);
    expect(c).toEqual({ code: expect.stringMatching(/^\d{6}$/), url: `${ORIGIN}/link#${c.code}`, expiresAt: T0 + 5 * MIN });
    const r = await link(c.code);
    expect(r.status).toBe(200);
    for (const part of ["Path=/", "Secure", "HttpOnly", "SameSite=Lax"]) expect(r.set).toContain(part);
    expect((await call("/api/me", undefined, { cookie: r.cookie })).body).toMatchObject({ name: "길드장", state: "active" });
  });
  test("한 번 쓰면 410, 5분이 지나면 410", async () => {
    const a = await leader(), { code: one } = await code(a);
    expect((await link(one)).status).toBe(200);
    expect((await link(one)).status).toBe(410);
    const { code: two } = await code(a);
    after(5 * MIN + 1000);
    expect((await link(two)).status).toBe(410);
  });
  test("새 번호를 받으면 앞 번호는 못 쓴다", async () => {
    const a = await leader(), { code: one } = await code(a), { code: two } = await code(a);
    if (one !== two) expect((await link(one)).status).toBe(410);
    expect((await link(two)).status).toBe(200);
  });
  test("다섯 번 틀리면 맞는 번호도 410", async () => {
    const a = await leader(), { code: c } = await code(a);
    for (let i = 1; i <= 5; i++) expect((await link(wrong(c, i), `ip${i}`)).status).toBe(410);
    expect((await link(c)).status).toBe(410);
  });
  test("네 번 틀린 뒤에는 아직 된다", async () => {
    const a = await leader(), { code: c } = await code(a);
    for (let i = 1; i <= 4; i++) await link(wrong(c, i));
    expect((await link(c)).status).toBe(200);
  });
  test("같은 IP는 10분에 10번까지", async () => {
    const a = await leader();
    for (let i = 0; i < 10; i++) expect((await link("x")).status).toBe(410);
    const { code: c } = await code(a);
    expect((await link(c)).status).toBe(429);
    after(10 * MIN + 1);
    expect((await link((await code(a)).code)).status).toBe(200);
  });
  test("승인 전에는 번호를 받을 수 없다", async () => {
    await leader();
    const { token } = await join("가람");
    expect((await call("/api/device/code", {}, { token })).status).toBe(403);
    expect((await call("/api/ticket", {}, { token })).status).toBe(403);
  });
  test("다른 사이트에서는 연결할 수 없다", async () => {
    const a = await leader(), { code: c } = await code(a);
    expect((await cookieFrom("/api/device/link", { code: c }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await cookieFrom("/api/device/link", { code: c }, { origin: null })).status).toBe(403);
    expect((await link(c)).status).toBe(200);
  });
  test("기기가 늘면 본인의 다른 기기에만 알린다", async () => {
    const a = await leader(), b = await joined(a, "가람");
    const mine = await socket({ ticket: await ticket(a) }), other = await socket({ ticket: await ticket(b) });
    await phone(a, "아이폰");
    await vi.waitFor(() => expect(mine.got).toContainEqual({ type: "device_added", label: "아이폰" }));
    expect(other.got.filter((m) => m.type === "device_added")).toEqual([]);
  });
});

describe("입장권", () => {
  test("모집 화면을 로그인된 채로 연다", async () => {
    const a = await leader(), r = await cookieFrom("/api/open", { ticket: await ticket(a) });
    expect(r.status).toBe(200);
    expect(await me({ cookie: r.cookie })).toBe(200);
  });
  test("31초 뒤 401, 두 번째 사용 401", async () => {
    const a = await leader(), one = await ticket(a), two = await ticket(a);
    expect((await cookieFrom("/api/open", { ticket: one })).status).toBe(200);
    expect((await cookieFrom("/api/open", { ticket: one })).status).toBe(401);
    after(31_000);
    expect((await cookieFrom("/api/open", { ticket: two })).status).toBe(401);
    expect((await socket({ ticket: two })).status).toBe(401);
  });
  test("WebSocket에도 한 번만 쓴다", async () => {
    const a = await leader(), t = await ticket(a);
    expect((await socket({ ticket: t })).status).toBe(101);
    expect((await socket({ ticket: t })).status).toBe(401);
  });
  test("모집 화면을 여러 번 열어도 기기 목록이 늘지 않고, 커넥터를 끊으면 함께 끊긴다", async () => {
    const a = await leader(), first = (await cookieFrom("/api/open", { ticket: await ticket(a) })).cookie!;
    const again = await cookieFrom("/api/open", { ticket: await ticket(a) }, { cookie: first });
    expect([again.status, again.set]).toEqual([200, ""]);
    const other = (await cookieFrom("/api/open", { ticket: await ticket(a) })).cookie!;
    expect([await me({ cookie: first }), await me({ cookie: other })]).toEqual([401, 200]);
    const { devices } = (await call("/api/devices", undefined, { cookie: other })).body;
    expect(devices).toEqual([expect.objectContaining({ kind: "connector", label: "내 PC", current: true })]);
    expect((await members(a))[0].devices).toBe(1);
    await call("/api/device/revoke", { id: devices[0].id }, { token: a });
    expect(await me({ cookie: other })).toBe(401);
  });
  test("웹 WebSocket은 쿠키와 같은 주소가 있어야 한다", async () => {
    const a = await leader(), c = await phone(a);
    expect((await socket({ cookie: c })).status).toBe(101);
    expect((await socket({ cookie: c, origin: "https://evil.example" })).status).toBe(403);
    expect((await socket({})).status).toBe(401);
  });
});

describe("끊기", () => {
  test("기기 하나만 끊는다", async () => {
    const a = await leader(), p1 = await phone(a, "아이폰"), p2 = await phone(a, "패드");
    const s1 = await socket({ cookie: p1 }), s2 = await socket({ cookie: p2 });
    const { devices } = (await call("/api/devices", undefined, { token: a })).body;
    expect(devices.map((d: any) => [d.label, d.current])).toEqual([["내 PC", true], ["아이폰", false], ["패드", false]]);
    expect((await call("/api/device/revoke", { id: devices[1].id }, { token: a })).status).toBe(200);
    expect([await me({ cookie: p1 }), await me({ cookie: p2 }), await me({ token: a })]).toEqual([401, 200, 200]);
    expect(await s1.closed).toBe(4003);
    expect(s2.ws!.readyState).toBe(WebSocket.OPEN);
  });
  test("남의 기기는 끊을 수 없다", async () => {
    const a = await leader(), b = await joined(a, "가람");
    const id = (await call("/api/devices", undefined, { token: a })).body.devices[0].id;
    expect((await call("/api/device/revoke", { id }, { token: b })).status).toBe(404);
    expect(await me({ token: a })).toBe(200);
  });
  test("로그아웃하면 이 기기만 끊긴다", async () => {
    const a = await leader(), p = await phone(a);
    const r = await cookieFrom("/api/logout", {}, { cookie: p });
    expect([r.status, r.cookie]).toEqual([200, ""]);
    expect(r.set).toContain("Max-Age=0");
    expect([await me({ cookie: p }), await me({ token: a })]).toEqual([401, 200]);
  });
});

describe("내보내기와 탈퇴", () => {
  test("내보내면 열린 화면까지 바로 끊긴다", async () => {
    const a = await leader(), b = await joined(a, "가람"), p = await phone(b);
    const open = [await socket({ ticket: await ticket(b) }), await socket({ cookie: p })], unused = await ticket(b), { code: c } = await code(b);
    expect((await call("/api/admin/remove", { id: await idOf(a, "가람") }, { token: a })).status).toBe(200);
    for (const s of open) expect(await s.closed).toBe(4003);
    expect([await me({ token: b }), await me({ cookie: p })]).toEqual([401, 401]);
    expect((await socket({ ticket: unused })).status).toBe(401);
    expect((await link(c)).status).toBe(410);
    expect((await members(a)).map((m) => m.name)).toEqual(["길드장"]);
  });
  test("관리자만 내보낼 수 있고 마지막 관리자는 내보낼 수 없다", async () => {
    const a = await leader(), b = await joined(a, "가람"), id = await idOf(a, "길드장");
    expect((await call("/api/admin/remove", { id }, { token: b })).status).toBe(403);
    expect((await call("/api/admin/remove", { id }, { token: a })).status).toBe(409);
    expect((await call("/api/admin/remove", { id: 999 }, { token: a })).status).toBe(404);
  });
  test("내보낸 사람이 다시 신청하면 새 회원이다", async () => {
    const a = await leader(); await joined(a, "가람");
    const old = await idOf(a, "가람");
    await call("/api/admin/remove", { id: old }, { token: a });
    await join("가람");
    expect((await members(a)).find((m) => m.name === "가람")).toMatchObject({ existing: false });
  });
  test("탈퇴하면 기록이 바로 사라진다", async () => {
    const a = await leader(), b = await joined(a, "가람"), p = await phone(b), s = await socket({ cookie: p }), id = await idOf(a, "가람");
    expect((await call("/api/leave", {}, { token: b })).status).toBe(200);
    expect(await s.closed).toBe(4003);
    expect(await sql("SELECT (SELECT count(*) FROM member WHERE id = ?1) + (SELECT count(*) FROM device WHERE member = ?1) + (SELECT count(*) FROM ticket WHERE member = ?1) AS n", id)).toEqual([{ n: 0 }]);
  });
  test("마지막 관리자는 탈퇴할 수 없다", async () => {
    const a = await leader(), b = await joined(a, "가람");
    expect((await call("/api/leave", {}, { token: a })).status).toBe(409);
    await call("/api/admin/role", { id: await idOf(a, "가람"), admin: true }, { token: a });
    expect((await call("/api/leave", {}, { token: a })).status).toBe(200);
    expect(await me({ token: b })).toBe(200);
  });
  test("대기 중에 신청을 취소할 수 있다", async () => {
    const a = await leader(), { token } = await join("가람");
    expect((await call("/api/leave", {}, { token })).status).toBe(200);
    expect(await members(a)).toHaveLength(1);
  });
});

describe("오래된 것 정리", () => {
  const names = async () => (await sql("SELECT name FROM member ORDER BY id")).map((r) => r.name);
  test("내보낸 기록은 30일 뒤 지운다", async () => {
    const a = await leader(); await joined(a, "가람");
    await call("/api/admin/remove", { id: await idOf(a, "가람") }, { token: a });
    after(30 * DAY - 1); expect(await sweep()).toBe(true);
    expect(await names()).toEqual(["길드장", "가람"]);
    after(31 * DAY); expect(await sweep()).toBe(true);
    expect(await names()).toEqual(["길드장"]);
  });
  test("답 없는 신청은 7일 뒤 지운다", async () => {
    await leader(); const { token } = await join("가람");
    after(7 * DAY - 1); await sweep();
    expect(await me({ token })).toBe(200);
    after(8 * DAY); await sweep();
    expect(await me({ token })).toBe(401);
    expect(await names()).toEqual(["길드장"]);
  });
  test("90일 안 쓴 기기는 401, 쓰면 늘어난다", async () => {
    const a = await leader(), p = await phone(a);
    after(60 * DAY); expect(await me({ token: a })).toBe(200);
    after(90 * DAY);
    expect([await me({ cookie: p }), await me({ token: a })]).toEqual([401, 200]);
    await sweep();
    expect(await sql("SELECT label FROM device")).toEqual([{ label: "내 PC" }]);
  });
  test("IP 기록은 하루 뒤 남지 않는다", async () => {
    await leader(); after(DAY + 1); await sweep();
    expect(await sql("SELECT * FROM attempt")).toEqual([]);
  });
});
