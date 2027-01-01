// 누구에게 무엇을 알릴지 정한다. 입출력이 없다.
import { canEnter, pickChar, possible, roleOf, type Char, type Person, type Slot, type Tier } from "./rules";

export type Alert = { member: number; kind: "combo" | "one" | "full"; tiers: string[]; title: string; body: string };
export type Log = { member: number; kind: Alert["kind"]; tier: string; at: number }[];
/** quiet: 쉬는 중, 던전 안, 잠깐 끊김. 인원으로는 세되(쉬는 중은 빼고) 지금은 보내지 않는다 */
export type Guest = Person & { name: string; current: number; rest: boolean; quiet: boolean };
export type Hold = { member: number; tier: string; since: number };
export type World = {
  tiers: Tier[]; guests: Guest[]; holds: Hold[];
  /** floor: 모집 하한, 모집이 없으면 권장 전투력 */
  lists: Map<string, { floor: number; joined: Char[]; missing: Slot[] }>;
};

export const LIMITS = { comboHoldMs: 60_000, comboPerMemberMs: 3_600_000, comboPerDungeonMs: 86_400_000, oneMs: 1_800_000 };
const WAITING: Record<Slot, string> = { 탱: "탱커를", 힐: "힐러를", 딜: "딜러를", 무: "한 명을" };

/** 지금 가능한 조합. 사람과 던전마다 가장 높은 난이도 하나 */
export function combos(w: World, now: number): { member: number; tier: string }[] {
  const willing = w.guests.filter((g) => !g.rest), floor = (t: Tier) => w.lists.get(t.id)!.floor;
  const open = w.tiers.filter((t) => possible(t, willing, floor(t), now)).sort((a, b) => b.order - a.order);
  return willing.flatMap((g) => {
    const seen = new Set<string>();
    return open.filter((t) => !seen.has(t.dungeon) && possible(t, willing, floor(t), now, g.member) && seen.add(t.dungeon)).map((t) => ({ member: g.member, tier: t.id }));
  });
}

export function decide(w: World, log: Log, now: number): Alert[] {
  const out: Alert[] = [], tiers = new Map(w.tiers.map((t) => [t.id, t])), awake = w.guests.filter((g) => !g.quiet);
  const last = (member: number, kind: Alert["kind"], ok: (tier: string) => boolean = () => true) => log.reduce((a, l) => (l.member === member && l.kind === kind && ok(l.tier) ? Math.max(a, l.at) : a), -Infinity);
  const title = (t: Tier) => `${t.name} ${t.tier}`;

  const almost = w.tiers.filter((t) => w.lists.get(t.id)!.missing.length === 1).sort((a, b) => b.rec - a.rec);
  for (const t of w.tiers) {
    const { joined, missing } = w.lists.get(t.id)!;
    if (missing.length) continue;
    for (const g of awake) if (joined.some((c) => c.member === g.member) && last(g.member, "full", (x) => x === t.id) === -Infinity)
      out.push({ member: g.member, kind: "full", tiers: [t.id], title: title(t), body: `${t.name}에 ${t.size}명 다 모였어요. 게임에서 만나요` });
  }
  for (const g of awake) {
    if (last(g.member, "one") + LIMITS.oneMs > now) continue;
    const t = almost.find((t) => {
      const { floor, joined, missing: [slot] } = w.lists.get(t.id)!;
      return !joined.some((c) => c.member === g.member) && g.chars.some((c) => (slot === "무" || roleOf(c.job) === slot) && canEnter(c, t, floor, now));
    });
    if (t) out.push({ member: g.member, kind: "one", tiers: [t.id], title: title(t), body: `${t.name}에 ${t.size - 1}명 모였어요. ${WAITING[w.lists.get(t.id)!.missing[0]!]} 기다리고 있어요` });
  }
  for (const g of awake) {
    if (last(g.member, "combo") + LIMITS.comboPerMemberMs > now) continue;
    const go = w.holds.filter((h) => h.member === g.member && h.since + LIMITS.comboHoldMs <= now).map((h) => tiers.get(h.tier)!).filter((t) => {
      const { joined, missing } = w.lists.get(t.id)!; // 1명 남은 곳은 그 자리에 맞는 사람에게만 따로 알린다
      return missing.length > 1 && !joined.some((c) => c.member === g.member) && last(g.member, "combo", (x) => tiers.get(x)?.dungeon === t.dungeon) + LIMITS.comboPerDungeonMs <= now;
    }).sort((a, b) => b.rec - a.rec);
    if (!go.length) continue;
    const t = go[0]!, fit = w.guests.filter((p) => !p.rest && pickChar(p.chars, null, t, w.lists.get(t.id)!.floor, now)).length;
    out.push({
      member: g.member, kind: "combo", tiers: go.map((t) => t.id), title: go.length > 1 ? "지금 갈 수 있는 곳" : title(t),
      body: `${go.map((t) => t.name).join(", ")}에 갈 수 있는 ${go.length > 1 ? "사람들이" : `${fit}명이`} 접속해 있어요. 같이 갈래요?`,
    });
  }
  return out;
}

/** 아무 일이 없어도 다시 살펴야 하는 가장 이른 시각 */
export function wake(w: World, log: Log, now: number): number {
  const here = new Set(w.guests.map((g) => g.member));
  const times = [...w.holds.map((h) => h.since + LIMITS.comboHoldMs),
    ...log.filter((l) => here.has(l.member)).flatMap((l) => (l.kind === "combo" ? [l.at + LIMITS.comboPerMemberMs, l.at + LIMITS.comboPerDungeonMs] : l.kind === "one" ? [l.at + LIMITS.oneMs] : []))];
  return Math.min(...times.filter((t) => t > now));
}
