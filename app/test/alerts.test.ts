import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { combos, decide, wake, type Log, type World } from "../src/alerts";
import { CATALOG } from "../src/catalog";
import { roleOf, seats, type Char } from "../src/rules";
import { board, connector, joined, leader, sql, tick } from "./helpers";

const T0 = Date.parse("2027-01-15T21:00:00+09:00"), MIN = 60_000, HOUR = 60 * MIN;
let ids = 0;
const char = (member: number, job: string, o: Partial<Char> = {}): Char => ({ id: ++ids, member, name: `${member}번`, realm: "알리사", job, level: 100, cp: 200_000, resist: 9_000, raidLeft: 0, abyssLeft: 3, done: [], seenAt: T0, ...o });
type P = [job: string, o?: Partial<Char> & { quiet?: boolean; rest?: boolean }];
/** 1번부터 차례로 접속한 사람들. joined는 난이도별로 누른 사람 번호 */
function world(people: P[], lists: Record<string, number[]> = {}, floors: Record<string, number> = {}): World {
  const guests = people.map(([job, { quiet = false, rest = false, ...o } = {}], i) => { const c = char(i + 1, job, o); return { member: i + 1, name: `${i + 1}번`, current: c.id, rest, quiet: quiet || rest, chars: [c] }; });
  const w: World = { tiers: CATALOG, guests, holds: [], lists: new Map(CATALOG.map((t) => { const j = (lists[t.id] ?? []).map((m) => guests[m - 1]!.chars[0]!); return [t.id, { floor: floors[t.id] ?? t.rec, joined: j, missing: seats(t, j).missing }]; })) };
  w.holds = combos(w, T0).map((c) => ({ ...c, since: T0 }));
  return w;
}
const FOUR: P[] = [["전사"], ["사제"], ["궁수"], ["궁수"]];
const who = (a: { member: number }[]) => a.map((x) => x.member);
const ABYSS = "abyss-hard";

describe("갈 수 있는 조합", () => {
  test("59초면 없고 60초면 갈 수 있는 사람 모두에게", () => {
    const w = world([...FOUR, ["궁수", { cp: 80_000 }]]);
    expect(decide(w, [], T0 + 59_000)).toEqual([]);
    const got = decide(w, [], T0 + 60_000);
    expect(who(got)).toEqual([1, 2, 3, 4]);
    expect(got[0]).toEqual({ member: 1, kind: "combo", tiers: [ABYSS], title: "시즌3 어비스 어려움", body: "시즌3 어비스에 갈 수 있는 4명이 접속해 있어요. 같이 갈래요?" });
  });
  test("여러 던전은 하나로 묶고, 난이도는 가장 높은 것만", () => {
    const got = decide(world(FOUR.map(([j]): P => [j, { raidLeft: 2, done: ["scars"] }])), [], T0 + MIN);
    expect(who(got)).toEqual([1, 2, 3, 4]);
    expect(got[0]!.tiers.slice().sort()).toEqual([ABYSS, "crateya-hard", "eirel-veryhard"]);
    expect([got[0]!.title, got[0]!.body]).toEqual(["지금 갈 수 있는 곳", "크라테야, 시즌3 어비스, 에이렐에 갈 수 있는 사람들이 접속해 있어요. 같이 갈래요?"]);
  });
  test("사람마다 갈 수 있는 가장 높은 난이도를 알린다", () => {
    const got = decide(world([["전사"], ["사제"], ["궁수"], ["궁수"], ["궁수", { cp: 95_000, resist: 2_600 }]]), [], T0 + MIN);
    expect(got.map((a) => a.tiers)).toEqual([[ABYSS], [ABYSS], [ABYSS], [ABYSS], ["abyss-intro"]]);
  });
  test("한 사람에게 한 시간에 한 번, 같은 던전은 하루 한 번", () => {
    const w = world(FOUR), other: Log = [{ member: 1, kind: "combo", tier: "eirel-hard", at: T0 }], same: Log = [{ member: 1, kind: "combo", tier: "abyss-intro", at: T0 }];
    expect(who(decide(w, other, T0 + 59 * MIN))).toEqual([2, 3, 4]);
    expect(who(decide(w, other, T0 + HOUR))).toEqual([1, 2, 3, 4]);
    expect(who(decide(w, same, T0 + 23 * HOUR))).toEqual([2, 3, 4]);
    expect(who(decide(w, same, T0 + 24 * HOUR))).toEqual([1, 2, 3, 4]);
  });
  test("이미 누른 사람은 빼고, 1명 남았거나 다 모인 곳은 조합으로 알리지 않는다", () => {
    expect(who(decide(world(FOUR, { [ABYSS]: [1] }), [], T0 + MIN))).toEqual([2, 3, 4]);
    const w = world([...FOUR, ["궁수"]], { [ABYSS]: [1, 2, 3] });
    expect(decide(w, [], T0 + MIN).map((a) => [a.member, a.kind])).toEqual([[4, "one"], [5, "one"]]);
  });
});

