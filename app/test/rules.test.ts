import { describe, expect, test } from "vitest";
import { CATALOG } from "../src/catalog";
import { bestTier, canEnter, pickChar, possible, roleOf, seats, weekStart, type Char } from "../src/rules";

const tier = (id: string) => CATALOG.find((t) => t.id === id)!;
const ABYSS = tier("abyss-hard"), EIREL = tier("eirel-veryhard"), KABRAK = tier("kabrak-veryhard");
const NOW = Date.parse("2027-01-01T21:00:00+09:00"); // 금요일

let n = 0;
const ch = (job: string, over: Partial<Char> = {}): Char => ({
  id: ++n, member: n, name: `길드원${n}`, realm: "알리사", job, level: 100, cp: 200_000, resist: 9_000,
  raidLeft: 4, abyssLeft: 3, done: [], seenAt: NOW, ...over,
});
const people = (...jobs: string[]) => jobs.map((j) => { const c = ch(j); return { member: c.member, chars: [c] }; });
const can = (t: typeof ABYSS, p: { member: number; chars: Char[] }[], must?: number) => possible(t, p, t.rec, NOW, must);

test("역할", () => {
  expect(["전사", "기사", "빙결술사"].map(roleOf)).toEqual(["탱", "탱", "탱"]);
  expect(["힐러", "사제", "수도사"].map(roleOf)).toEqual(["힐", "힐", "힐"]);
  expect(["궁수", "화염술사", "처음 보는 직업"].map(roleOf)).toEqual(["딜", "딜", "딜"]);
});

describe("입장 조건", () => {
  test("권장 경계", () => {
    const at = (cp: number, resist: number) => canEnter(ch("전사", { cp, resist }), ABYSS, ABYSS.rec, NOW);
    expect(at(111_000, 3_200)).toBe(true);
    expect(at(110_999, 3_200)).toBe(false);
    expect(at(111_000, 3_199)).toBe(false);
  });
  test("하한을 낮게 줘도 최소 전투력보다 낮으면 못 간다", () => {
    expect(canEnter(ch("전사", { cp: ABYSS.min }), ABYSS, 0, NOW)).toBe(true);
    expect(canEnter(ch("전사", { cp: ABYSS.min - 1 }), ABYSS, 0, NOW)).toBe(false);
  });
  test("횟수 모름", () => {
    expect(canEnter(ch("전사", { raidLeft: null }), EIREL, EIREL.rec, NOW)).toBe(true);
    expect(canEnter(ch("전사", { raidLeft: 0 }), EIREL, EIREL.rec, NOW)).toBe(false);
  });
  test("레이드와 어비스 횟수는 따로 본다", () => {
    expect(canEnter(ch("전사", { raidLeft: 0 }), ABYSS, ABYSS.rec, NOW)).toBe(true);
    expect(canEnter(ch("전사", { abyssLeft: 0 }), EIREL, EIREL.rec, NOW)).toBe(true);
  });
  test("끝낸 던전은 다른 난이도도 막고 다른 던전은 막지 않는다", () => {
    const c = ch("전사", { done: ["eirel"] });
    expect(canEnter(c, tier("eirel-hard"), 0, NOW)).toBe(false);
    expect(canEnter(c, KABRAK, KABRAK.rec, NOW)).toBe(true);
  });
});

describe("주간 초기화", () => {
  const before = Date.parse("2027-01-04T05:59:59.999+09:00"), at = Date.parse("2027-01-04T06:00:00+09:00"); // 월요일
  test("weekStart", () => {
    expect(weekStart(at)).toBe(at);
    expect(weekStart(before)).toBe(at - 7 * 86_400_000);
    expect(weekStart(NOW)).toBe(at - 7 * 86_400_000);
  });
  test("지난주 횟수와 끝낸 기록은 월요일 06:00부터 무시한다", () => {
    const c = ch("전사", { abyssLeft: 0 }), d = ch("전사", { done: ["eirel"] });
    expect([before, at].map((now) => canEnter(c, ABYSS, ABYSS.rec, now))).toEqual([false, true]);
    expect([before, at].map((now) => canEnter(d, EIREL, EIREL.rec, now))).toEqual([false, true]);
  });
});

