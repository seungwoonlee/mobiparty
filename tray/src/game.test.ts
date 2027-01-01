// node --test src/game.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { start, step, tooltip, type Reads } from "./game.ts";

const info = (cp: number, more = {}) => ({ RealmName: "아이라", Level: 100, EnabledCombatJobDisplayName: "전사", CombatScore: { Value: cp }, ArcaneResistance: { Value: 6822 }, ...more });
const growth = (raid: number, abyss = 3) => ({ Contents: [{ Target: "레이드", RemainingCount: raid }, { Target: "어비스", RemainingCount: abyss }] });
const quest = (...t: string[]) => t.map((QuestTitle) => ({ QuestTitle }));
const out = { Dungeon: { State: "NotInDungeon" } };
function play(...rs: Partial<Reads>[]) { let s = start(); return rs.map((r) => { const x = step(s, { info: info(121573), activity: out, growth: growth(4), quests: [], ...r }); s = x.seen; return { ...x.msg, done: [...s.cleared] }; }); }

test("에이렐 기록 그대로: 안에 있으면 바쁨, 횟수가 줄면 끝낸 것", () => {
  const r = play({}, { quests: quest("<color=orange>에이렐</color> 클리어") }, { quests: [] , growth: growth(3) }, { quests: quest("<color=orange>에이렐</color> 토벌 완료"), growth: growth(3) });
  assert.deepEqual(r.map((m) => m.busy), [false, true, false, false]);
  assert.deepEqual(r.map((m) => m.cleared), [[], [], ["eirel"], ["eirel"]]);
  assert.equal(r[2]!.raidLeft, 3);
});
test("어느 레이드인지 모르면 횟수만 바뀐다", () => assert.deepEqual(play({}, { growth: growth(3) })[1]!.cleared, []));
test("중간에 포기하면 끝낸 것이 아니다", () => assert.deepEqual(play({}, { quests: quest("에이렐 클리어") }, {}, {}).at(-1)!.cleared, []));
test("적월의 스카스도 알아본다", () => assert.deepEqual(play({ quests: quest("<color=orange>적월의 스카스</color> 토벌 완료") })[0]!.cleared, ["scars"]));
test("다른 퀘스트 제목은 레이드로 보지 않는다", () => assert.equal(play({ quests: quest("요일 던전 소탕", "에이렐의 편지") })[0]!.busy, false));
test("전투력은 두 번 연속 같을 때만 바뀐다", () => assert.deepEqual(play({}, { info: info(119009) }, {}, { info: info(130000) }, { info: info(130000) }).map((m) => m.cp), [121573, 121573, 121573, 121573, 130000]));
test("캐릭터를 바꾸면 새로 시작한다", () => {
  const r = play({ quests: quest("에이렐 클리어") }, { info: info(90000, { EnabledCombatJobDisplayName: "사제" }), growth: growth(3) });
  assert.deepEqual([r[1]!.cp, r[1]!.cleared], [90000, []]);
});
test("던전 안이면 바쁨, 끝난 던전에 서 있으면 아님", () => assert.deepEqual(play({ activity: { Dungeon: { State: "InProgress" } } }, { activity: { Dungeon: { State: "Cleared" } } }, { activity: undefined }).map((m) => m.busy), [true, false, false]));
test("횟수를 못 읽으면 모름으로 보낸다", () => assert.deepEqual(play({ growth: undefined }).map((m) => [m.raidLeft, m.abyssLeft]), [[null, null]]));
test("값이 이상하면 보내지 않는다", () => { for (const i of [null, {}, info(NaN), { RealmName: "아이라" }]) assert.equal(step(start(), { info: i, activity: out, growth: growth(4), quests: [] }).msg, null); });
test("캐릭터 선택 화면은 빈 직업으로 그대로 보낸다", () => assert.equal(step(start(), { info: info(0, { EnabledCombatJobDisplayName: "", Level: 0 }), activity: out, growth: undefined, quests: undefined }).msg!.job, ""));
test("트레이 글은 120자 안이고 누른 곳부터 줄인다", () => {
  const t = tooltip("연결됨", { character: "가온", picks: Array(12).fill("시즌3 어비스 매우 어려움"), rest: false }, { job: "전사", cp: 121573, resist: 6822 });
  assert.ok(t.length <= 120 && t.includes("121,573") && t.includes("6,822") && t.includes("외 "), t);
  assert.match(tooltip("연결 안 됨", null, null), /연결 안 됨/);
});
