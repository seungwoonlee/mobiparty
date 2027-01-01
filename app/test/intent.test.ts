import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { board, call, connector, joined, leader, members, sql, tick } from "./helpers";

const T0 = Date.parse("2027-01-15T21:00:00+09:00"), ABYSS = "abyss-hard"; // 최소 105,000 권장 111,000 압도 127,000
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: T0 }); });
afterEach(async () => { vi.useRealTimers(); await reset(); });
const after = (ms: number) => vi.setSystemTime(T0 + ms);
/** 길드장 한 명과 접속한 길드원들 */
async function party(...jobs: [string, string, number?][]) {
  const admin = await leader(), out = [];
  for (const [name, job, cp] of jobs) {
    const token = name === "길드장" ? admin : await joined(admin, name);
    out.push({ token, c: await connector(token, { job, cp: cp ?? 200_000 }), b: await board(token) });
  }
  return { admin, p: out };
}

describe("갈래요", () => {
  test("최소 전투력 이상이면 들어가고, 모자라면 이유를 알려 준다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사", 105_000], ["가람", "궁수", 104_999]);
    expect(await x!.b.send({ type: "join", tier: ABYSS })).toBeUndefined();
    expect(await y!.b.send({ type: "join", tier: ABYSS })).toBeTruthy();
    expect(y!.b.names(ABYSS)).toEqual(["길드장"]);
    expect(x!.c.last("status").picks).toEqual(["시즌3 어비스 어려움"]);
    expect(await x!.b.send({ type: "cancel", tier: ABYSS })).toBeUndefined();
    expect(y!.b.names(ABYSS)).toEqual([]);
  });
  test("없는 곳과 깨진 요청", async () => {
    const { p: [x] } = await party(["길드장", "전사"]);
    expect(await x!.b.send({ type: "join", tier: "없음" })).toBeTruthy();
    for (const junk of ["{", "null", '{"type":"join"}', '{"type":"info"}']) await x!.b.send(junk);
    expect(x!.b.ws!.readyState).toBe(WebSocket.OPEN);
    expect(x!.b.state().lists.every((l: any) => !l.joined.length)).toBe(true);
  });
  test("현재 캐릭터가 못 가면 부캐로 들어간다", async () => {
    const { p: [x] } = await party(["길드장", "사제"]);
    await x!.c.info({ job: "궁수", cp: 1000 });
    await x!.b.send({ type: "join", tier: ABYSS });
    expect(x!.b.list(ABYSS).joined).toEqual([expect.objectContaining({ job: "사제" })]);
  });
  test("커넥터나 게임이 꺼져 있으면 누를 수 없다", async () => {
    const a = await leader(), b = await board(a);
    expect(await b.send({ type: "join", tier: ABYSS })).toMatch(/커넥터를 켜/);
    const c = await connector(a, {}); await c.send({ type: "game_off" });
    expect(await b.send({ type: "join", tier: ABYSS })).toMatch(/게임/);
  });
  test("정원이 차도, 여러 번 눌러도 막지 않는다", async () => {
    const { p } = await party(["길드장", "전사"], ["가", "사제"], ["나", "궁수"], ["다", "궁수"], ["라", "궁수"]);
    for (const x of p) expect(await x.b.send({ type: "join", tier: ABYSS })).toBeUndefined();
    await p[0]!.b.send({ type: "join", tier: ABYSS });
    await p[0]!.b.send({ type: "join", tier: "eirel-veryhard" });
    expect(p[0]!.b.names(ABYSS)).toEqual(["길드장", "가", "나", "다", "라"]);
    expect(p[0]!.b.names("eirel-veryhard")).toEqual(["길드장"]);
  });
  test("59초 뒤 다시 붙으면 남고 61초면 사라진다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "사제"]);
    await y!.b.send({ type: "join", tier: ABYSS });
    await y!.c.close(); after(59_000); await tick();
    expect(x!.b.names(ABYSS)).toEqual(["가람"]);
    const again = await connector(y!.token); after(120_000); await again.info({ job: "사제" });
    expect(x!.b.names(ABYSS)).toEqual(["가람"]);
    await again.close(); after(181_000); await tick();
    expect(x!.b.names(ABYSS)).toEqual([]);
    expect(await sql("SELECT * FROM intent")).toEqual([]);
  });
  test("게임만 끄면 인원에서 빠졌다가 다시 켜면 돌아온다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "사제"]);
    await y!.b.send({ type: "join", tier: ABYSS });
    await y!.c.send({ type: "game_off" });
    expect([x!.b.names(ABYSS), y!.b.state().me.picks]).toEqual([[], [ABYSS]]);
    await y!.c.info({ job: "사제" });
    expect(x!.b.names(ABYSS)).toEqual(["가람"]);
  });
  test("게임을 끄고 1분이 지나면 갈래요와 모집이 지워지고, 다시 켜도 돌아오지 않는다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "사제"]);
    await x!.b.send({ type: "join", tier: ABYSS });
    await y!.b.send({ type: "recruit", tier: ABYSS, floor: 111_000 });
    await y!.c.send({ type: "game_off" }); after(59_000); await tick();
    expect(y!.b.state().me.picks).toEqual([ABYSS]);
    await y!.c.send({ type: "game_off" }); // 같은 소식이 또 와도 시간을 새로 세지 않는다
    after(61_000); await tick();
    expect([y!.b.state().me.picks, y!.b.state().me.status, x!.b.list(ABYSS).recruit]).toEqual([[], "game_off", null]);
    await y!.c.info({ job: "사제" });
    expect(x!.b.names(ABYSS)).toEqual(["길드장"]);
    expect(await y!.b.send({ type: "join", tier: ABYSS })).toBeUndefined();
    after(200_000); await tick();
    expect(x!.b.names(ABYSS)).toEqual(["길드장", "가람"]);
  });
  test("게임을 1분 안에 다시 켜면 갈래요가 계속 남는다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "사제"]);
    await y!.b.send({ type: "join", tier: ABYSS });
    await y!.c.send({ type: "game_off" }); after(50_000); await y!.c.info({ job: "사제" });
    after(120_000); await tick();
    expect(x!.b.names(ABYSS)).toEqual(["가람"]);
  });
  test("그 던전의 이번 주 횟수를 다 쓰면 저절로 사라진다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "궁수"]);
    for (const t of [ABYSS, "eirel-veryhard", "kabrak-veryhard"]) { await x!.b.send({ type: "join", tier: t }); await y!.b.send({ type: "join", tier: t }); }
    await x!.c.info({ cleared: ["eirel"], raidLeft: 3 });
    expect(x!.b.state().me.picks.sort()).toEqual([ABYSS, "kabrak-veryhard"]);
    await x!.c.info({ raidLeft: 0 });
    expect(x!.b.state().me.picks).toEqual([ABYSS]);
    expect(x!.b.names("eirel-veryhard")).toEqual(["가람"]);
  });
  test("끝냈어요를 직접 켜고 끈다", async () => {
    const { p: [x] } = await party(["길드장", "전사"]), id = x!.b.state().me.chars[0].id;
    await x!.b.send({ type: "join", tier: "eirel-veryhard" });
    await x!.b.send({ type: "done", char: id, dungeon: "eirel", on: true });
    expect([x!.b.state().me.chars[0].done, x!.b.state().me.picks]).toEqual([["eirel"], []]);
    await x!.b.send({ type: "done", char: id, dungeon: "eirel", on: false });
    expect(x!.b.state().me.chars[0].done).toEqual([]);
    expect(await x!.b.send({ type: "done", char: id, dungeon: "없음", on: true })).toBeTruthy();
  });
});

