// 판단 규칙. 입출력이 없어 서버와 화면이 함께 쓴다.
export type Role = "탱" | "힐" | "딜";
export type Tier = { id: string; dungeon: string; name: string; tier: string; size: 4 | 8; kind: "raid" | "abyss"; min: number; rec: number; over: number; resist: number; order: number };
export type Char = { id: number; member: number; name: string; realm: string; job: string; level: number; cp: number; resist: number; raidLeft: number | null; abyssLeft: number | null; done: string[]; seenAt: number };
export type Person = { member: number; chars: Char[] };
export type Slot = Role | "무"; // 무 = 아무나

const TANK = ["전사", "기사", "빙결술사"], HEAL = ["힐러", "사제", "수도사"];
export const roleOf = (job: string): Role => (TANK.includes(job) ? "탱" : HEAL.includes(job) ? "힐" : "딜");

const WEEK = 7 * 86_400_000;
const MONDAY = Date.parse("1970-01-05T06:00:00+09:00");
/** 가장 최근 월요일 06:00 (한국 시각) */
export const weekStart = (now: number): number => now - ((((now - MONDAY) % WEEK) + WEEK) % WEEK);

/** 가장 가까운 다음 06:00 (한국 시각) */
export const nextSix = (now: number): number => { const day = 86_400_000; return now + day - ((((now - MONDAY) % day) + day) % day); };

/** 이번 주에 더 갈 수 있는가. 지난주에 본 횟수와 끝낸 기록은 초기화된 것으로 본다 */
export function weekOk(c: Char, t: Tier, now: number): boolean {
  return c.seenAt < weekStart(now) || ((t.kind === "raid" ? c.raidLeft : c.abyssLeft) !== 0 && !c.done.includes(t.dungeon));
}

export function canEnter(c: Char, t: Tier, floor: number, now: number): boolean {
  return c.cp >= Math.max(floor, t.min) && c.resist >= t.resist && weekOk(c, t, now);
}

/** 현재 캐릭터 먼저, 다음은 전투력 높은 순 */
export function pickChar(chars: Char[], current: number | null, t: Tier, floor: number, now: number): Char | undefined {
  const ok = chars.filter((c) => canEnter(c, t, floor, now));
  return ok.find((c) => c.id === current) ?? ok.sort((a, b) => b.cp - a.cp)[0];
}

const slotsOf = (t: Tier): Slot[] => (t.size === 4 ? ["탱", "힐", "딜", "딜"] : ["탱", "힐", "무", "무", "무", "무", "무", "무"]);

/** 누른 순서대로 앉힌다. 자기 역할 자리가 먼저, 없으면 아무나 자리 */
export function seats<T extends { job: string }>(t: Tier, joined: T[]): { filled: (T | null)[]; slots: Slot[]; extra: T[]; missing: Slot[] } {
  const slots = slotsOf(t), filled: (T | null)[] = slots.map(() => null), extra: T[] = [];
  for (const c of joined) {
    const free = (s: Slot) => slots.findIndex((x, i) => x === s && !filled[i]);
    const own = free(roleOf(c.job)), i = own >= 0 ? own : free("무");
    if (i >= 0) filled[i] = c;
    else extra.push(c);
  }
  return { filled, slots, extra, missing: slots.filter((_, i) => !filled[i]) };
}

/** 이 사람들로 한 파티가 되는가. must를 주면 그 사람이 들어간 파티만 센다 */
export function possible(t: Tier, people: Person[], floor: number, now: number, must?: number): boolean {
  const can = people.map((p) => ({ member: p.member, roles: new Set(p.chars.filter((c) => canEnter(c, t, floor, now)).map((c) => roleOf(c.job))) }));
  // 탱과 힐을 뺀 나머지 자리: 4인은 딜만, 8인은 아무나
  const fits = (p: (typeof can)[number]) => (t.size === 4 ? p.roles.has("딜") : p.roles.size > 0);
  const total = can.filter(fits).length, need = t.size - 2;
  const mustFits = must === undefined || can.some((p) => p.member === must && fits(p));
  return can.some((a) => a.roles.has("탱") && can.some((b) =>
    b !== a && b.roles.has("힐") && total - +fits(a) - +fits(b) >= need && (mustFits || a.member === must || b.member === must)));
}

/** 그 던전에서 권장 전투력 기준으로 갈 수 있는 가장 높은 난이도 */
export const bestTier = (tiers: Tier[], dungeon: string, people: Person[], now: number, must?: number): Tier | undefined =>
  tiers.filter((t) => t.dungeon === dungeon).sort((a, b) => b.order - a.order).find((t) => possible(t, people, t.rec, now, must));
