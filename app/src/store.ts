import type { Alert, Hold, Log } from "./alerts";
import { CATALOG } from "./catalog";
import type { Sub } from "./push";
import { weekStart, type Char, type Tier } from "./rules";

export type Info = { realm?: string; job?: string; level?: number; cp?: number };
export type Member = { id: number; name: string; state: "pending" | "active" | "removed"; admin: boolean; /** 이 시각까지 쉰다 */ rest: number; code: string; createdAt: number; removedAt: number | null };
export type Device = { id: number; member: number; kind: "connector" | "web"; label: string; seenAt: number };
export type InfoUpdate = Pick<Char, "realm" | "job" | "level" | "cp" | "resist" | "raidLeft" | "abyssLeft"> & { cleared: string[]; busy: boolean };
/** char가 null이면 게임 꺼짐. until은 커넥터가 끊기거나 게임이 꺼진 뒤 "갈래요"를 남겨 두는 시각 */
export type Presence = { member: number; char: number | null; busy: boolean; until: number | null };
export type Session = Member & { device: number; parent: number | null; kind: Device["kind"] };
type TicketKind = "link" | "pass";
export type MemberRow = Pick<Member, "id" | "name" | "state" | "admin" | "createdAt"> & { code?: string; info?: Info; existing?: boolean; devices: number };

const DAY = 86_400_000, IDLE = 90 * DAY;
const char = (r: Row): Char => ({
  id: r.id as number, member: r.member as number, name: r.name as string, realm: r.realm as string, job: r.job as string, level: r.level as number, cp: r.cp as number, resist: r.resist as number,
  raidLeft: r.raid_left as number | null, abyssLeft: r.abyss_left as number | null, done: JSON.parse(r.done as string), seenAt: r.seen_at as number,
});
const tier = (r: Row): Tier => ({
  id: r.id as string, dungeon: r.dungeon as string, name: r.name as string, tier: r.tier as string, size: r.size as 4 | 8, kind: r.kind as Tier["kind"],
  min: r.min as number, rec: r.rec as number, over: r.over as number, resist: r.resist as number, order: r.ord as number,
});
type Row = Record<string, SqlStorageValue>;
const member = (r: Row): Member => ({
  id: r.id as number, name: r.name as string, state: r.state as Member["state"], admin: !!r.admin, rest: r.rest as number,
  code: r.code as string, createdAt: r.created_at as number, removedAt: r.removed_at as number | null,
});