describe("직접 모집", () => {
  test("모집자를 명단에 넣고 하한을 최소~압도로 맞춘다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "궁수", 115_000]);
    await x!.b.send({ type: "recruit", tier: ABYSS, floor: 1 });
    expect(y!.b.list(ABYSS)).toMatchObject({ recruit: { by: "길드장", floor: 105_000 }, joined: [{ name: "길드장" }] });
    await y!.b.send({ type: "join", tier: ABYSS });
    await x!.b.send({ type: "recruit", tier: ABYSS, floor: 9_999_999 });
    expect(y!.b.list(ABYSS).recruit.floor).toBe(127_000);
    expect(y!.b.names(ABYSS)).toEqual(["길드장", "가람"]);
  });
  test("하한에 못 미치면 새로 누를 수 없고, 남의 모집은 바꿀 수 없다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "궁수", 115_000]);
    await x!.b.send({ type: "recruit", tier: ABYSS, floor: 120_000 });
    expect(await y!.b.send({ type: "join", tier: ABYSS })).toMatch(/120,000/);
    expect(await y!.b.send({ type: "recruit", tier: ABYSS, floor: 105_000 })).toMatch(/이미/);
    expect(await x!.b.send({ type: "recruit", tier: ABYSS, floor: "많이" })).toBeTruthy();
    expect(x!.b.list(ABYSS).recruit.floor).toBe(120_000);
  });
  test("모집자가 나가면 모집만 끝나고 다른 사람은 남는다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "궁수"]);
    await x!.b.send({ type: "recruit", tier: ABYSS, floor: 111_000 });
    await y!.b.send({ type: "join", tier: ABYSS });
    await x!.c.close(); after(61_000); await tick();
    expect(y!.b.list(ABYSS)).toMatchObject({ recruit: null, joined: [{ name: "가람" }] });
  });
  test("모집 끝내기와 만들었어요는 관계있는 사람만", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "궁수"]);
    await x!.b.send({ type: "recruit", tier: ABYSS, floor: 111_000 });
    expect(await y!.b.send({ type: "stop", tier: ABYSS })).toBeTruthy();
    expect(await y!.b.send({ type: "made", tier: ABYSS })).toBeTruthy();
    expect(y!.b.list(ABYSS).recruit).not.toBeNull();
    await y!.b.send({ type: "join", tier: ABYSS });
    expect(await y!.b.send({ type: "stop", tier: ABYSS })).toBeUndefined();
    expect(y!.b.list(ABYSS)).toMatchObject({ recruit: null });
    expect(y!.b.names(ABYSS)).toHaveLength(2);
    expect(await y!.b.send({ type: "made", tier: ABYSS })).toBeUndefined();
    expect(x!.b.names(ABYSS)).toEqual([]);
  });
});