describe("1명만 더", () => {
  const three: P[] = [["전사"], ["궁수"], ["궁수"]];
  test("그 자리에 맞는 사람만, 이미 누른 사람은 빼고", () => {
    const got = decide(world([...three, ["힐러"], ["사제", { cp: 110_000 }], ["수도사"], ["궁수"]], { [ABYSS]: [1, 2, 3] }), [], T0);
    expect(who(got)).toEqual([4, 6]);
    expect(got[0]).toEqual({ member: 4, kind: "one", tiers: [ABYSS], title: "시즌3 어비스 어려움", body: "시즌3 어비스에 3명 모였어요. 힐러를 기다리고 있어요" });
  });
  test("모집 하한을 낮추면 낮춘 사람도 받는다", () => {
    const w = world([...three, ["사제", { cp: 106_000 }]], { [ABYSS]: [1, 2, 3] }, { [ABYSS]: 105_000 });
    expect(who(decide(w, [], T0))).toEqual([4]);
  });
  test("아무나 자리면 한 명을 기다린다고 적는다", () => {
    const p: P[] = Array.from({ length: 8 }, (_, i): P => [["전사", "사제"][i] ?? "궁수", { raidLeft: 1, done: ["eirel", "crateya", "scars"] }]);
    const got = decide(world(p, { "kabrak-hard": [1, 2, 3, 4, 5, 6, 7] }), [], T0);
    expect(got).toEqual([expect.objectContaining({ member: 8, kind: "one", body: "카브락에 7명 모였어요. 한 명을 기다리고 있어요" })]);
  });
  test("30분에 한 번", () => {
    const w = world([...three, ["사제"]], { [ABYSS]: [1, 2, 3] }), log: Log = [{ member: 4, kind: "one", tier: "eirel-hard", at: T0 }];
    expect(decide(w, log, T0 + 30 * MIN - 1).filter((a) => a.kind === "one")).toEqual([]);
    expect(who(decide(w, log, T0 + 30 * MIN).filter((a) => a.kind === "one"))).toEqual([4]);
  });
});

describe("다 모임과 조용한 사람", () => {
  test("명단의 모두에게 똑같이 한 번", () => {
    const w = world([...FOUR, ["궁수"]], { [ABYSS]: [1, 2, 3, 4, 5] }), got = decide(w, [], T0);
    expect(who(got)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(got.map((a) => a.title + a.body))).toEqual(new Set(["시즌3 어비스 어려움시즌3 어비스에 4명 다 모였어요. 게임에서 만나요"]));
    expect(decide(w, got.map((a) => ({ member: a.member, kind: a.kind, tier: ABYSS, at: T0 })), T0 + MIN)).toEqual([]);
  });
  test("쉬는 사람은 세지 않고, 던전 안인 사람은 세되 보내지 않는다", () => {
    expect(decide(world([["전사", { rest: true }], ...FOUR.slice(1)]), [], T0 + MIN)).toEqual([]);
    expect(who(decide(world([["전사", { quiet: true }], ...FOUR.slice(1)]), [], T0 + MIN))).toEqual([2, 3, 4]);
    expect(who(decide(world([["전사", { rest: true }], ...FOUR.slice(1)], { [ABYSS]: [1, 2, 3, 4] }), [], T0))).toEqual([2, 3, 4]);
  });
  test("다음에 살필 시각", () => {
    const w = world(FOUR);
    expect(wake(w, [], T0)).toBe(T0 + MIN);
    expect(wake(w, [{ member: 1, kind: "combo", tier: ABYSS, at: T0 + MIN }], T0 + MIN)).toBe(T0 + MIN + HOUR);
    expect(wake(world([]), [], T0)).toBe(Infinity);
  });
  test("역할 이름", () => { expect(["전사", "사제", "궁수"].map(roleOf)).toEqual(["탱", "힐", "딜"]); });
});

