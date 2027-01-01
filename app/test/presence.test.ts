import { env } from "cloudflare:workers";
import { evictDurableObject, reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { board, call, connector, INFO, joined, leader, members, sql, tick } from "./helpers";

const T0 = Date.parse("2027-01-15T21:00:00+09:00"); // 금요일
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: T0 }); });
afterEach(async () => { vi.useRealTimers(); await reset(); });
const after = (ms: number) => vi.setSystemTime(T0 + ms);
const online = (b: Awaited<ReturnType<typeof board>>) => b.state().online.map((p: any) => `${p.name} ${p.job}${p.off ? " 꺼짐" : ""}`);

describe("캐릭터 기억", () => {
  test("처음 보는 직업은 늘고, 다시 오면 값만 바뀌고 이름은 그대로", async () => {
    const a = await leader(), b = await board(a), c = await connector(a, { job: "전사" });
    expect(b.state().me.chars).toEqual([expect.objectContaining({ name: "", job: "전사", cp: 200_000 })]);
    const id = b.state().me.chars[0].id;
    expect(await b.send({ type: "name", char: id, name: " 가온 " })).toBeUndefined();
    await c.info({ job: "전사", cp: 210_000 });
    await c.info({ job: "사제" });
    expect(b.state().me.chars.map((x: any) => [x.name, x.job, x.cp])).toEqual([["가온", "전사", 210_000], ["", "사제", 200_000]]);
    expect(b.state().me.current).toBe(b.state().me.chars[1].id);
  });
  test("다른 서버의 같은 직업은 다른 캐릭터다", async () => {
    const a = await leader(), b = await board(a), c = await connector(a, {});
    await c.info({ realm: "류트" });
    expect(b.state().me.chars).toHaveLength(2);
  });
  test("이상한 값은 무시하고 연결은 유지한다", async () => {
    const a = await leader(), b = await board(a), c = await connector(a, {});
    for (const bad of [{ cp: -1 }, { cp: "많음" }, { cp: 1_000_000_000 }, { cp: null }, { resist: -5 }, { level: 1.5 }, { raidLeft: -1 }, { cleared: "x" }, { cleared: [1] }, { realm: 3 }])
      await c.send({ ...INFO, cp: 1234, ...bad });
    for (const junk of ["{깨짐", "null", "[]", "1", '{"type":"없음"}', "x".repeat(9000)]) await c.send(junk);
    expect(b.state().me.chars.map((x: any) => x.cp)).toEqual([200_000]);
    await c.info({ cp: 150_000 });
    expect(b.state().me.chars[0].cp).toBe(150_000);
  });
  test("캐릭터 선택 화면이면 캐릭터를 만들지 않고 게임 꺼짐으로 본다", async () => {
    const a = await leader(), b = await board(a), c = await connector(a, {});
    await c.info({ job: "" });
    expect([b.state().me.chars.length, online(b)]).toEqual([1, ["길드장 전사 꺼짐"]]);
    await c.info();
    expect(online(b)).toEqual(["길드장 전사"]);
    await c.info({ job: "궁수", level: 0 });
    expect([b.state().me.chars.length, b.state().me.status]).toEqual([1, "game_off"]);
  });
  test("끝낸 던전은 이번 주 동안 쌓이고, 횟수를 못 읽으면 앞의 값을 쓴다", async () => {
    const a = await leader(), b = await board(a), c = await connector(a, { cleared: ["eirel"], raidLeft: 3 });
    await c.info({ cleared: ["kabrak", "없는곳"], raidLeft: null as any });
    expect(b.state().me.chars[0]).toMatchObject({ done: ["eirel", "kabrak"], raidLeft: 3 });
    after(4 * 86_400_000); // 다음 주 화요일
    await c.info({ cleared: [], raidLeft: null as any });
    expect(b.state().me.chars[0]).toMatchObject({ done: [], raidLeft: null });
  });
  test("이름 적기와 지우기는 내 캐릭터만", async () => {
    const a = await leader(), g = await joined(a, "가람"), mine = await connector(a, {}), his = await connector(g, { job: "사제" });
    const b = await board(a), h = await board(g), id = h.state().me.chars[0].id;
    expect(await b.send({ type: "name", char: id, name: "빼앗기" })).toBeTruthy();
    expect(await b.send({ type: "forget", char: id })).toBeTruthy();
    expect(h.state().me.chars[0].name).toBe("");
    expect(await h.send({ type: "forget", char: id })).toMatch(/접속 중/);
    await his.info({ job: "궁수" });
    expect(await h.send({ type: "forget", char: id })).toBeUndefined();
    expect(h.state().me.chars.map((c: any) => c.job)).toEqual(["궁수"]);
    void mine;
  });
  test("내보내거나 탈퇴하면 캐릭터와 접속 기록이 남지 않는다", async () => {
    const a = await leader(), g = await joined(a, "가람"), n = await joined(a, "나래"), b = await board(a);
    await connector(g, {}); await connector(n, {});
    await call("/api/admin/remove", { id: (await members(a)).find((m) => m.name === "가람").id }, { token: a });
    await call("/api/leave", {}, { token: n });
    await vi.waitFor(() => expect(online(b)).toEqual([]));
    expect(await sql("SELECT (SELECT count(*) FROM char) + (SELECT count(*) FROM presence) AS n")).toEqual([{ n: 0 }]);
  });
});