/** 길드 데이터. 모든 함수가 동기라 중간에 다른 요청이 끼어들지 않는다 */
export class Store {
  constructor(private ctx: DurableObjectStorage) {
    ctx.sql.exec(`
      CREATE TABLE IF NOT EXISTS member (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, state TEXT NOT NULL, admin INTEGER NOT NULL DEFAULT 0,
        rest INTEGER NOT NULL DEFAULT 0, code TEXT NOT NULL, info TEXT, created_at INTEGER NOT NULL, removed_at INTEGER);
      CREATE TABLE IF NOT EXISTS device (
        id INTEGER PRIMARY KEY AUTOINCREMENT, member INTEGER NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE, seen_at INTEGER NOT NULL,
        parent INTEGER); -- 커넥터가 연 모집 화면이면 그 커넥터. 커넥터와 함께 끊긴다
      CREATE TABLE IF NOT EXISTS ticket (
        kind TEXT NOT NULL, key TEXT NOT NULL, member INTEGER NOT NULL, device INTEGER NOT NULL,
        expires INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (kind, key));
      CREATE TABLE IF NOT EXISTS attempt (kind TEXT NOT NULL, ip TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS char (
        id INTEGER PRIMARY KEY AUTOINCREMENT, member INTEGER NOT NULL, realm TEXT NOT NULL, job TEXT NOT NULL, name TEXT NOT NULL DEFAULT '',
        level INTEGER NOT NULL, cp INTEGER NOT NULL, resist INTEGER NOT NULL, raid_left INTEGER, abyss_left INTEGER,
        done TEXT NOT NULL DEFAULT '[]', seen_at INTEGER NOT NULL, UNIQUE (member, realm, job));
      CREATE TABLE IF NOT EXISTS presence (member INTEGER PRIMARY KEY, char INTEGER, busy INTEGER NOT NULL, until INTEGER);
      CREATE TABLE IF NOT EXISTS intent (member INTEGER NOT NULL, tier TEXT NOT NULL, char INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (member, tier));
      CREATE TABLE IF NOT EXISTS hold (member INTEGER NOT NULL, tier TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY (member, tier));
      CREATE TABLE IF NOT EXISTS alert_log (member INTEGER NOT NULL, kind TEXT NOT NULL, tier TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS push_sub (device INTEGER PRIMARY KEY, member INTEGER NOT NULL, endpoint TEXT NOT NULL UNIQUE, sub TEXT NOT NULL, origin TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS recruit (tier TEXT PRIMARY KEY, member INTEGER NOT NULL, floor INTEGER NOT NULL);
    `);
    // 처음 한 번만 채운다. 길드장이 지운 난이도가 되살아나지 않게 표가 없을 때만
    if (!this.count("sqlite_master WHERE name = 'tier'")) {
      this.all(`CREATE TABLE tier (id TEXT PRIMARY KEY, dungeon TEXT NOT NULL, name TEXT NOT NULL, tier TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL,
        min INTEGER NOT NULL, rec INTEGER NOT NULL, over INTEGER NOT NULL, resist INTEGER NOT NULL, ord INTEGER NOT NULL)`);
      for (const t of CATALOG) this.putTier(t);
    }
  }
  private all = (q: string, ...v: SqlStorageValue[]): Row[] => this.ctx.sql.exec(q, ...v).toArray();
  private one = (q: string, ...v: SqlStorageValue[]): Row | undefined => this.all(q, ...v)[0];
  private count = (q: string, ...v: SqlStorageValue[]): number => this.one(`SELECT count(*) AS n FROM ${q}`, ...v)!.n as number;

  /** 시도를 적고 한도 안이면 true. 지난 기록은 그때그때 지운다 */
  attempt(kind: string, ip: string, max: number, windowMs: number, now: number): boolean {
    this.all("DELETE FROM attempt WHERE kind = ? AND at <= ?", kind, now - windowMs);
    if (this.count("attempt WHERE kind = ? AND ip = ?", kind, ip) >= max) return false;
    this.all("INSERT INTO attempt (kind, ip, at) VALUES (?, ?, ?)", kind, ip, now);
    return true;
  }

  pendingCount = () => this.count("member WHERE state = 'pending'");
  hasAdmin = () => this.count("member WHERE admin = 1 AND state = 'active'") > 0;
  activeNamed = (name: string) => this.one("SELECT id FROM member WHERE state = 'active' AND name = ?", name)?.id as number | undefined;

