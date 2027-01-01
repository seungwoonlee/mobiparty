// 접속, 캐릭터, "갈래요", 모집. 바뀔 때마다 update() 한 곳에서 정리하고 모두에게 알린다.
import { combos, decide, wake, type Alert, type Guest, type World } from "./alerts";
import { canEnter, nextSix, pickChar, possible, roleOf, seats, weekOk, type Char, type Role, type Tier } from "./rules";
import type { InfoUpdate, Store } from "./store";
import { clean } from "./text";

const GRACE = 60_000, SILENT = 11 * 60_000; // 커넥터는 바뀐 것이 없어도 5분마다 보낸다
const nf = (n: number) => n.toLocaleString("ko-KR");
/** 누른 사람에게 그대로 보여 줄 수 있는 거절 */
class No extends Error {}

/** 연결마다 붙여 두는 값. 서버가 쉬었다 깨어나도 남는다 */
type Tie = { member: number; device: number; kind: "connector" | "web"; at: number; char: number | null; busy: boolean };
type Msg = Record<string, unknown>;

export type State = {
  type: "state";
  me: { member: number; name: string; admin: boolean; rest: boolean; status: "online" | "grace" | "game_off" | "offline"; current: number | null; chars: Char[]; picks: string[] };
  online: { member: number; name: string; job: string; cp: number; off: boolean }[];
  tiers: Tier[];
  lists: {
    tier: string; joined: { member: number; name: string; job: string }[]; recruit: { member: number; by: string; floor: number } | null;
    possible: boolean; mine: boolean; fit: number; fits: [Role, number][]; call: { name: string; job: string }[];
  }[];
};

const int = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const left = (v: unknown): v is number | null => v === null || int(v, 0, 99);
/** 커넥터가 보낸 게임 정보. 이상하면 null, 캐릭터 선택 화면이면 "off" */
function readInfo(m: Msg): InfoUpdate | "off" | null {
  const { realm, job, level, cp, resist, raidLeft, abyssLeft, cleared, busy } = m;
  if (typeof realm !== "string" || typeof job !== "string" || !int(level, 0, 9_999)) return null;
  const r = clean(realm, 20), j = clean(job, 20);
  if (!j || !level) return "off";
  if (!r || !int(cp, 0, 999_999_999) || !int(resist, 0, 999_999_999) || !left(raidLeft) || !left(abyssLeft)) return null;
  if (!Array.isArray(cleared) || cleared.length > 20 || !cleared.every((x) => typeof x === "string")) return null;
  return { realm: r, job: j, level, cp, resist, raidLeft, abyssLeft, cleared, busy: busy === true };
}

export class Live {
  /** 같은 내용을 두 번 보내지 않는다 */
  private sent = new WeakMap<WebSocket, string>();
  private wakeAt = 0;
  constructor(private ctx: DurableObjectState, private store: Store, private notify: (a: Alert) => void) {
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  open(member: number, device: number, kind: Tie["kind"]): Response {
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket], now = Date.now();
    this.ctx.acceptWebSocket(server, [`m:${member}`, `d:${device}`, `${kind}:${member}`]);
    // 끊겼다 이어진 커넥터는 첫 소식이 오기 전까지 앞의 상태를 잇는다
    const was = kind === "connector" ? this.store.presence(member) : undefined;
    server.serializeAttachment({ member, device, kind, at: now, char: was?.char ?? null, busy: was?.busy ?? false } satisfies Tie);
    if (kind === "connector") this.refresh(member, now);
    this.update(now);
    return new Response(null, { status: 101, webSocket: client });
  }

