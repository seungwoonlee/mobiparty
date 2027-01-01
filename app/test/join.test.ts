import { exports } from "cloudflare:workers";
import { reset } from "cloudflare:test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { approve, call, join, leader, members, ORIGIN, sql } from "./helpers";

afterEach(async () => { vi.useRealTimers(); await reset(); });
const ask = (over: object = {}, ip?: string) => call("/api/join", { invite: "test-invite", name: "가람", label: "내 PC", ...over }, { ip });

describe("가입 신청", () => {
  test("초대코드와 이름 확인", async () => {
    expect((await ask({ invite: "틀림" }, "1")).status).toBe(403);
    expect((await ask({ invite: undefined }, "2")).status).toBe(403);
    for (const name of ["", "   ", "가".repeat(13), 5, null]) expect((await ask({ name })).status, String(name)).toBe(400);
    expect((await ask({ name: "가".repeat(12) })).status).toBe(200);
  });
  test("형식이 깨졌거나 너무 큰 요청", async () => {
    expect((await call("/api/join", "{깨짐")).status).toBe(400);
    expect((await call("/api/join", "null")).status).toBe(400);
    expect((await ask({ label: "가".repeat(20_000) })).status).toBe(413);
  });
  test("승인 전에는 내 상태만 볼 수 있다", async () => {
    const { token, code } = await join(" 가람 ");
    expect(code).toMatch(/^\d{4}$/);
    expect((await call("/api/me", undefined, { token })).body).toEqual({ state: "pending", name: "가람", admin: false, code });
    expect((await call("/api/admin/members", undefined, { token })).status).toBe(403);
  });
  test("인증이 없거나 틀리면 401", async () => {
    expect((await call("/api/me")).status).toBe(401);
    expect((await call("/api/me", undefined, { token: "없는값" })).status).toBe(401);
    expect((await call("/api/admin/members")).status).toBe(401);
  });
  test("같은 IP는 한 시간에 5번까지", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
    for (let i = 0; i < 5; i++) expect((await ask({ name: `이름${i}` }, "9")).status).toBe(200);
    expect((await ask({ name: "여섯째" }, "9")).status).toBe(429);
    expect((await ask({ name: "다른곳" }, "10")).status).toBe(200);
    vi.setSystemTime(1_800_000_000_000 + 3_600_001);
    expect((await ask({ name: "여섯째" }, "9")).status).toBe(200);
  });
  test("틀린 초대코드도 횟수에 센다", async () => {
    for (let i = 0; i < 5; i++) expect((await ask({ invite: "틀림" }, "11")).status).toBe(403);
    expect((await ask({}, "11")).status).toBe(429);
  });
  test("대기 신청은 30개까지", async () => {
    for (let i = 0; i < 30; i++) expect((await ask({ name: `이름${i}` }, `30-${i}`)).status).toBe(200);
    expect((await ask({ name: "더" }, "31")).status).toBe(429);
  });
  test("토큰은 원래 값으로 저장하지 않는다", async () => {
    const { token } = await join("가람");
    const rows = JSON.stringify(await sql("SELECT * FROM device"));
    expect(rows).toContain("내 PC");
    expect(rows).not.toContain(token);
  });
});

describe("길드장 등록", () => {
  test("코드가 틀리면 403, 두 번째부터 409", async () => {
    const { token } = await join("길드장"), { token: other } = await join("가람");
    expect((await call("/api/admin/claim", { code: "틀림" }, { token })).status).toBe(403);
    expect((await call("/api/admin/claim", { code: "test-admin-code" })).status).toBe(401);
    expect((await call("/api/admin/claim", { code: "test-admin-code" }, { token })).status).toBe(200);
    expect((await call("/api/me", undefined, { token })).body).toMatchObject({ state: "active", admin: true });
    expect((await call("/api/admin/claim", { code: "test-admin-code" }, { token: other })).status).toBe(409);
  });
  test("관리자 코드도 같은 IP에서 한 시간에 5번까지", async () => {
    const { token } = await join("길드장");
    for (let i = 0; i < 5; i++) expect((await call("/api/admin/claim", { code: "틀림" }, { token })).status).toBe(403);
    expect((await call("/api/admin/claim", { code: "test-admin-code" }, { token })).status).toBe(429);
  });
});

