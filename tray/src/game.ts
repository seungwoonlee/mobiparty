// 게임 CLI가 준 값으로 서버에 보낼 것을 정한다. 입출력이 없다.
export type Reads = { info: any; activity: any; growth: any; quests: any };
export type Info = { type: "info"; realm: string; job: string; level: number; cp: number; resist: number; raidLeft: number | null; abyssLeft: number | null; cleared: string[]; busy: boolean };
export type Seen = { key: string; last: number; cp: number; raidLeft: number | null; /** 들어간 레이드 */ raid: string | null; /** 아직 서버에 전하지 못한 끝낸 곳 */ cleared: string[]; inRaid: boolean };
export type Status = { character: string; picks: string[]; rest: boolean };

// 서버 던전 표의 dungeon 값과 같아야 한다
const RAIDS: [string, string][] = [["크라테야", "crateya"], ["스카스", "scars"], ["에이렐", "eirel"], ["카브락", "kabrak"]];
export const start = (): Seen => ({ key: "", last: 0, cp: 0, raidLeft: null, raid: null, cleared: [], inRaid: false });
const nf = (n: number) => n.toLocaleString("ko-KR");

export function step(prev: Seen, r: Reads): { seen: Seen; msg: Info | null } {
  const { RealmName: realm, EnabledCombatJobDisplayName: job, Level: level } = r.info ?? {}, now = r.info?.CombatScore?.Value, resist = r.info?.ArcaneResistance?.Value;
  if (typeof realm !== "string" || typeof job !== "string" || ![level, now, resist].every(Number.isInteger)) return { seen: prev, msg: null };
  const key = `${realm} ${job}`, same = prev.key === key, seen: Seen = same ? { ...prev, cleared: [...prev.cleared] } : { ...start(), key, last: now, cp: now };
  // 레이드에 들어갈 때 전투력이 잠깐 낮아진다
  if (seen.last === now) seen.cp = now;
  seen.last = now;

  const left = (target: string): number | null => { const n = r.growth?.Contents?.find?.((c: any) => c?.Target === target)?.RemainingCount; return Number.isInteger(n) ? n : null; };
  const raidLeft = left("레이드"), done = (d: string) => { if (!seen.cleared.includes(d)) seen.cleared.push(d); seen.raid = null; };
  // "에이렐 클리어"는 안에 있는 동안, "에이렐 토벌 완료"는 끝난 뒤 10초쯤만 보인다
  const titles: string[] = (Array.isArray(r.quests) ? r.quests : []).map((q: any) => String(q?.QuestTitle ?? "").replace(/<[^>]*>/g, "").trim());
  const find = (end: string) => RAIDS.find(([name]) => titles.some((t) => t.endsWith(`${name} ${end}`)))?.[1];
  const inside = find("클리어"), over = find("토벌 완료");
  seen.inRaid = !!inside;
  if (inside) seen.raid = inside;
  if (over) done(over);
  else if (seen.raid && raidLeft !== null && seen.raidLeft !== null && raidLeft < seen.raidLeft) done(seen.raid);
  seen.raidLeft = raidLeft ?? seen.raidLeft;

  const state = r.activity?.Dungeon?.State, busy = seen.inRaid || (typeof state === "string" && !["NotInDungeon", "Cleared", ""].includes(state)) || r.activity?.IsAbyssResultSequencePlaying === true;
  return { seen, msg: { type: "info", realm, job, level, cp: seen.cp, resist, raidLeft, abyssLeft: left("어비스"), cleared: seen.cleared, busy } };
}

/** Windows는 트레이 글을 127자까지만 보여 준다 */
export function tooltip(conn: string, s: Status | null, i: { job: string; cp: number; resist: number } | null): string {
  const head = [`MobiParty ${conn}${s?.rest ? ", 오늘은 쉬기" : ""}`, [s?.character, i?.job].filter(Boolean).join(" "), i && `전투력 ${nf(i.cp)}, 마도 저항 ${nf(i.resist)}`].filter(Boolean).join("\n");
  const picks = s?.picks ?? [];
  for (let n = picks.length; n > 0; n--) {
    const text = `${head}\n갈래요: ${picks.slice(0, n).join(", ")}${n < picks.length ? ` 외 ${picks.length - n}곳` : ""}`;
    if (text.length <= 120) return text;
  }
  return head.slice(0, 120);
}
