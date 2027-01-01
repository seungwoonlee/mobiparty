export type Info = { realm?: string; job?: string; level?: number; cp?: number };
export type Member = { id: number; name: string; state: "pending" | "active" | "removed"; admin: boolean; rest: boolean; code: string; createdAt: number; removedAt: number | null };
export type Device = { id: number; member: number; kind: "connector" | "web"; label: string; seenAt: number };
export type Session = Member & { device: number; parent: number | null; kind: Device["kind"] };
type TicketKind = "link" | "pass";
export type MemberRow = Pick<Member, "id" | "name" | "state" | "admin" | "createdAt"> & { code?: string; info?: Info; existing?: boolean; devices: number };

const DAY = 86_400_000, IDLE = 90 * DAY;
type Row = Record<string, SqlStorageValue>;
const member = (r: Row): Member => ({
  id: r.id as number, name: r.name as string, state: r.state as Member["state"], admin: !!r.admin, rest: !!r.rest,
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
    `);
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

  addWeb(memberId: number, label: string, tokenHash: string, parent: number | null, now: number) {
    this.all("INSERT INTO device (member, kind, label, token_hash, seen_at, parent) VALUES (?, 'web', ?, ?, ?, ?)", memberId, label, tokenHash, now, parent);
  }
  /** 커넥터가 연 모집 화면은 커넥터와 한 기기로 보여 준다 */
  devices = (memberId: number): Device[] =>
    this.all("SELECT * FROM device WHERE member = ? AND parent IS NULL ORDER BY id", memberId).map((r) => ({ id: r.id as number, member: memberId, kind: r.kind as Device["kind"], label: r.label as string, seenAt: r.seen_at as number }));
  ownsDevice = (memberId: number, id: number) => this.count("device WHERE id = ? AND member = ?", id, memberId) > 0;
  children = (id: number): number[] => this.all("SELECT id FROM device WHERE parent = ?", id).map((r) => r.id as number);
  dropDevice(id: number) {
    this.ctx.transactionSync(() => {
      this.all("DELETE FROM ticket WHERE device = ?1 OR device IN (SELECT id FROM device WHERE parent = ?1)", id);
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
    for (const t of ["device", "ticket"]) this.all(`DELETE FROM ${t} WHERE member = ?`, id);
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
  /** 하루 한 번 오래된 것을 지운다 */
  sweep(now: number) {
    this.ctx.transactionSync(() => {
      for (const r of this.all("SELECT id FROM member WHERE (state = 'pending' AND created_at <= ?) OR (state = 'removed' AND removed_at <= ?)", now - 7 * DAY, now - 30 * DAY)) {
        this.wipe(r.id as number);
        this.all("DELETE FROM member WHERE id = ?", r.id!);
      }
      for (const r of this.all("SELECT id FROM device WHERE seen_at <= ?", now - IDLE)) this.dropDevice(r.id as number);
      this.all("DELETE FROM ticket WHERE expires < ?", now);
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