  message(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 4_096) return;
    let m: Msg;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    const now = Date.now(), tie = ws.deserializeAttachment() as Tie;
    this.store.touch(tie.device, now);
    try {
      if (m.type === "rest" && typeof m.on === "boolean") this.store.setRest(tie.member, m.on ? nextSix(now) : 0);
      else if (tie.kind === "connector") this.fromConnector(ws, tie, m, now);
      else this.fromWeb(tie.member, m, now);
    } catch (e) {
      if (!(e instanceof No)) throw e;
      ws.send(JSON.stringify({ type: "error", message: e.message }));
      return;
    }
    this.update(now);
  }

  closed(ws: WebSocket) {
    const tie = ws.deserializeAttachment() as Tie, now = Date.now();
    if (tie.kind === "connector") this.refresh(tie.member, now, ws);
    this.update(now);
  }

  private fromConnector(ws: WebSocket, tie: Tie, m: Msg, now: number) {
    const info = m.type === "info" ? readInfo(m) : m.type === "game_off" ? "off" : null;
    if (!info) return ws.serializeAttachment({ ...tie, at: now });
    if (info === "off") ws.serializeAttachment({ ...tie, at: now, char: null, busy: false });
    else ws.serializeAttachment({ ...tie, at: now, char: this.store.saveChar(tie.member, { ...info, cleared: this.dungeons(info.cleared) }, now), busy: info.busy });
    this.refresh(tie.member, now);
  }
  private dungeons = (ids: string[]) => { const known = new Set(this.store.tiers().map((t) => t.dungeon)); return ids.filter((d) => known.has(d)); };

  /** 살아 있는 커넥터 연결로 접속 상태를 다시 정한다. 하나도 없으면 60초 유예를 시작한다 */
  private refresh(member: number, now: number, except?: WebSocket) {
    const ties = this.ctx.getWebSockets(`connector:${member}`).filter((w) => w !== except && w.readyState === WebSocket.OPEN).map((w) => w.deserializeAttachment() as Tie).sort((a, b) => b.at - a.at);
    const best = ties.find((t) => t.char !== null) ?? ties[0];
    if (best) this.store.setPresence(member, best.char, best.busy);
    else this.store.startGrace(member, now + GRACE);
  }

  private fromWeb(member: number, m: Msg, now: number) {
    const chars = this.store.chars(member), own = () => {
      const c = chars.find((c) => c.id === m.char);
      if (!c) throw new No("없는 캐릭터입니다.");
      return c;
    };
    const tier = () => {
      const t = this.store.tiers().find((t) => t.id === m.tier);
      if (!t) throw new No("없는 던전입니다. 화면을 새로 열어 주세요.");
      return t;
    };
    const joined = (t: Tier) => this.store.intents().some((i) => i.member === member && i.tier === t.id);
    const join = (t: Tier, floor: number) => {
      const p = this.store.presence(member);
      if (!p) throw new No("커넥터를 켜 주세요. 접속한 동안에만 누를 수 있어요.");
      if (p.char === null) throw new No("게임에 접속하면 누를 수 있어요.");
      if (joined(t)) return;
      const c = pickChar(chars, p.char, t, floor, now);
      if (!c) throw new No(floor > t.min ? `이 모집은 전투력 ${nf(floor)} 이상만 갈 수 있어요.` : `${t.name} ${t.tier}에 갈 수 있는 캐릭터가 없어요.`);
      this.store.addIntent(member, t.id, c.id, now);
    };
    switch (m.type) {
      case "join": { const t = tier(); return join(t, this.store.recruits().get(t.id)?.floor ?? t.min); }
      case "cancel": return this.store.dropIntent(member, tier().id);
      case "recruit": {
        const t = tier(), old = this.store.recruits().get(t.id);
        if (!int(m.floor, 0, 999_999_999)) throw new No("전투력 하한을 다시 정해 주세요.");
        if (old && old.member !== member) throw new No("이미 다른 길드원이 모집하고 있어요. \"갈래요\"를 눌러 주세요.");
        join(t, t.min);
        return this.store.setRecruit(t.id, member, Math.min(t.over, Math.max(t.min, m.floor)));
      }
      case "stop": case "made": {
        const t = tier();
        if (this.store.recruits().get(t.id)?.member !== member && !joined(t)) throw new No("명단에 있는 사람만 할 수 있어요.");
        this.store.dropRecruit(t.id);
        if (m.type === "made") this.store.clearIntents(t.id);
        return;
      }
      case "name": return this.store.renameChar(own().id, clean(m.name, 12));
      case "forget": {
        const c = own();
        if (this.store.presence(member)?.char === c.id) throw new No("지금 접속 중인 캐릭터는 지울 수 없어요.");
        return this.store.forgetChar(c.id);
      }
      case "done": {
        const c = own();
        if (typeof m.dungeon !== "string" || typeof m.on !== "boolean" || !this.dungeons([m.dungeon]).length) throw new No("없는 던전입니다.");
        return this.store.setDone(c, m.dungeon, m.on, now);
      }
    }
  }

  /** 모든 변화가 지나가는 곳: 정리 → 알림 → 화면 */
  update(now: number) {
    this.tidy(now);
    this.store.forgetFull();
    const w = this.world(now);
    w.holds = this.store.holds(combos(w, now), now);
    for (const a of decide(w, this.store.alertLog(), now)) { this.store.logAlert(a, now); this.notify(a); }
    this.wakeAt = wake(w, this.store.alertLog(), now);
    this.broadcast(w, now);
  }
  /** 다음에 저절로 바뀔 일이 있는 시각 */
  nextCheck(now: number): number {
    const quiet = this.ctx.getWebSockets().some((w) => (w.deserializeAttachment() as Tie).kind === "connector") ? now + SILENT : Infinity;
    return Math.min(quiet, this.wakeAt > now ? this.wakeAt : Infinity, ...this.store.presences().map((p) => p.until ?? Infinity));
  }

  private tidy(now: number) {
    const live = new Set<number>(), silent = new Set<number>();
    for (const ws of this.ctx.getWebSockets()) {
      const t = ws.deserializeAttachment() as Tie;
      if (t.kind !== "connector" || ws.readyState !== WebSocket.OPEN) continue;
      if (t.at + SILENT > now) { live.add(t.member); continue; }
      ws.close(1001, "소식이 끊겼습니다."); // PC가 갑자기 꺼지면 연결만 남아 있을 수 있다
      silent.add(t.member);
    }
    for (const p of this.store.presences()) {
      if (p.until !== null && p.until <= now) this.store.goOffline(p.member);
      else if (p.until === null && !live.has(p.member)) {
        if (silent.has(p.member)) this.store.goOffline(p.member);
        else this.store.startGrace(p.member, now + GRACE); // 서버가 다시 켜지며 끊긴 연결
      }
    }
    // 이번 주에 더 갈 수 없게 된 곳은 내린다. 다른 캐릭터로 갈 수 있으면 바꿔 둔다
    const tiers = new Map(this.store.tiers().map((t) => [t.id, t]));
    for (const i of this.store.intents()) {
      const t = tiers.get(i.tier), chars = this.store.chars(i.member), c = chars.find((c) => c.id === i.char);
      if (t && c && weekOk(c, t, now)) continue;
      const other = t && pickChar(chars, null, t, t.min, now);
      if (other) this.store.changeIntent(i.member, i.tier, other.id);
      else { this.store.dropIntent(i.member, i.tier); if (this.store.recruits().get(i.tier)?.member === i.member) this.store.dropRecruit(i.tier); }
    }
  }

  private world(now: number): World {
    const guests = this.guests(now), here = new Set(guests.map((g) => g.member)), tiers = this.store.tiers(), byId = new Map(guests.flatMap((g) => g.chars).map((c) => [c.id, c]));
    const intents = this.store.intents().filter((i) => here.has(i.member)), recruits = this.store.recruits();
    return { tiers, guests, holds: [], lists: new Map(tiers.map((t) => {
      const joined = intents.filter((i) => i.tier === t.id).map((i) => byId.get(i.char)!);
      return [t.id, { floor: recruits.get(t.id)?.floor ?? t.rec, joined, missing: seats(t, joined).missing }];
    })) };
  }

  /** 인원으로 세는 사람: 게임까지 켠 접속자 */
  private guests(now: number): Guest[] {
    const members = new Map(this.store.active().map((m) => [m.id, m])), chars = Map.groupBy(this.store.chars(), (c) => c.member);
    return this.store.presences().flatMap((p) => {
      const m = members.get(p.member);
      return m && p.char !== null ? [{ member: m.id, name: m.name, current: p.char, rest: m.rest > now, quiet: p.busy || p.until !== null || m.rest > now, chars: chars.get(m.id) ?? [] }] : [];
    });
  }

  private broadcast({ tiers, guests, lists: seated }: World, now: number) {
    const sockets = this.ctx.getWebSockets();
    if (!sockets.length) return;
    const members = this.store.active(), presence = new Map(this.store.presences().map((p) => [p.member, p]));
    const allChars = this.store.chars(), byId = new Map(allChars.map((c) => [c.id, c])), chars = Map.groupBy(allChars, (c) => c.member);
    const here = new Set(guests.map((g) => g.member)), willing = guests.filter((g) => !g.rest);
    const nameOf = new Map(members.map((m) => [m.id, m.name])), shown = (c: Char) => c.name || nameOf.get(c.member)!;
    const intents = this.store.intents(), recruits = this.store.recruits();
    const online = [...presence.values()].filter((p) => nameOf.has(p.member)).map((p) => {
      // 게임이 꺼졌으면 마지막으로 접속한 캐릭터를 보여 준다
      const c = byId.get(p.char ?? -1) ?? chars.get(p.member)?.toSorted((a, b) => b.seenAt - a.seenAt)[0];
      return { member: p.member, name: c ? shown(c) : nameOf.get(p.member)!, job: c?.job ?? "", cp: c?.cp ?? 0, off: p.char === null };
    }).sort((a, b) => +a.off - +b.off);
    const away = members.filter((m) => !here.has(m.id) && m.rest <= now);
    const lists = tiers.map((t) => {
      const r = recruits.get(t.id), { floor, joined: sit, missing } = seated.get(t.id)!, need = (c: Char) => missing.includes("무") || missing.includes(roleOf(c.job));
      return {
        floor, t, tier: t.id, joined: sit.map((c) => ({ member: c.member, name: shown(c), job: c.job })),
        recruit: r ? { member: r.member, by: nameOf.get(r.member)!, floor: r.floor } : null,
        possible: possible(t, willing, floor, now),
        fit: willing.filter((g) => pickChar(g.chars, g.current, t, floor, now)).length,
        // 모집 슬라이더용. 누구인지는 빼고 역할과 500 단위 전투력만 준다
        fits: willing.flatMap((g): [Role, number][] => { const c = pickChar(g.chars, null, t, t.min, now); return c ? [[roleOf(c.job), Math.floor(c.cp / 500) * 500]] : []; }).sort((a, b) => b[1] - a[1]),
        call: !missing.length || (!sit.length && !r) ? [] : away.flatMap((m) => {
          const c = (chars.get(m.id) ?? []).filter((c) => need(c) && canEnter(c, t, floor, now)).sort((a, b) => b.cp - a.cp)[0];
          return c ? [{ name: m.name, job: c.job }] : [];
        }).slice(0, 5),
      };
    });
    const views = new Map<number, string>(), statuses = new Map<number, string>();
    const view = (id: number): string => {
      const m = members.find((m) => m.id === id)!, p = presence.get(id);
      return JSON.stringify({
        type: "state",
        me: {
          member: id, name: m.name, admin: m.admin, rest: m.rest > now, current: p?.char ?? null, chars: chars.get(id) ?? [],
          status: !p ? "offline" : p.char === null ? "game_off" : p.until === null ? "online" : "grace",
          picks: intents.filter((i) => i.member === id).map((i) => i.tier),
        },
        online, tiers, lists: lists.map(({ t, floor, ...l }) => ({ ...l, mine: l.possible && possible(t, willing, floor, now, id) })),
      } satisfies State);
    };
    const status = (id: number): string => {
      const m = members.find((m) => m.id === id)!, c = byId.get(presence.get(id)?.char ?? -1);
      return JSON.stringify({ type: "status", character: c ? shown(c) : m.name, picks: tiers.filter((t) => intents.some((i) => i.member === id && i.tier === t.id)).map((t) => `${t.name} ${t.tier}`), rest: m.rest > now });
    };
    for (const ws of sockets) {
      const { member, kind } = ws.deserializeAttachment() as Tie;
      if (ws.readyState !== WebSocket.OPEN || !nameOf.has(member)) continue;
      const [cache, make] = kind === "web" ? [views, view] : [statuses, status];
      if (!cache.has(member)) cache.set(member, make(member));
      const text = cache.get(member)!;
      if (this.sent.get(ws) === text) continue;
      this.sent.set(ws, text);
      try { ws.send(text); } catch { /* 막 닫히는 중인 연결 */ }
    }
  }
}
