// 커넥터: 게임 정보를 읽어 서버로 보내고, 서버가 보낸 알림을 띄운다. 모집은 웹 화면에서 한다.
import { invoke } from "@tauri-apps/api/core";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { listen } from "@tauri-apps/api/event";
import { TrayIcon } from "@tauri-apps/api/tray";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { start, step, tooltip, type Info, type Seen, type Status } from "./game";

const REPEAT = 5 * 60_000, RAID_TAIL = 60_000, KICKED = 4003;
const SERVER = await invoke<string>("config");
const tray = await TrayIcon.getById("main"), win = getCurrentWindow();
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

let phase: "boot" | "join" | "pending" | "on" = "boot";
let token: string | null = null, count = 0, tries = 0, retryAt = 0;
let ws: WebSocket | undefined, alive = false;
let seen: Seen = start(), fastUntil = 0, misses = 0, askedCli = false;
let last: Info | null = null, sent = "", sentAt = 0;
let state: Status | null = null, conn = "연결 안 됨";

// ---- 창과 트레이

const say = (c = conn) => { conn = c; void tray?.setTooltip(tooltip(conn, state, last)); };
const why = (text = "") => { $("why").textContent = text; fit(); };
const fit = () => void win.setSize(new LogicalSize(360, Math.ceil(document.body.getBoundingClientRect().height)));
async function page(html: string, open = true) { $("page").innerHTML = html; why(); if (open) { await win.show(); await win.setFocus(); } }
async function toast(title: string, body: string) {
  if ((await isPermissionGranted()) || (await requestPermission()) === "granted") sendNotification({ title, body });
}

function joinPage(message = "") {
  phase = "join"; token = null; state = null; say("가입 전");
  const old = localStorage.getItem("name") ?? ""; // 예전 판이 남긴 이름
  void page(`<h2>처음 한 번만 적어 주세요</h2><form id="join"><label for="name">대표 캐릭터 이름</label><input id="name" required maxlength="12" autocomplete="off" value="${esc(old)}"><label for="invite">길드 초대코드</label><input id="invite" required maxlength="40" autocomplete="off"><button>가입 신청</button></form>`);
  why(message);
}
function pendingPage(name: string, code: string) {
  phase = "pending"; say("승인 대기");
  void page(`<h2>길드장의 승인을 기다리고 있어요</h2><p>길드장에게 카톡으로 아래 번호를 보내 주세요.</p><p class="code">${esc(code)}</p><p class="muted">${esc(name)} 님, 승인되면 자동으로 시작돼요. 창은 닫아도 괜찮아요.</p><details><summary>길드장이라면</summary><form id="claim"><label for="admin">관리자 코드</label><input id="admin" type="password" required autocomplete="off"><button>등록</button></form></details>`);
  document.querySelector("details")!.addEventListener("toggle", fit);
}
const cliPage = () => page(`<h2>게임이 있는 곳을 찾지 못했어요</h2><p class="muted">마비노기 모바일이 깔린 폴더에서 MabinogiMobile_CLI.exe를 골라 주세요.</p><button id="pick" type="button">파일 고르기</button>`);

// ---- 서버

class Fail extends Error { constructor(readonly status: number, message: string) { super(message); } }
async function api<T>(path: string, body?: object): Promise<T> {
  const r = await fetch(SERVER + path, { method: body ? "POST" : "GET", credentials: "omit", signal: AbortSignal.timeout(15_000), headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { "content-type": "application/json" }) }, body: body && JSON.stringify(body) })
    .catch(() => { throw new Fail(0, "서버에 연결되지 않았어요. 잠시 뒤에 다시 해 주세요."); });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Fail(r.status, d.error ?? "서버에 문제가 생겼어요.");
  return d as T;
}
const later = () => { retryAt = Date.now() + [5, 10, 30, 60][Math.min(tries++, 3)]! * 1_000; };
/** 인증이 없어졌으면 처음부터, 그 밖에는 나중에 다시 */
async function failed(e: unknown) {
  if (e instanceof Fail && e.status === 401) {
    await invoke("token_clear").catch(() => {});
    return joinPage("이 PC의 연결이 끊겼어요. 이름을 적고 다시 승인받아 주세요.");
  }
  say("연결 안 됨"); later();
}

async function check() {
  try {
    token ??= await invoke<string | null>("token_get");
    if (!token) return joinPage();
    const me = await api<{ state: string; name: string; code?: string }>("/api/me");
    tries = 0;
    if (me.state === "pending") { retryAt = Date.now() + 10_000; if (phase !== "pending") pendingPage(me.name, me.code ?? ""); return; }
    if (phase === "pending") { await win.hide(); void toast("승인됐어요", "이제 커넥터를 켜 두기만 하면 돼요. 트레이 아이콘에서 모집 화면을 열 수 있어요"); }
    phase = "on";
    await connect();
  } catch (e) { await failed(e); }
}