describe("접속 상태", () => {
  test("웹 화면만 열면 접속자가 아니다", async () => {
    const a = await leader(), b = await board(a);
    expect([online(b), b.state().me.status]).toEqual([[], "offline"]);
  });
  test("끊기고 60초까지는 접속한 것으로 본다", async () => {
    const a = await leader(), g = await joined(a, "가람"), b = await board(a), c = await connector(g, {});
    await c.close();
    after(59_000); await tick();
    expect(online(b)).toEqual(["가람 전사"]);
    after(61_000); await tick();
    expect(online(b)).toEqual([]);
  });
  test("60초 안에 다시 붙으면 이어진다", async () => {
    const a = await leader(), g = await joined(a, "가람"), b = await board(a), c = await connector(g, {});
    await c.close(); after(50_000); await connector(g);
    after(200_000); await tick();
    expect(online(b)).toEqual(["가람 전사"]);
  });
  test("PC 두 대 가운데 하나가 끊겨도 접속 중이다", async () => {
    const a = await leader(), b = await board(a), one = await connector(a, {}), two = await connector(a, { job: "사제" });
    await two.close(); after(61_000); await tick();
    expect(online(b)).toEqual(["길드장 전사"]);
    await one.close(); after(130_000); await tick();
    expect(online(b)).toEqual([]);
  });
  test("서버가 다시 켜지며 끊긴 사람도 60초 뒤 빠진다", async () => {
    const a = await leader(), c = await connector(a, {});
    await evictDurableObject(env.GUILD.get(env.GUILD.idFromName("guild")), { webSockets: "close" });
    void c; const b = await board(a);
    expect(online(b)).toEqual(["길드장 전사"]);
    after(61_000); await tick();
    expect(online(b)).toEqual([]);
  });
  test("서버가 쉬었다 깨어나도 접속과 연결이 그대로다", async () => {
    const a = await leader(), b = await board(a), c = await connector(a, {});
    await evictDurableObject(env.GUILD.get(env.GUILD.idFromName("guild")));
    await c.info({ cp: 123_456 });
    expect(b.state().online).toEqual([expect.objectContaining({ cp: 123_456 })]);
  });
  test("소식이 오래 끊긴 커넥터는 끊긴 것으로 본다", async () => {
    const a = await leader(), b = await board(a); await connector(a, {});
    after(10 * 60_000); await tick();
    after(12 * 60_000); await tick();
    expect(online(b)).toEqual([]);
  });
});

describe("오늘은 쉬기", () => {
  test("어디서 켜도 양쪽에 반영되고 다음 날 06:00에 풀린다", async () => {
    const a = await leader(), b = await board(a), c = await connector(a, {});
    expect(c.last("status")).toEqual({ type: "status", character: "길드장", picks: [], rest: false });
    await c.send({ type: "rest", on: true });
    expect([b.state().me.rest, c.last("status").rest]).toEqual([true, true]);
    await b.send({ type: "rest", on: false });
    expect([b.state().me.rest, c.last("status").rest]).toEqual([false, false]);
    await b.send({ type: "rest", on: true });
    const six = Date.parse("2027-01-16T06:00:00+09:00");
    vi.setSystemTime(six - 1000); await c.info();
    expect(b.state().me.rest).toBe(true);
    vi.setSystemTime(six); await c.info({ cp: 1 });
    expect(b.state().me.rest).toBe(false);
  });
});