  addPending(name: string, info: Info, label: string, tokenHash: string, now: number): string {
    let code: string; // 길드장이 카톡에서 맞춰 보는 번호라 대기 중에는 겹치지 않게 한다
    do code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 10_000).padStart(4, "0");
    while (this.count("member WHERE state = 'pending' AND code = ?", code));
    this.ctx.transactionSync(() => {
      const id = this.one("INSERT INTO member (name, state, code, info, created_at) VALUES (?, 'pending', ?, ?, ?) RETURNING id", name, code, JSON.stringify(info), now)!.id!;
      this.all("INSERT INTO device (member, kind, label, token_hash, seen_at) VALUES (?, 'connector', ?, ?, ?)", id, label, tokenHash, now);
    });
    return code;
  }

  /** 90일 안 쓴 기기는 없는 것으로 본다 */
  byToken(tokenHash: string, kind: Device["kind"], now: number): Session | undefined {
    const r = this.one("SELECT m.*, d.id AS device, d.parent, d.seen_at FROM device d JOIN member m ON m.id = d.member WHERE d.token_hash = ? AND d.kind = ? AND m.state != 'removed' AND d.seen_at > ?", tokenHash, kind, now - IDLE);
    if (!r) return;
    if (now - (r.seen_at as number) > 3_600_000) this.all("UPDATE device SET seen_at = ? WHERE id = ?", now, r.device!);
    return { ...member(r), device: r.device as number, parent: r.parent as number | null, kind };
  }

  addWeb(memberId: number, label: string, tokenHash: string, parent: number | null, now: number): number {
    return this.one("INSERT INTO device (member, kind, label, token_hash, seen_at, parent) VALUES (?, 'web', ?, ?, ?, ?) RETURNING id", memberId, label, tokenHash, now, parent)!.id as number;
  }
  /** 커넥터가 연 모집 화면은 커넥터와 한 기기로 보여 준다 */
  devices = (memberId: number): Device[] =>
    this.all("SELECT * FROM device WHERE member = ? AND parent IS NULL ORDER BY id", memberId).map((r) => ({ id: r.id as number, member: memberId, kind: r.kind as Device["kind"], label: r.label as string, seenAt: r.seen_at as number }));
  ownsDevice = (memberId: number, id: number) => this.count("device WHERE id = ? AND member = ?", id, memberId) > 0;
  children = (id: number): number[] => this.all("SELECT id FROM device WHERE parent = ?", id).map((r) => r.id as number);
  dropDevice(id: number) {
    this.ctx.transactionSync(() => {
      this.all("DELETE FROM ticket WHERE device = ?1 OR device IN (SELECT id FROM device WHERE parent = ?1)", id);
      this.all("DELETE FROM push_sub WHERE device = ?1 OR device IN (SELECT id FROM device WHERE parent = ?1)", id);
      this.all("DELETE FROM device WHERE id = ?1 OR parent = ?1", id);
    });
  }

  /** 한 회원의 연결 번호는 하나뿐이다 */
  newCode(memberId: number, device: number, expires: number): string {
    this.all("DELETE FROM ticket WHERE kind = 'link' AND member = ?", memberId);
    let code: string;
    do code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, "0");
    while (this.count("ticket WHERE kind = 'link' AND key = ?", code));
    this.addTicket("link", code, memberId, device, expires);
    return code;
  }
  addTicket = (kind: TicketKind, key: string, memberId: number, device: number, expires: number) =>
    this.all("INSERT INTO ticket (kind, key, member, device, expires) VALUES (?, ?, ?, ?, ?)", kind, key, memberId, device, expires);
  /** 꺼내면서 지운다. 틀린 연결 번호는 누구 것을 노렸는지 알 수 없어 살아 있는 번호 모두에 센다 */
  useTicket(kind: TicketKind, key: string, now: number): { member: number; device: number } | undefined {
    const r = this.one("DELETE FROM ticket WHERE kind = ? AND key = ? RETURNING *", kind, key);
    if (r && (r.expires as number) >= now) return { member: r.member as number, device: r.device as number };
    if (kind === "link") {
      this.all("UPDATE ticket SET tries = tries + 1 WHERE kind = 'link'");
      this.all("DELETE FROM ticket WHERE kind = 'link' AND tries >= 5");
    }
  }

  private lastAdmin = (id: number) => this.count("member WHERE id = ? AND admin = 1 AND state = 'active'", id) > 0 && this.count("member WHERE admin = 1 AND state = 'active'") === 1;
  /** 회원에게 딸린 기록. 새 표를 만들면 여기에 더한다 */
  private wipe(id: number) {
    for (const t of ["device", "ticket", "char", "presence", "intent", "recruit", "hold", "alert_log", "push_sub"]) this.all(`DELETE FROM ${t} WHERE member = ?`, id);
  }
  /** 내보내기: 바로 못 들어오게 하고 이름만 30일 남긴다 */
  remove(id: number, now: number): "ok" | "missing" | "last" {
    if (!this.count("member WHERE id = ? AND state = 'active'", id)) return "missing";
    if (this.lastAdmin(id)) return "last";
    this.ctx.transactionSync(() => {
      this.wipe(id);
      this.all("UPDATE member SET state = 'removed', admin = 0, removed_at = ? WHERE id = ?", now, id);
    });
    return "ok";
  }
  /** 탈퇴: 바로 모두 지운다 */
  leave(id: number): boolean {
    if (this.lastAdmin(id)) return false;
    this.ctx.transactionSync(() => { this.wipe(id); this.all("DELETE FROM member WHERE id = ?", id); });
    return true;
  }
  // ---- 접속과 캐릭터

  active = (): Member[] => this.all("SELECT * FROM member WHERE state = 'active' ORDER BY id").map(member);
  setRest = (id: number, until: number) => this.all("UPDATE member SET rest = ? WHERE id = ?", until, id);
  /** 기기를 마지막으로 쓴 시각. 한 시간에 한 번만 적는다 */
  touch = (device: number, now: number) => this.all("UPDATE device SET seen_at = ? WHERE id = ? AND seen_at < ?", now, device, now - 3_600_000);

  chars = (memberId?: number): Char[] => (memberId === undefined ? this.all("SELECT * FROM char ORDER BY id") : this.all("SELECT * FROM char WHERE member = ? ORDER BY id", memberId)).map(char);
  /** 회원 안에서 서버와 직업으로 캐릭터를 구분한다. 이름은 건드리지 않는다 */
  saveChar(memberId: number, i: InfoUpdate, now: number): number {
    const r = this.one("SELECT * FROM char WHERE member = ? AND realm = ? AND job = ?", memberId, i.realm, i.job), old = r && char(r);
    const week = old && old.seenAt >= weekStart(now) ? old : undefined; // 지난주 기록은 잇지 않는다
    const done = [...new Set([...(week?.done ?? []), ...i.cleared])];
    return this.one(`INSERT INTO char (member, realm, job, level, cp, resist, raid_left, abyss_left, done, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (member, realm, job) DO UPDATE SET level = excluded.level, cp = excluded.cp, resist = excluded.resist, raid_left = excluded.raid_left,
        abyss_left = excluded.abyss_left, done = excluded.done, seen_at = excluded.seen_at RETURNING id`,
      memberId, i.realm, i.job, i.level, i.cp, i.resist, i.raidLeft ?? week?.raidLeft ?? null, i.abyssLeft ?? week?.abyssLeft ?? null, JSON.stringify(done), now)!.id as number;
  }
  renameChar = (id: number, name: string) => this.all("UPDATE char SET name = ? WHERE id = ?", name, id);
  forgetChar = (id: number) => this.all("DELETE FROM char WHERE id = ?", id);
  setDone(c: Char, dungeon: string, on: boolean, now: number) {
    const week = c.seenAt >= weekStart(now), done = new Set(week ? c.done : []);
    if (on) done.add(dungeon); else done.delete(dungeon);
    this.all("UPDATE char SET done = ?, raid_left = ?, abyss_left = ?, seen_at = ? WHERE id = ?", JSON.stringify([...done]), week ? c.raidLeft : null, week ? c.abyssLeft : null, now, c.id);
  }

  presences = (): Presence[] => this.all("SELECT * FROM presence ORDER BY member").map((r) => ({ member: r.member as number, char: r.char as number | null, busy: !!r.busy, until: r.until as number | null }));
  presence = (memberId: number): Presence | undefined => this.presences().find((p) => p.member === memberId);
  setPresence = (memberId: number, charId: number | null, busy: boolean) =>
    this.all("INSERT INTO presence (member, char, busy, until) VALUES (?1, ?2, ?3, NULL) ON CONFLICT (member) DO UPDATE SET char = ?2, busy = ?3, until = NULL", memberId, charId, +busy);
  startGrace = (memberId: number, until: number) => this.all("UPDATE presence SET until = ? WHERE member = ? AND until IS NULL", until, memberId);
  /** 접속이 끝나면 "갈래요"와 모집도 끝난다 */
  hasPlans = (memberId: number) => this.intents().some((i) => i.member === memberId) || [...this.recruits().values()].some((r) => r.member === memberId);
  /** 게임을 끈 채 유예가 지났다. 커넥터는 켜져 있으니 접속 표시는 남긴다 */
  endPlans(memberId: number) { for (const t of ["intent", "recruit"]) this.all(`DELETE FROM ${t} WHERE member = ?`, memberId); this.all("UPDATE presence SET until = NULL WHERE member = ?", memberId); }
  goOffline(memberId: number) { for (const t of ["presence", "intent", "recruit"]) this.all(`DELETE FROM ${t} WHERE member = ?`, memberId); }

  // ---- 던전, "갈래요", 모집

  tiers = (): Tier[] => this.all("SELECT * FROM tier ORDER BY size, kind DESC, dungeon, ord").map(tier);
  putTier = (t: Tier) => this.all("INSERT OR REPLACE INTO tier VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", t.id, t.dungeon, t.name, t.tier, t.size, t.kind, t.min, t.rec, t.over, t.resist, t.order);

  /** 같은 던전 안에서는 권장 전투력이 높을수록 높은 난이도다 */
  saveTier(t: Omit<Tier, "id" | "dungeon" | "order"> & { id?: string }): boolean {
    return this.ctx.transactionSync(() => {
      const all = this.tiers(), old = all.find((x) => x.id === t.id);
      if (t.id !== undefined && !old) return false;
      const dungeon = all.find((x) => x.name === t.name && x.kind === t.kind)?.dungeon ?? `d${crypto.randomUUID().slice(0, 8)}`;
      this.putTier({ ...t, id: old?.id ?? `t${crypto.randomUUID().slice(0, 8)}`, dungeon: old?.dungeon ?? dungeon, order: 0 });
      const same = this.tiers().filter((x) => x.dungeon === (old?.dungeon ?? dungeon)).sort((a, b) => a.rec - b.rec);
      for (const [i, x] of same.entries()) this.all("UPDATE tier SET ord = ? WHERE id = ?", i + 1, x.id);
      return true;
    });
  }
  removeTier(id: string): boolean {
    return this.ctx.transactionSync(() => {
      for (const t of ["intent", "recruit", "hold"]) this.all(`DELETE FROM ${t} WHERE tier = ?`, id);
      return this.all("DELETE FROM tier WHERE id = ? RETURNING id", id).length > 0;
    });
  }

  intents = () => this.all("SELECT * FROM intent ORDER BY at, rowid").map((r) => ({ member: r.member as number, tier: r.tier as string, char: r.char as number, at: r.at as number }));
  addIntent = (memberId: number, tierId: string, charId: number, now: number) => this.all("INSERT OR IGNORE INTO intent (member, tier, char, at) VALUES (?, ?, ?, ?)", memberId, tierId, charId, now);
  changeIntent = (memberId: number, tierId: string, charId: number) => this.all("UPDATE intent SET char = ? WHERE member = ? AND tier = ?", charId, memberId, tierId);
  dropIntent = (memberId: number, tierId: string) => this.all("DELETE FROM intent WHERE member = ? AND tier = ?", memberId, tierId);
  clearIntents = (tierId: string) => this.all("DELETE FROM intent WHERE tier = ?", tierId);

  recruits = () => new Map(this.all("SELECT * FROM recruit").map((r) => [r.tier as string, { member: r.member as number, floor: r.floor as number }]));
  setRecruit = (tierId: string, memberId: number, floor: number) => this.all("INSERT OR REPLACE INTO recruit (tier, member, floor) VALUES (?, ?, ?)", tierId, memberId, floor);
  dropRecruit = (tierId: string) => this.all("DELETE FROM recruit WHERE tier = ?", tierId);

  // ---- 알림

  /** 지금 가능한 조합만 남긴다. 이어지고 있는 것의 시작 시각은 그대로 둔다 */
  holds(now: { member: number; tier: string }[], at: number): Hold[] {
    const key = (h: { member: number; tier: string }) => `${h.member} ${h.tier}`, keep = new Set(now.map(key));
    const old = this.all("SELECT * FROM hold") as unknown as Hold[], had = new Set(old.map(key));
    for (const h of old) if (!keep.has(key(h))) this.all("DELETE FROM hold WHERE member = ? AND tier = ?", h.member, h.tier);
    const fresh = now.filter((h) => !had.has(key(h))).map((h) => ({ ...h, since: at }));
    for (const h of fresh) this.all("INSERT INTO hold (member, tier, since) VALUES (?, ?, ?)", h.member, h.tier, h.since);
    return [...old.filter((h) => keep.has(key(h))), ...fresh];
  }
  /** 같은 브라우저가 다시 연결되면 주소가 같으므로 예전 것을 덮는다 */
  setSub = (device: number, memberId: number, s: Sub, origin: string) => this.all("INSERT OR REPLACE INTO push_sub (device, member, endpoint, sub, origin) VALUES (?, ?, ?, ?, ?)", device, memberId, s.endpoint, JSON.stringify(s), origin);
  dropSub = (device: number, endpoint?: string) => this.all("DELETE FROM push_sub WHERE device = ?1 AND (?2 IS NULL OR endpoint = ?2)", device, endpoint ?? null);
  subs = (memberId: number) => this.all("SELECT * FROM push_sub WHERE member = ?", memberId).map((r) => ({ device: r.device as number, sub: JSON.parse(r.sub as string) as Sub, origin: r.origin as string }));
  admins = (): number[] => this.active().filter((m) => m.admin).map((m) => m.id);

  alertLog = () => this.all("SELECT * FROM alert_log") as unknown as Log;
  logAlert(a: Alert, now: number) { for (const t of a.tiers) this.all("INSERT INTO alert_log (member, kind, tier, at) VALUES (?, ?, ?, ?)", a.member, a.kind, t, now); }
  /** 명단이 비면 다음에 모였을 때 다시 알린다 */
  forgetFull = () => this.all("DELETE FROM alert_log WHERE kind = 'full' AND tier NOT IN (SELECT tier FROM intent)");

  /** 하루 한 번 오래된 것을 지운다 */
  sweep(now: number) {
    this.ctx.transactionSync(() => {
      for (const r of this.all("SELECT id FROM member WHERE (state = 'pending' AND created_at <= ?) OR (state = 'removed' AND removed_at <= ?)", now - 7 * DAY, now - 30 * DAY)) {
        this.wipe(r.id as number);
        this.all("DELETE FROM member WHERE id = ?", r.id!);
      }
      for (const r of this.all("SELECT id FROM device WHERE seen_at <= ?", now - IDLE)) this.dropDevice(r.id as number);
      this.all("DELETE FROM ticket WHERE expires < ?", now);
      this.all("DELETE FROM alert_log WHERE at <= ? AND kind != 'full'", now - DAY);
      this.all("DELETE FROM attempt WHERE at <= ?", now - DAY);
    });
  }

  activate = (id: number, admin: boolean) => this.all("UPDATE member SET state = 'active', admin = ?, info = NULL WHERE id = ?", +admin, id);

  pendingById(id: number): Member | undefined {
    const r = this.one("SELECT * FROM member WHERE id = ? AND state = 'pending'", id);
    return r && member(r);
  }

  /** 신청한 기기를 이미 있는 회원에게 옮긴다 */
  merge(pending: number, into: number) {
    this.ctx.transactionSync(() => {
      this.all("UPDATE device SET member = ? WHERE member = ?", into, pending);
      this.all("DELETE FROM member WHERE id = ?", pending);
    });
  }

  dropPending(id: number): boolean {
    if (!this.pendingById(id)) return false;
    this.ctx.transactionSync(() => {
      this.all("DELETE FROM device WHERE member = ?", id);
      this.all("DELETE FROM member WHERE id = ?", id);
    });
    return true;
  }

  /** 바꿨으면 ok, 승인된 회원이 아니면 missing, 마지막 관리자를 내리려 하면 last */
  setAdmin(id: number, admin: boolean): "ok" | "missing" | "last" {
    if (!this.count("member WHERE id = ? AND state = 'active'", id)) return "missing";
    if (!admin && this.lastAdmin(id)) return "last";
    this.all("UPDATE member SET admin = ? WHERE id = ?", +admin, id);
    return "ok";
  }

  members(): MemberRow[] {
    return this.all("SELECT m.*, (SELECT count(*) FROM device d WHERE d.member = m.id AND d.parent IS NULL) AS devices FROM member m WHERE state != 'removed' ORDER BY state = 'active', created_at, id").map((r) => {
      const { id, name, state, admin, code, createdAt } = member(r), base = { id, name, state, admin, createdAt, devices: r.devices as number };
      return state === "pending" ? { ...base, code, info: JSON.parse((r.info as string) ?? "{}"), existing: this.activeNamed(name) !== undefined } : base;
    });
  }
}
