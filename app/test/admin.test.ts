import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { board, call, connector, join, joined, leader, sql } from "./helpers";

const T0 = Date.parse("2027-01-15T21:00:00+09:00"), ABYSS = "abyss-hard";
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: T0 }); });
afterEach(async () => { vi.useRealTimers(); await reset(); });
const HARD = { id: ABYSS, name: "시즌3 어비스", tier: "어려움", size: 4, kind: "abyss", min: 105_000, rec: 111_000, over: 127_000, resist: 3_200 };
const save = async (token: string, t: object) => (await call("/api/admin/tier", t, { token })).status;
const tier = (b: Awaited<ReturnType<typeof board>>, id: string) => b.state().tiers.find((t: any) => t.id === id);

describe("던전 표", () => {
  test("관리자만 고칠 수 있다", async () => {
    const a = await leader(), g = await joined(a, "가람");
    expect([await save(g, HARD), (await call("/api/admin/tier/remove", { id: ABYSS }, { token: g })).status]).toEqual([403, 403]);
    expect(await save(a, HARD)).toBe(200);
  });
  test("앞뒤가 맞는 값만 받는다", async () => {
    const a = await leader();
    for (const bad of [{ min: 0 }, { min: -1 }, { min: 112_000 }, { rec: 128_000 }, { min: "1" }, { over: 1.5 }, { over: 1e9 }, { size: 5 }, { size: "4" }, { kind: "x" }, { resist: -1 }, { name: " " }, { tier: "" }, { name: "가".repeat(21) }, { id: "없는곳" }])
      expect([bad, await save(a, { ...HARD, ...bad })]).toEqual([bad, 400]);
    expect(await save(a, { ...HARD, min: 111_000, over: 111_000 })).toBe(200);
  });
  test("고치면 접속한 사람의 화면이 바로 바뀐다", async () => {
    const a = await leader(), g = await joined(a, "가람"); await connector(g, {});
    const b = await board(g);
    await save(a, { ...HARD, min: 120_000, rec: 125_000 });
    await vi.waitFor(() => expect(tier(b, ABYSS)).toMatchObject({ min: 120_000, rec: 125_000, dungeon: "abyss" }));
  });
  test("새 난이도는 같은 던전에 묶이고 전투력 순으로 높낮이를 정한다", async () => {
    const a = await leader(), b = await board(a);
    const { id: _, ...row } = HARD;
    expect(await save(a, { ...row, tier: "매우 어려움", min: 130_000, rec: 135_000, over: 150_000 })).toBe(200);
    expect(await save(a, { ...row, name: "새 레이드", kind: "raid" })).toBe(200);
    await vi.waitFor(() => expect(b.state().tiers).toHaveLength(12));
    const abyss = b.state().tiers.filter((t: any) => t.dungeon === "abyss").sort((x: any, y: any) => x.order - y.order);
    expect(abyss.map((t: any) => t.tier)).toEqual(["입문", "어려움", "매우 어려움"]);
    expect(b.state().tiers.find((t: any) => t.name === "새 레이드").dungeon).not.toBe("abyss");
  });
  test("난이도를 지우면 갈래요와 모집도 사라지고 되살아나지 않는다", async () => {
    const a = await leader(); await connector(a, {});
    const b = await board(a);
    await b.send({ type: "recruit", tier: ABYSS, floor: 111_000 });
    expect((await call("/api/admin/tier/remove", { id: ABYSS }, { token: a })).status).toBe(200);
    await vi.waitFor(() => expect(tier(b, ABYSS)).toBeUndefined());
    expect(b.state().me.picks).toEqual([]);
    expect(await sql("SELECT (SELECT count(*) FROM intent) + (SELECT count(*) FROM recruit) + (SELECT count(*) FROM hold WHERE tier = 'abyss-hard') AS n")).toEqual([{ n: 0 }]);
    expect((await call("/api/admin/tier/remove", { id: ABYSS }, { token: a })).status).toBe(404);
  });
});

test("기다리는 신청 수는 관리자 화면에만 보인다", async () => {
  const a = await leader(), g = await joined(a, "가람"), x = await board(a), y = await board(g);
  await join("새사람");
  await vi.waitFor(() => expect(x.state().me.waiting).toBe(1));
  expect(y.state().me.waiting).toBe(0);
});
