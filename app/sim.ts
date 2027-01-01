// 한 사람이 저녁 4시간에 알림을 몇 번 받는지 어림한다. 서버 없이 판단 규칙만 돌린다: npm run sim
import { combos, decide, LIMITS, type Alert, type Guest, type Hold, type Log, type World } from "./src/alerts";
import { pickChar, seats, type Char, type Tier } from "./src/rules";
import { CATALOG as TIERS } from "./src/catalog";

const MIN = 60_000, EVENING = 240, START = Date.UTC(2027, 0, 5, 10), JOBS = ["전사", "기사", "빙결술사", "힐러", "사제", "수도사", "궁수", "화염술사", "음유시인", "듀얼블레이드", "장궁병", "전격술사"];
const base = { ...LIMITS };
type Me = { member: number; chars: Char[]; from: number; to: number; current: number; busy: number };

function evening(seed: number, people: number, eager: number, limits: Partial<typeof LIMITS>) {
  Object.assign(LIMITS, base, limits);
  let s = seed * 7_919 + 1;
  const rnd = () => ((s = (s * 48_271) % 2_147_483_647) / 2_147_483_647), pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
  const all: Me[] = Array.from({ length: people }, (_, member) => {
    const top = 70_000 + rnd() * 65_000, from = rnd() * 120, n = 1 + Math.floor(rnd() * 3);
    const chars = Array.from({ length: n }, (_, i): Char => ({ id: member * 10 + i, member, name: "", realm: "아이라", job: pick(JOBS), level: 100, cp: Math.round(top * (1 - i * 0.12)), resist: 3_000 + Math.floor(rnd() * 4_000), raidLeft: 4, abyssLeft: 3, done: [], seenAt: START }));
    return { member, chars, from, to: from + 60 + rnd() * 120, current: member * 10, busy: 0 };
  });
  const joined = new Map<string, number[]>(TIERS.map((t) => [t.id, []])), byId = new Map(all.flatMap((p) => p.chars).map((c) => [c.id, c]));
  let holds: Hold[] = [], log: Log = [], parties = 0;
  const got = all.map(() => ({ combo: 0, one: 0, full: 0 }));
  const go = (p: Me, t: Tier, now: number) => { const c = pickChar(p.chars, p.current, t, t.min, now); if (c && !p.chars.some((x) => joined.get(t.id)!.includes(x.id))) joined.get(t.id)!.push(c.id); };
  for (let m = 0; m < EVENING; m += 0.5) {
    const now = START + m * MIN, on = all.filter((p) => m >= p.from && m < p.to), here = new Set(on.flatMap((p) => p.chars.map((c) => c.id)));
    for (const [id, l] of joined) joined.set(id, l.filter((c) => here.has(c)));
    for (const p of on) { if (p.busy <= m && rnd() < 0.02) p.busy = m + 5 + rnd() * 15; if (rnd() < 0.5 / 60) go(p, pick(TIERS), now); } // 혼자 도는 던전, 스스로 누르기
    const guests: Guest[] = on.map((p) => ({ member: p.member, chars: p.chars, name: "", current: p.current, rest: false, quiet: p.busy > m }));
    const w: World = { tiers: TIERS, guests, holds: [], lists: new Map(TIERS.map((t) => { const j = joined.get(t.id)!.map((c) => byId.get(c)!); return [t.id, { floor: t.rec, joined: j, missing: seats(t, j).missing }]; })) };
    const can = combos(w, now), old = new Map(holds.map((h) => [`${h.member} ${h.tier}`, h]));
    holds = w.holds = can.map((c) => old.get(`${c.member} ${c.tier}`) ?? { ...c, since: now });
    const alerts: Alert[] = decide(w, log, now);
    for (const a of alerts) {
      got[a.member]![a.kind]++;
      for (const tier of a.tiers) log.push({ member: a.member, kind: a.kind, tier, at: now });
      if (a.kind !== "full" && rnd() < eager) go(all[a.member]!, TIERS.find((t) => t.id === a.tiers[0])!, now);
    }
    for (const t of TIERS) { // 모였으면 15분 동안 다녀온다. 방금 다른 곳으로 간 사람은 빠져 있다
      const { filled, missing } = seats(t, joined.get(t.id)!.map((c) => byId.get(c)!));
      if (w.lists.get(t.id)!.missing.length || missing.length) continue; // 이번 박자에 알린 곳만 떠난다
      const gone = new Set(filled.map((c) => c!.member));
      parties++;
      for (const c of filled) { c!.done.push(t.dungeon); if (t.kind === "raid") c!.raidLeft!--; else c!.abyssLeft!--; all[c!.member]!.busy = m + 15; }
      for (const [id, l] of joined) joined.set(id, l.filter((c) => !gone.has(byId.get(c)!.member)));
      log = log.filter((l) => !(l.kind === "full" && l.tier === t.id));
    }
  }
  return { got, parties };
}

const cases: [string, Partial<typeof LIMITS>][] = [
  ["지금 값 (조합 1시간, 1명만 더 30분)", {}],
  ["조합 2시간", { comboPerMemberMs: 120 * MIN }],
  ["1명만 더 1시간", { oneMs: 60 * MIN }],
  ["1명만 더 15분", { oneMs: 15 * MIN }],
];
const only = Number(process.argv[2] ?? -1); // 오래 걸리면 상황 번호(0~3)를 적어 나눠 돌린다
for (const [people, eager] of ([[30, 0.25], [30, 0.5], [15, 0.25], [8, 0.25]] as const).filter((_, i) => only < 0 || i === only)) {
  console.log(`\n저녁에 들르는 ${people}명, 알림을 보고 누를 확률 ${eager * 100}%`);
  for (const [name, limits] of cases) {
    const runs = Array.from({ length: 30 }, (_, i) => evening(i + 1, people, eager, limits)), each = runs.flatMap((r) => r.got), total = each.map((g) => g.combo + g.one + g.full).sort((a, b) => a - b);
    const mean = (k: "combo" | "one" | "full") => (each.reduce((a, g) => a + g[k], 0) / each.length).toFixed(1);
    console.log(`${name}: 보통 ${total[total.length >> 1]}번, 많으면 ${total[Math.floor(total.length * 0.95)]}번, 가장 많이 ${total.at(-1)}번 (조합 ${mean("combo")}, 1명만 더 ${mean("one")}, 다 모임 ${mean("full")}) | 모인 파티 ${(runs.reduce((a, r) => a + r.parties, 0) / runs.length).toFixed(1)}개`);
  }
}
