export type Info = { realm?: string; job?: string; level?: number; cp?: number };
export type Member = { id: number; name: string; state: "pending" | "active" | "removed"; admin: boolean; rest: boolean; code: string; createdAt: number; removedAt: number | null };
export type Device = { id: number; member: number; kind: "connector" | "web"; label: string; seenAt: number };
export type MemberRow = Pick<Member, "id" | "name" | "state" | "admin" | "createdAt"> & { code?: string; info?: Info; existing?: boolean; devices: number };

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
        token_hash TEXT NOT NULL UNIQUE, seen_at INTEGER NOT NULL);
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

  byToken(tokenHash: string, kind: Device["kind"]): Member | undefined {
    const r = this.one("SELECT m.* FROM device d JOIN member m ON m.id = d.member WHERE d.token_hash = ? AND d.kind = ? AND m.state != 'removed'", tokenHash, kind);
    return r && member(r);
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
    const m = this.one("SELECT admin FROM member WHERE id = ? AND state = 'active'", id);
    if (!m) return "missing";
    if (m.admin && !admin && this.count("member WHERE admin = 1 AND state = 'active'") === 1) return "last";
    this.all("UPDATE member SET admin = ? WHERE id = ?", +admin, id);
    return "ok";
  }

  members(): MemberRow[] {
    return this.all("SELECT m.*, (SELECT count(*) FROM device d WHERE d.member = m.id) AS devices FROM member m WHERE state != 'removed' ORDER BY state = 'active', created_at, id").map((r) => {
      const { id, name, state, admin, code, createdAt } = member(r), base = { id, name, state, admin, createdAt, devices: r.devices as number };
      return state === "pending" ? { ...base, code, info: JSON.parse((r.info as string) ?? "{}"), existing: this.activeNamed(name) !== undefined } : base;
    });
  }
}