describe("승인", () => {
  test("승인하면 같은 토큰으로 들어온다", async () => {
    const admin = await leader(), { token, code } = await join("가람", { info: { realm: "알리사", job: "궁수", level: 90, cp: 121_573, secret: "x" } });
    const row = (await members(admin)).find((m) => m.name === "가람");
    expect(row).toMatchObject({ state: "pending", code, existing: false, info: { realm: "알리사", job: "궁수", level: 90, cp: 121_573 } });
    expect(row.info).not.toHaveProperty("secret");
    expect((await approve(admin, "가람")).status).toBe(200);
    expect((await call("/api/me", undefined, { token })).body).toEqual({ state: "active", name: "가람", admin: false });
    expect((await call("/api/admin/members", undefined, { token })).status).toBe(403);
  });
  test("이미 있는 이름이면 그 회원의 기기로 붙는다", async () => {
    const admin = await leader(), a = await join("가람");
    await approve(admin, "가람");
    const b = await join("가람");
    expect((await members(admin)).find((m) => m.state === "pending")).toMatchObject({ existing: true });
    expect((await approve(admin, "가람")).status).toBe(200);
    expect((await members(admin)).filter((m) => m.name === "가람")).toEqual([expect.objectContaining({ state: "active", devices: 2 })]);
    for (const { token } of [a, b]) expect((await call("/api/me", undefined, { token })).body.state).toBe("active");
  });
  test("목록을 본 뒤 같은 이름이 승인됐으면 모르고 합치지 않는다", async () => {
    const admin = await leader(), { token } = await join("가람");
    await join("가람");
    const [x, y] = (await members(admin)).filter((m) => m.state === "pending");
    expect((await call("/api/admin/approve", { id: x.id, existing: false }, { token: admin })).status).toBe(200);
    expect((await call("/api/admin/approve", { id: y.id, existing: false }, { token: admin })).status).toBe(409);
    expect((await call("/api/me", undefined, { token })).body.state).toBe("active");
  });
  test("거절하면 신청과 인증이 사라진다", async () => {
    const admin = await leader(), { token } = await join("가람");
    const m = (await members(admin)).find((x) => x.name === "가람");
    expect((await call("/api/admin/reject", { id: m.id }, { token: admin })).status).toBe(200);
    expect((await call("/api/me", undefined, { token })).status).toBe(401);
    expect((await call("/api/admin/reject", { id: m.id }, { token: admin })).status).toBe(404);
  });
  test("승인된 회원은 거절로 지울 수 없다", async () => {
    const admin = await leader(), { token } = await join("가람");
    await approve(admin, "가람");
    const m = (await members(admin)).find((x) => x.name === "가람");
    expect((await call("/api/admin/reject", { id: m.id }, { token: admin })).status).toBe(404);
    expect((await call("/api/me", undefined, { token })).status).toBe(200);
  });
  test("부관리자를 두고 내릴 수 있지만 마지막 관리자는 못 내린다", async () => {
    const admin = await leader(), { token } = await join("가람");
    await approve(admin, "가람");
    const id = async (n: string) => (await members(admin)).find((m) => m.name === n).id;
    const role = async (n: string, on: boolean) => (await call("/api/admin/role", { id: await id(n), admin: on }, { token: admin })).status;
    expect(await role("길드장", false)).toBe(409);
    expect(await role("가람", true)).toBe(200);
    expect((await call("/api/admin/members", undefined, { token })).status).toBe(200);
    expect(await role("가람", false)).toBe(200);
    expect((await call("/api/admin/members", undefined, { token })).status).toBe(403);
  });
  test("대기 중인 사람은 관리자로 만들 수 없다", async () => {
    const admin = await leader(); await join("가람");
    const m = (await members(admin)).find((x) => x.name === "가람");
    expect((await call("/api/admin/role", { id: m.id, admin: true }, { token: admin })).status).toBe(404);
  });
});

describe("쿠키 인증", () => {
  test("쓰기는 같은 주소에서 온 것만 받는다", async () => {
    const token = await leader();
    await sql("UPDATE device SET kind = 'web'");
    const role = (origin?: string) => call("/api/admin/reject", { id: 999 }, { cookie: token, origin });
    expect((await call("/api/me", undefined, { cookie: token })).status).toBe(200);
    expect((await role()).status).toBe(403);
    expect((await role("https://evil.example")).status).toBe(403);
    expect((await role(ORIGIN)).status).toBe(404);
  });
  test("커넥터 인증은 쿠키로 쓸 수 없고 웹 인증은 Bearer로 쓸 수 없다", async () => {
    const token = await leader();
    expect((await call("/api/me", undefined, { cookie: token })).status).toBe(401);
    await sql("UPDATE device SET kind = 'web'");
    expect((await call("/api/me", undefined, { token })).status).toBe(401);
  });
});

test("없는 주소와 틀린 방식", async () => {
  expect((await call("/api/nothing")).status).toBe(404);
  expect((await call("/api/join")).status).toBe(404);
});

describe("커넥터 출처", () => {
  const raw = (path: string, origin: string, method = "GET", headers: Record<string, string> = {}) => exports.default.fetch(ORIGIN + path, { method, headers: { origin, ...headers } });
  test("커넥터 창에서 온 요청은 받고 미리 묻는 요청에 답한다", async () => {
    const a = await leader(), T = "http://tauri.localhost";
    const pre = await raw("/api/me", T, "OPTIONS", { "access-control-request-headers": "authorization" });
    expect([pre.status, pre.headers.get("access-control-allow-origin"), pre.headers.get("access-control-allow-headers")]).toEqual([204, T, "authorization, content-type"]);
    const r = await raw("/api/me", T, "GET", { authorization: `Bearer ${a}` });
    expect([r.status, r.headers.get("access-control-allow-origin"), r.headers.get("access-control-allow-credentials")]).toEqual([200, T, null]);
  });
  test("다른 사이트에서 온 요청은 인증이 있어도 거절한다", async () => {
    const a = await leader();
    for (const o of ["https://evil.test", "https://tauri.localhost", "http://tauri.localhost.evil.test", "null"]) {
      const r = await raw("/api/me", o, "GET", { authorization: `Bearer ${a}` });
      expect([o, r.status, r.headers.get("access-control-allow-origin")]).toEqual([o, 403, null]);
    }
  });
});