async function connect() {
  say("연결하는 중");
  const { ticket } = await api<{ ticket: string }>("/api/ticket", {});
  ws?.close(); // 확인이 겹쳐 두 번 들어와도 연결은 하나만 남긴다
  const me = (ws = new WebSocket(`${SERVER.replace(/^http/, "ws")}/api/ws?ticket=${ticket}`));
  alive = true;
  me.onopen = () => { if (ws !== me) return; tries = 0; sent = ""; count = 0; say("연결됨"); };
  me.onmessage = (e) => {
    if (ws !== me) return;
    alive = true;
    if (e.data === "pong") return;
    const m = JSON.parse(e.data);
    if (m.type === "status") { state = { character: m.character, picks: m.picks, rest: m.rest }; void invoke("show_rest", { on: m.rest }); say(); }
    else if (m.type === "alert") void toast(m.title, m.body);
    else if (m.type === "error") void toast("할 수 없어요", m.message);
  };
  me.onclose = (e) => lost(me, e.code);
}
function lost(me: WebSocket, code = 0) {
  if (ws !== me) return;
  ws = undefined; say("연결 안 됨");
  if (code === KICKED) { phase = "boot"; retryAt = 0; } else later();
}
const send = (m: object) => { if (ws?.readyState !== WebSocket.OPEN) return false; ws.send(JSON.stringify(m)); return true; };

// ---- 게임

const read = async (cmd: string): Promise<any> => { const d = JSON.parse(await invoke<string>("run_cli", { cmd })); if (d?.error) throw new Error(String(d.error)); return d; };
const maybe = (cmd: string) => read(cmd).catch(() => undefined);
let info: any, activity: any;

async function game(now: number) {
  const fast = now < fastUntil;
  if (!fast && count % 4) return;
  if (count % 4 === 0) {
    try { [info, activity] = await Promise.all([read("get_my_info"), maybe("get_activity")]); misses = 0; }
    catch (e) {
      if (String(e).includes("no-cli") && !askedCli) { askedCli = true; await cliPage(); }
      // 한 번 못 읽은 것으로 접속자에서 빼지 않는다
      if (++misses >= 2) { last = null; seen = start(); fastUntil = 0; post({ type: "game_off" }, now); say(); }
      return;
    }
  }
  const [growth, quests] = await Promise.all([maybe("get_growth_guide"), maybe("get_quests")]);
  const r = step(seen, { info, activity, growth, quests });
  seen = r.seen;
  if (seen.inRaid) fastUntil = now + RAID_TAIL;
  else if (now >= fastUntil) seen.raid = null; // 포기하고 나온 레이드
  if (!r.msg) return;
  last = r.msg;
  // 서버가 받았으면 지운다. 들고 있으면 다음 주에도 끝낸 것으로 보낸다
  if (post(r.msg, now)) seen.cleared = [];
  say();
}
/** 바뀌었을 때와 5분마다만 보낸다. 지금 서버가 아는 내용이면 true */
function post(m: object, now: number): boolean {
  const text = JSON.stringify(m);
  if (text === sent && now - sentAt < REPEAT) return true;
  if (!send(m)) return false;
  sent = text; sentAt = now;
  return true;
}

// ---- 박자: Rust가 5초마다 준다

let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    if (phase === "boot" || phase === "pending") { if (now >= retryAt) await check(); }
    else if (phase === "on") {
      if (!ws) { if (now >= retryAt) await check(); }
      else if (ws.readyState === WebSocket.CONNECTING) { if (count % 4 === 0 && !alive) { const me = ws; me.close(); lost(me); } alive = count % 4 !== 0 && alive; }
      else if (count % 4 === 0) { const me = ws; if (!alive) { me.close(); lost(me); } else { alive = false; me.send("ping"); } }
      await game(now);
    }
    count++;
  } finally { running = false; }
}
await listen("tick", () => void tick());

await listen<string>("menu", async ({ payload: id }) => {
  if (phase !== "on") { void invoke("show_rest", { on: false }); await win.show(); return win.setFocus(); }
  try {
    if (id === "rest") { if (!send({ type: "rest", on: !state?.rest })) { void invoke("show_rest", { on: !!state?.rest }); throw new Fail(0, "서버에 연결되지 않았어요. 잠시 뒤에 다시 해 주세요."); } }
    else if (id === "logout") {
      await api("/api/logout", {}).catch((e) => { if (e.status !== 401) throw e; });
      await invoke("token_clear");
      const me = ws; ws = undefined; me?.close();
      joinPage();
    } else {
      const { ticket } = await api<{ ticket: string }>("/api/ticket", {});
      await invoke("open_board", { ticket: id === "phone" ? `${ticket}~phone` : ticket });
    }
  } catch (e) { void toast("잘 안 됐어요", e instanceof Error ? e.message : String(e)); }
});

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target as HTMLFormElement, button = form.querySelector("button")!;
  button.disabled = true; why();
  try {
    if (form.id === "join") {
      const name = $<HTMLInputElement>("name").value.trim(), invite = $<HTMLInputElement>("invite").value.trim(), d = await maybe("get_my_info");
      const r = await api<{ token: string }>("/api/join", { invite, name, label: "Windows PC", info: { realm: d?.RealmName, job: d?.EnabledCombatJobDisplayName, level: d?.Level, cp: d?.CombatScore?.Value } });
      await invoke("token_set", { t: r.token });
      token = r.token;
      for (const k of ["name", "names", "settings"]) localStorage.removeItem(k);
    } else await api("/api/admin/claim", { code: $<HTMLInputElement>("admin").value });
    await check();
  } catch (x) { why(x instanceof Error ? x.message : String(x)); } finally { button.disabled = false; }
});
document.addEventListener("click", async (e) => {
  if ((e.target as HTMLElement).id !== "pick") return;
  try { await invoke("pick_cli"); await win.hide(); } catch (x) { why(String(x)); }
});

say();
void tick();
