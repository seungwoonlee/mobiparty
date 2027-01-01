// 서버와 이어 두고, 누른 것을 보내고, 바뀐 조각만 다시 그린다.
import { seats } from "../src/rules";
import type { State } from "../src/state";
import { account, type Ctx } from "./account";
import { LOGO } from "./art";
import { countLine, esc, full, lack, meSheet, nf, parts, recruitSheet, visible } from "./board";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $("app"), dlg = $<HTMLDialogElement>("dlg"), toasts = $("toasts"), banner = $("banner");
let state: State | undefined, ws: WebSocket | undefined, tries = 0, timer = 0, jumpTo = "", pick = { id: "", floor: 0 };
const drawn = new Map<string, string>();

/** 창이 열려 있어도 그 위에 보이도록 popover로 띄운다 */
function toast(title: string, body = "", tier = "") {
  const t = document.createElement("div");
  t.className = "toast";
  t.innerHTML = `<button class="go" ${tier ? `data-a="jump" data-k="${esc(tier)}"` : ""}><span><b>${esc(title)}</b>${esc(body)}</span></button><button class="x" aria-label="닫기">×</button>`;
  t.querySelector<HTMLElement>(".x")!.onclick = () => t.remove();
  toasts.replaceChildren(t);
  toasts.hidePopover(); toasts.showPopover();
  setTimeout(() => t.remove(), 9_000);
}
const say = (text: string) => { banner.textContent = text; banner.hidden = !text; };

// ---- 그리기

function draw() {
  if (!state) return;
  const f = document.activeElement instanceof HTMLElement ? { ...document.activeElement.dataset } : {};
  if (!drawn.size) app.replaceChildren(); // 연결 안내 같은 앞 화면을 치운다
  for (const [name, html] of Object.entries(parts(state, Date.now()))) {
    if (drawn.get(name) === html && $(`s-${name}`)) continue;
    let el = $(`s-${name}`);
    if (!el) { el = document.createElement("div"); el.id = `s-${name}`; app.append(el); }
    const open = el.querySelector("details")?.open;
    el.innerHTML = html;
    if (open) el.querySelector("details")!.open = true;
    drawn.set(name, html);
  }
  if (f.a && document.activeElement === document.body) [...app.querySelectorAll<HTMLElement>(`[data-k="${CSS.escape(f.k ?? "")}"]`)].find((e) => e.dataset.a === f.a || (["join", "cancel"].includes(f.a!) && ["join", "cancel"].includes(e.dataset.a!)))?.focus({ preventScroll: true });
  if (jumpTo) { const id = jumpTo; jumpTo = ""; jump(id); }
}
/** 화면 전체를 다른 것으로 바꾼다 */
function screen(html: string) { drawn.clear(); state = undefined; dlg.close(); toasts.replaceChildren(); app.innerHTML = html; }
function jump(id: string) {
  const e = $(`p-${id}`);
  if (!e) return;
  e.scrollIntoView({ block: "start", behavior: "smooth" });
  e.classList.remove("flash"); void e.offsetWidth; e.classList.add("flash");
}

// ---- 연결

async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, body === undefined ? { signal: AbortSignal.timeout(15_000) } : { signal: AbortSignal.timeout(15_000), method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(v.error ?? "서버에 닿지 못했습니다. 잠시 뒤에 다시 해 주세요."), { status: r.status });
  return v;
}
const send = (m: object): boolean => {
  if (ws?.readyState !== WebSocket.OPEN) { toast("아직 연결되지 않았어요", "잠시 뒤에 다시 눌러 주세요"); return false; }
  ws.send(JSON.stringify(m));
  return true;
};