test("캐릭터 고르기: 현재 캐릭터 먼저, 다음은 전투력 높은 순", () => {
  const low = ch("전사", { cp: 120_000 }), high = ch("궁수", { cp: 150_000 }), weak = ch("사제", { cp: 1_000 });
  const pick = (current: number | null) => pickChar([weak, low, high], current, ABYSS, ABYSS.rec, NOW);
  expect(pick(low.id)).toBe(low);
  expect(pick(weak.id)).toBe(high);
  expect(pick(null)).toBe(high);
  expect(pickChar([weak], weak.id, ABYSS, ABYSS.rec, NOW)).toBeUndefined();
});

describe("조합", () => {
  test("4인 조합", () => {
    expect(can(ABYSS, people("전사", "사제", "궁수", "화염술사"))).toBe(true);
    expect(can(ABYSS, people("전사", "전사", "사제", "궁수"))).toBe(false);
  });
  test("8인 조합", () => {
    expect(can(KABRAK, people("전사", "사제", "궁수", "궁수", "궁수", "궁수", "궁수", "궁수"))).toBe(true);
    expect(can(KABRAK, people("전사", "전사", "사제", "사제", "궁수", "궁수", "궁수", "궁수"))).toBe(true);
    expect(can(KABRAK, people("전사", "궁수", "궁수", "궁수", "궁수", "궁수", "궁수", "궁수"))).toBe(false);
    expect(can(KABRAK, people("전사", "사제", "궁수", "궁수", "궁수", "궁수", "궁수"))).toBe(false);
  });
  test("한 사람은 한 자리", () => {
    const both = { member: 900, chars: [ch("전사"), ch("사제")] };
    expect(can(ABYSS, [both, ...people("궁수", "궁수")])).toBe(false);
    expect(can(ABYSS, [both, ...people("궁수", "궁수", "궁수")])).toBe(false);
    expect(can(ABYSS, [both, ...people("전사", "궁수", "궁수")])).toBe(true);
  });
  test("30명인데 힐러 없음", () => {
    const p = people(...Array.from({ length: 30 }, (_, i) => (i % 2 ? "전사" : "궁수")));
    const t0 = performance.now();
    expect(can(KABRAK, p)).toBe(false);
    expect(performance.now() - t0).toBeLessThan(50);
  });
  test("must: 본인이 들어갈 수 있는 조합만 센다", () => {
    const party = people("전사", "사제", "궁수", "화염술사");
    const weak = { member: 901, chars: [ch("궁수", { cp: 1_000 })] }, spare = { member: 902, chars: [ch("기사")] };
    expect(can(ABYSS, [...party, weak], 901)).toBe(false);
    expect(can(ABYSS, [...party, spare], 902)).toBe(true);
    expect(can(ABYSS, party, 999)).toBe(false);
  });
  test("must가 딜러면 나머지 자리로 들어간다", () => {
    const p = people("전사", "사제", "궁수", "화염술사", "궁수");
    expect(can(ABYSS, p, p[4]!.member)).toBe(true);
  });
  test("가장 높은 난이도", () => {
    const at = (cp: number) => bestTier(CATALOG, "abyss", people("전사", "사제", "궁수", "궁수").map((p) => ({ ...p, chars: p.chars.map((c) => ({ ...c, cp })) })), NOW)?.id;
    expect(at(111_000)).toBe("abyss-hard");
    expect(at(110_999)).toBe("abyss-intro");
    expect(at(92_999)).toBeUndefined();
  });
});

describe("자리", () => {
  test("4인: 넘친 역할은 extra, 빈 자리는 missing", () => {
    const [t1, t2, h] = [ch("전사"), ch("기사"), ch("사제")];
    const s = seats(ABYSS, [t1, t2, h]);
    expect(s.slots).toEqual(["탱", "힐", "딜", "딜"]);
    expect(s.filled).toEqual([t1, h, null, null]);
    expect(s.extra).toEqual([t2]);
    expect(s.missing).toEqual(["딜", "딜"]);
  });
  test("8인: 탱과 힐 한 자리씩 먼저, 나머지는 아무나", () => {
    const jobs = ["전사", "기사", "궁수", "궁수", "궁수", "궁수", "궁수", "궁수"].map((j) => ch(j));
    const s = seats(KABRAK, jobs);
    expect(s.missing).toEqual(["힐"]);
    expect(s.filled.filter(Boolean)).toHaveLength(7);
    expect(s.extra).toEqual([jobs[7]]);
  });
});