describe("서버에서", () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: T0 }); });
  afterEach(async () => { vi.useRealTimers(); await reset(); });
  const at = async (ms: number) => { vi.setSystemTime(T0 + ms); await tick(); };
  const ONLY = { raidLeft: 0 };
  async function four() {
    const a = await leader(), tokens = [a, await joined(a, "가"), await joined(a, "나"), await joined(a, "다")], jobs = ["전사", "사제", "궁수", "궁수"];
    return Promise.all(tokens.map(async (token, i) => ({ token, job: jobs[i]!, c: await connector(token, { ...ONLY, job: jobs[i] }) })));
  }
  test("조합이 60초 이어지면 PC로 한 번, 끊겼다 이어져도 다시 가지 않는다", async () => {
    const p = await four();
    await at(59_000); expect(p[0]!.c.all("alert")).toEqual([]);
    await at(60_000);
    for (const x of p) expect(x.c.all("alert")).toEqual([{ type: "alert", title: "시즌3 어비스 어려움", body: "시즌3 어비스에 갈 수 있는 4명이 접속해 있어요. 같이 갈래요?", tier: ABYSS }]);
    await p[3]!.c.close(); await at(70_000);
    const again = await connector(p[3]!.token, { ...ONLY, job: "궁수" });
    await at(3 * 60_000); await at(2 * HOUR);
    expect(again.all("alert")).toEqual([]);
  });
  test("조합이 깨지면 60초를 처음부터 다시 잰다", async () => {
    const p = await four();
    vi.setSystemTime(T0 + 30_000); await p[1]!.c.send({ type: "game_off" });
    vi.setSystemTime(T0 + 40_000); await p[1]!.c.info({ ...ONLY, job: "사제" });
    await at(60_000); expect(p[0]!.c.all("alert")).toEqual([]);
    await at(100_000); expect(p[0]!.c.all("alert")).toHaveLength(1);
  });
  test("던전에서 나온 뒤 여전히 맞으면 보낸다", async () => {
    const p = await four();
    await p[2]!.c.info({ ...ONLY, job: "궁수", busy: true });
    await at(60_000);
    expect(p.map((x) => x.c.all("alert").length)).toEqual([1, 1, 0, 1]);
    vi.setSystemTime(T0 + 5 * MIN); await p[2]!.c.info({ ...ONLY, job: "궁수", busy: false });
    expect(p[2]!.c.all("alert")).toHaveLength(1);
  });
  test("다 모이면 모두에게, 만들었어요 뒤 다시 모이면 다시 한 번", async () => {
    const p = await four(), b = await Promise.all(p.map((x) => board(x.token))), full = () => p.map((x) => x.c.all("alert").filter((m) => m.body.includes("다 모였어요")).length);
    for (const x of b) await x.send({ type: "join", tier: ABYSS });
    expect(full()).toEqual([1, 1, 1, 1]);
    await b[3]!.send({ type: "cancel", tier: ABYSS }); await b[3]!.send({ type: "join", tier: ABYSS });
    expect(full()).toEqual([1, 1, 1, 1]);
    await b[0]!.send({ type: "made", tier: ABYSS });
    for (const x of b) await x.send({ type: "join", tier: ABYSS });
    expect(full()).toEqual([2, 2, 2, 2]);
  });
  test("내보낸 사람의 알림 기록은 남지 않는다", async () => {
    const p = await four(); await at(60_000);
    await (await import("./helpers")).call("/api/leave", {}, { token: p[1]!.token });
    expect(await sql("SELECT member FROM alert_log ORDER BY member")).toEqual([{ member: 1 }, { member: 3 }, { member: 4 }]);
    expect(await sql("SELECT * FROM hold")).toEqual([]);
  });
});