/** 살아 있는지 바로 확인한다 */
let probe = () => {};
function connect() {
  clearTimeout(timer);
  if (ws && ws.readyState <= WebSocket.OPEN) return;
  ws = undefined;
  const me = (ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`));
  let beat = 0, alive = true;
  me.onopen = () => {
    // 화면이 잠겼다 켜지면 끊긴 줄 모르는 연결이 남는다
    beat = window.setInterval(() => { if (!alive) { me.close(); return lost(); } alive = false; me.send("ping"); }, 20_000);
  };
  me.onmessage = (e) => {
    alive = true;
    if (e.data === "pong") return;
    const m = JSON.parse(e.data);
    if (m.type === "state") { tries = 0; say(""); state = m; draw(); }
    else if (m.type === "error") toast("할 수 없어요", m.message);
    else if (m.type === "device_added") { toast("새 기기가 연결됐어요", m.label); pages.added(); }
  };
  // 서버가 답이 없으면 닫힘 소식도 늦게 오므로 기다리지 않고 바로 다시 잇는다
  const lost = (code = 0) => {
    clearInterval(beat);
    if (ws !== me) return;
    ws = undefined;
    if (code === 4003) return void start();
    say("다시 연결하는 중이에요");
    timer = window.setTimeout(again, [1, 2, 5, 10][Math.min(tries++, 3)]! * 1_000);
  };
  me.onclose = (e) => lost(e.code);
  probe = () => {
    if (ws !== me || me.readyState !== WebSocket.OPEN) return;
    alive = false; me.send("ping");
    setTimeout(() => { if (!alive) { me.close(); lost(); } }, 3_000);
  };
}
/** 로그인이 풀려서 못 잇는 것이면 안내로 간다 */
async function again() {
  try { await api("/api/me"); } catch (e) { if ((e as { status?: number }).status === 401) return start(); }
  connect();
}
const wakeUp = () => { if (state && document.visibilityState === "visible") { tries = 0; probe(); connect(); } };
document.addEventListener("visibilitychange", wakeUp);
addEventListener("online", wakeUp);

// ---- 누르기

const copy = (text: string, done: string) => navigator.clipboard.writeText(text).then(() => toast(done, text), () => toast("복사하지 못했어요", text));
const openSheet = (html: string) => { dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); };
function sheet() {
  openSheet(recruitSheet(state!, pick.id, pick.floor, Date.now()));
  const r = $<HTMLInputElement>("rng");
  r.oninput = () => { pick.floor = +r.value; $("val").textContent = nf(pick.floor); $("can").innerHTML = countLine(state!, pick.id, pick.floor); };
}

const acts: Record<string, (k: string, b: HTMLElement) => void> = {
  join: (tier) => send({ type: "join", tier }),
  cancel: (tier) => send({ type: "cancel", tier }),
  stop: (tier) => send({ type: "stop", tier }),
  made: (tier) => { if (send({ type: "made", tier })) toast("명단을 정리했어요"); },
  names: (k) => copy(state!.lists.find((l) => l.tier === k)!.joined.filter((j) => j.member !== state!.me.member).map((j) => j.name).join(", "), "이름을 복사했어요"),
  call: (k) => { const t = state!.tiers.find((t) => t.id === k)!; copy(`${full(t)} ${lack(seats(t, state!.lists.find((l) => l.tier === k)!.joined).missing)} 구해요. 접속하면 바로 갈 수 있어요!`, "부르는 문구를 복사했어요"); },
  jump: (k, b) => { b.closest(".toast")?.remove(); jump(k); },
  recruit: () => {
    const s = state!, can = [...visible(s, Date.now()), ...s.tiers].find((t) => s.me.chars.some((c) => c.cp >= t.min && c.resist >= t.resist));
    if (!can) return toast("모집할 수 있는 곳이 없어요", "전투력이나 마도 저항이 모자라요");
    pick = { id: can.id, floor: can.rec }; sheet();
  },
  pick: (id) => { pick = { id, floor: state!.tiers.find((t) => t.id === id)!.rec }; sheet(); },
  rec: () => { const r = $<HTMLInputElement>("rng"); r.value = String(state!.tiers.find((t) => t.id === pick.id)!.rec); r.dispatchEvent(new Event("input")); },
  start: () => { if (send({ type: "recruit", tier: pick.id, floor: pick.floor })) { dlg.close(); jumpTo = pick.id; } },
  me: () => openSheet(meSheet(state!, Date.now())),
  done: (dungeon, b) => { const on = b.getAttribute("aria-pressed") !== "true"; if (send({ type: "done", char: +b.dataset.c!, dungeon, on })) b.setAttribute("aria-pressed", String(on)); },
  forget: (_, b) => { if (confirm("이 캐릭터를 지울까요? 다시 접속하면 새로 기억합니다.") && send({ type: "forget", char: +b.dataset.c! })) b.closest(".char")!.remove(); },
  save: () => {
    for (const i of dlg.querySelectorAll<HTMLInputElement>("[data-n]")) { const c = state!.me.chars.find((c) => c.id === +i.dataset.n!); if (c && c.name !== i.value.trim() && !send({ type: "name", char: c.id, name: i.value })) return; }
    const on = $<HTMLInputElement>("rest").checked;
    if (on !== state!.me.rest && !send({ type: "rest", on })) return;
    dlg.close();
  },
  close: () => dlg.close(),
};
const ctx: Ctx = { api, toast, screen, openSheet, start, state: () => state, close: () => dlg.close() };
const pages = account(ctx);
Object.assign(acts, pages.acts);
document.addEventListener("click", (e) => {
  if (e.target === dlg) return dlg.close();
  const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-a]");
  if (b) acts[b.dataset.a!]?.(b.dataset.k ?? "", b);
});

// ---- 시작

async function start() {
  say("");
  // 커넥터의 "기기 연결"은 입장권 뒤에 ~phone을 붙인다
  const [hash = "", go] = location.hash.slice(1).split("~");
  try {
    if (location.pathname === "/open" && hash) { history.replaceState(null, "", "/"); await api("/api/open", { ticket: hash }); }
    else if (hash && location.pathname !== "/link") { jumpTo = decodeURIComponent(hash); history.replaceState(null, "", "/"); }
    await api("/api/me");
    if (location.pathname !== "/") history.replaceState(null, "", "/");
  } catch (e) {
    const { status, message } = e as { status?: number; message: string };
    if (status === 401) { ws = undefined; return pages.link(location.pathname === "/link" ? hash : "", message); }
    if (status) return screen(`${LOGO}<p class="extra">${esc(message)}</p>`);
    say("다시 연결하는 중이에요");
    timer = window.setTimeout(start, 3_000);
    return;
  }
  connect();
  if (go === "phone") acts.addphone!("", document.createElement("button"));
}
addEventListener("hashchange", () => { if (location.hash.length > 1) { jumpTo = decodeURIComponent(location.hash.slice(1)); history.replaceState(null, "", "/"); draw(); } });
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.jump) { jumpTo = e.data.jump; draw(); } });
start();
