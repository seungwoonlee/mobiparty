// Connector: reads character info from the game CLI, sends it to the party server,
// and shows a Windows notification when a party fills. The only input is the character name.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { TrayIcon } from "@tauri-apps/api/tray";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";

const INFO_INTERVAL_MS = 60_000;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const [SERVER, INVITE] = await invoke<[string, string]>("config");
const tray = await TrayIcon.getById("main");

let ws: WebSocket | undefined;
let infoTimer: number | undefined;
let gen = 0; // bumps on reconnect so stale sockets don't retry
let name = localStorage.getItem("name") ?? "";
let line = { conn: "연결 안 됨", game: "" };
const notified = new Set<string>(); // room ids already announced

const history = (): string[] => {
  const names: string[] = JSON.parse(localStorage.getItem("names") ?? "[]");
  const old = JSON.parse(localStorage.getItem("settings") ?? "null")?.name; // name saved by the previous version
  return old && !names.includes(old) ? [...names, old] : names;
};
const send = (m: object) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m));

// Hovering the tray icon shows this (Windows caps tooltips at ~127 chars).
function status(patch: Partial<typeof line>) {
  Object.assign(line, patch);
  const text = [`MobiParty · ${name || "캐릭터 미설정"}`, line.conn, line.game].filter(Boolean).join("\n");
  tray?.setTooltip(text.slice(0, 120));
  $("status").textContent = [line.conn, line.game].filter(Boolean).join(" · ");
}

async function notify(title: string, body: string) {
  if (!(await isPermissionGranted()) && (await requestPermission()) !== "granted") return;
  sendNotification({ title, body });
}

async function readInfo() {
  try {
    const d = JSON.parse(await invoke<string>("run_cli", { cmd: "get_my_info" }));
    if (d.error) throw new Error(d.message ?? d.error);
    const info = { level: d.Level, job: d.EnabledCombatJobDisplayName, score: d.CombatScore?.Value, resist: d.ArcaneResistance?.Value };
    send({ type: "info", ...info });
    status({ game: `${info.job} Lv${info.level} · 전투력 ${info.score?.toLocaleString()} · 마도 ${info.resist?.toLocaleString()}` });
  } catch {
    status({ game: "게임 정보 없음 (게임과 AI 커넥터 설정 확인)" });
  }
}

function connect(my = ++gen) {
  ws?.close();
  clearInterval(infoTimer);
  status({ conn: "연결 중…" });
  const sock = (ws = new WebSocket(`${SERVER.replace(/^http/, "ws")}/?client=connector&invite=${INVITE}&name=${encodeURIComponent(name)}`));
  sock.onopen = () => {
    status({ conn: "연결됨" });
    readInfo();
    infoTimer = setInterval(readInfo, INFO_INTERVAL_MS);
  };
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type !== "party_ready" || notified.has(m.room)) return;
    notified.add(m.room);
    notify("파티가 모였습니다", `${m.title}\n${m.members.join(", ")}`);
  };
  sock.onclose = () => {
    clearInterval(infoTimer);
    if (my !== gen) return;
    status({ conn: "서버 연결 끊김, 다시 시도 중" });
    setTimeout(() => my === gen && connect(my), 5000);
  };
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  name = $<HTMLInputElement>("name").value.trim();
  if (!name) return;
  localStorage.setItem("name", name);
  localStorage.setItem("names", JSON.stringify([name, ...history().filter((n) => n !== name)].slice(0, 5)));
  connect();
  getCurrentWindow().hide();
});

// Name box: last used name, older ones in the dropdown.
$<HTMLInputElement>("name").value = name || history()[0] || "";
$("history").innerHTML = history().map((n) => `<option value="${n.replace(/"/g, "&quot;")}"></option>`).join("");

if (name) connect(); // window stays hidden in the tray
else getCurrentWindow().show(); // first run: ask for the name once
status({});