describe("서로 보이는 것", () => {
  test("가능한 조합과 조건에 맞는 인원", async () => {
    const { p } = await party(["길드장", "전사"], ["가", "사제"], ["나", "궁수"], ["다", "궁수"], ["라", "궁수", 106_000]);
    expect(p[0]!.b.list(ABYSS)).toMatchObject({ possible: true, mine: true, fit: 4 });
    expect(p[4]!.b.list(ABYSS)).toMatchObject({ possible: true, mine: false });
    await p[1]!.b.send({ type: "rest", on: true });
    expect(p[0]!.b.list(ABYSS)).toMatchObject({ possible: false, fit: 3 });
  });
  test("부르면 되는 사람은 빈 역할에 맞는 사람만", async () => {
    const { p } = await party(["길드장", "전사"], ["가람", "사제"], ["나래", "기사"]);
    await p[1]!.c.close(); await p[2]!.c.close(); after(61_000); await tick();
    expect(p[0]!.b.list(ABYSS).call).toEqual([]);
    await p[0]!.b.send({ type: "join", tier: ABYSS });
    expect(p[0]!.b.list(ABYSS).call).toEqual([{ name: "가람", job: "사제" }]);
  });
  test("다른 사람의 상태에 내 부캐와 주간 횟수가 없다", async () => {
    const { p: [x, y] } = await party(["길드장", "전사"], ["가람", "궁수"]);
    await y!.c.info({ job: "사제", cp: 187_654, raidLeft: 2, cleared: ["eirel"] });
    const alt = y!.b.state().me.chars.find((c: any) => c.job === "사제").id;
    await y!.b.send({ type: "name", char: alt, name: "비밀부캐" });
    await y!.c.info({ job: "궁수" });
    const seen = JSON.stringify(x!.b.state());
    expect(JSON.stringify(y!.b.state())).toContain("비밀부캐");
    for (const secret of ["비밀부캐", "187654"]) expect(seen).not.toContain(secret);
    expect(x!.b.state().me.chars.every((c: any) => c.member === x!.b.state().me.member)).toBe(true);
    expect(Object.keys(x!.b.state().online[1]).sort()).toEqual(["cp", "job", "member", "name", "off"]);
  });
  test("내보내면 명단과 모집에서 바로 사라진다", async () => {
    const { admin, p: [x, y] } = await party(["길드장", "전사"], ["가람", "궁수"]);
    await y!.b.send({ type: "recruit", tier: ABYSS, floor: 111_000 });
    await call("/api/admin/remove", { id: (await members(admin)).find((m) => m.name === "가람").id }, { token: admin });
    await vi.waitFor(() => expect(x!.b.list(ABYSS)).toMatchObject({ recruit: null, joined: [] }));
    expect(x!.b.state().online).toHaveLength(1);
    expect(await sql("SELECT (SELECT count(*) FROM intent) + (SELECT count(*) FROM recruit) AS n")).toEqual([{ n: 0 }]);
  });
});
