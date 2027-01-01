// 이 PC에서만 쓰는 가짜 길드원. `npm run dev`로 서버를 켠 뒤 `node bots.ts up 30`, 다른 창에서 `node bots.ts open`
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:8788", url = new URL(BASE), FILE = new URL(".wrangler/bots.json", import.meta.url);
if (url.hostname !== "localhost") throw new Error("가짜 길드원은 localhost에서만 씁니다.");
const vars = Object.fromEntries(readFileSync(new URL(".dev.vars", import.meta.url), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^'|'$/g, "")]));
type Bot = { name: string; job: string; cp: number; resist: number; token: string };
const saved: Bot[] = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : [];

let ip = 0;
async function call(path: string, body: unknown, o: { token?: string; cookie?: string } = {}) {
  const r = await fetch(BASE + path, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { origin: BASE, "cf-connecting-ip": `10.0.0.${++ip % 250}`, ...(o.token && { authorization: `Bearer ${o.token}` }), ...(o.cookie && { cookie: o.cookie }) } });
  const v = await r.json() as any;
  if (!r.ok) throw new Error(`${path} ${r.status} ${v.error}`);
  return { ...v, cookie: r.headers.get("set-cookie")?.split(";")[0] };
}
const ticket = async (b: Bot) => (await call("/api/ticket", {}, b)).ticket as string;
const ws = (query: string, headers?: Record<string, string>) => new Promise<WebSocket>((ok, no) => { const s = new WebSocket(`ws://${url.host}/api/ws${query}`, { headers } as any); s.onopen = () => ok(s); s.onerror = () => no(new Error("연결 실패")); });
const any = <T>(a: T[]): T => a[Math.floor(Math.random() * a.length)]!;
const info = (b: Bot, more = {}) => JSON.stringify({ type: "info", realm: "알리사", job: b.job, level: 100, cp: b.cp, resist: b.resist, raidLeft: 4, abyssLeft: 3, cleared: [], busy: false, ...more });

async function up(n: number) {
  const NAMES = ["가온", "나래사제", "하람", "빅클라우드", "루미", "단비", "도토리", "모래", "별하", "은가람", "새벽", "초코우유", "달토끼", "솔방울", "너구리", "구름빵", "한겨울", "봄날", "여우비", "호두", "감자", "무지개", "바람개비", "라떼", "마루", "보리", "소나기", "아람", "자두", "참새"];
  const JOBS = ["전사", "사제", "궁수", "화염술사", "음유시인", "빙결술사", "장궁병", "힐러", "기사", "수도사"];
  while (saved.length < n) {
    const i = saved.length, name = NAMES[i] ?? `길드원${i}`, job = JOBS[i % JOBS.length]!, { token } = await call("/api/join", { invite: vars.INVITE, name, label: "가짜 PC", info: { realm: "알리사", job, cp: 100_000 } });
    if (!i) await call("/api/admin/claim", { code: vars.ADMIN_CODE }, { token });
    else { const m = (await call("/api/admin/members", undefined, saved[0]!)).members.find((m: any) => m.name === name && m.state === "pending"); await call("/api/admin/approve", { id: m.id, existing: m.existing }, saved[0]!); }
    saved.push({ name, job, cp: 80_000 + Math.floor(Math.random() * 50_000), resist: 3_000 + Math.floor(Math.random() * 2_000), token });
    writeFileSync(FILE, JSON.stringify(saved));
  }
  const live = await Promise.all(saved.slice(0, n).map(async (b) => {
    const c = await ws(`?ticket=${await ticket(b)}`), { cookie } = await call("/api/open", { ticket: await ticket(b) }), w = await ws("", { cookie, origin: BASE });
    let state: any;
    w.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.type === "state") state = m; };
    c.onmessage = (e) => { const m = JSON.parse(String(e.data)); if (m.type === "alert") console.log(`🔔 ${b.name}: ${m.title} / ${m.body}`); };
    c.send(info(b));
    return { b, c, w, state: () => state };
  }));
  console.log(`${live.length}명 접속. 첫 번째(${saved[0]!.name})는 움직이지 않음`);
  if (process.argv[4] === "quiet") return;
  setInterval(() => {
    const x = any(live.slice(1)), s = x.state(), open = s?.lists.filter((l: any) => l.joined.length || l.possible);
    if (Math.random() < 0.7 && open?.length) { const l = any(open) as any; x.w.send(JSON.stringify({ type: l.joined.some((j: any) => j.member === s.me.member) ? "cancel" : "join", tier: l.tier })); }
    else x.c.send(info(x.b, { busy: Math.random() < 0.3 }));
  }, 3_000);
}
if (process.argv[2] === "up") await up(Number(process.argv[3] ?? 8));
else if (process.argv[2] === "open") console.log(`${BASE}/open#${await ticket(saved[Number(process.argv[3] ?? 0)]!)}`);
else console.log("node bots.ts up [명수] [quiet] | open [번호]");
