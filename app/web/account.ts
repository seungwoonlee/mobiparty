// 휴대폰 연결과 알림 켜기, 내 기기, 길드 관리
import qrcode from "qrcode-generator";
import type { Tier } from "../src/rules";
import type { State } from "../src/state";
import { jobIcon, LOGO } from "./art";
import { esc, full, nf } from "./board";

export type Ctx = {
  api: <T = any>(path: string, body?: unknown) => Promise<T>; toast: (title: string, body?: string) => void; screen: (html: string) => void; openSheet: (html: string) => void;
  start: () => void; state: () => State | undefined; close: () => void;
};
type Act = (k: string, b: HTMLElement) => void | Promise<void>;
type Row = { id: number; name: string; state: "pending" | "active"; admin: boolean; code?: string; existing?: boolean; devices: number; info?: { realm?: string; job?: string; cp?: number } };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const ua = navigator.userAgent, ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1), ios = ipad || /iPhone/.test(ua);
const alone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
const canPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function deviceName(): Promise<string> {
  if (ios) return ipad ? "아이패드" : "아이폰";
  const d = (navigator as { userAgentData?: { getHighEntropyValues(k: string[]): Promise<{ model?: string }> } }).userAgentData;
  const model = await d?.getHighEntropyValues(["model"]).then((v) => v.model, () => "");
  return /Android/.test(ua) ? `안드로이드${model ? ` (${model})` : ""}` : /Windows/.test(ua) ? "Windows 브라우저" : "브라우저";
}
const limit = <T>(p: Promise<T>): Promise<T> => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("응답이 없어요. 화면을 닫았다가 다시 열어 주세요.")), 15_000))]);
/** 사파리는 누른 직후에만 물어볼 수 있어 허용 창부터 띄운다 */
async function pushOn(c: Ctx) {
  const ok = await Notification.requestPermission();
  if (ok !== "granted") throw new Error("알림이 막혀 있어요. 기기 설정에서 MobiParty(또는 브라우저) 알림을 허용해 주세요.");
  await limit(navigator.serviceWorker.register("/sw.js"));
  const reg = await limit(navigator.serviceWorker.ready), { key } = await c.api<{ key: string | null }>("/api/push");
  if (!key) throw new Error("서버에 알림 준비가 되어 있지 않아요. 길드장에게 알려 주세요.");
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  const sub = await limit(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (x) => x.charCodeAt(0)) }));
  await c.api("/api/push", { subscription: sub.toJSON() });
}

const HOME = `<div class="steps"><div><svg viewBox="0 0 48 48" aria-hidden="true"><rect x="11" y="19" width="26" height="23" rx="4" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 30V6m-8 8 8-8 8 8" fill="none" stroke="#8db8ff" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round"/></svg><span>사파리에서 <b>공유</b> 누르기</span></div><div><svg viewBox="0 0 48 48" aria-hidden="true"><rect x="7" y="7" width="34" height="34" rx="8" fill="none" stroke="currentColor" stroke-width="3"/><path d="M24 15v18M15 24h18" stroke="#86ddb0" stroke-width="3.500" stroke-linecap="round"/></svg><span><b>홈 화면에 추가</b> 누르기</span></div><div><img src="/icon-180.png" alt="" width="44" height="44"><span>홈 화면에 생긴 <b>MobiParty</b> 열기</span></div></div>`;
const HELP = `<ul class="help"><li><b>방해금지</b>가 켜져 있으면 알림이 보이지 않아요. 끄거나, 방해금지 예외에 ${ios ? "MobiParty" : "쓰는 브라우저"}를 넣어 주세요.</li>${/Android/.test(ua) ? "<li>크롬에 <b>스팸일 수 있음</b>이 뜨면 눌러서 펼친 뒤 <b>항상 허용</b>을 골라 주세요.</li>" : ""}<li>기기 설정의 알림에서 ${ios ? "MobiParty" : "브라우저"}가 허용되어 있는지 확인해 주세요.</li></ul>`;
const ago = (at: number) => { const m = Math.floor((Date.now() - at) / 60_000); return m < 60 ? "방금" : m < 1_440 ? `${Math.floor(m / 60)}시간 전` : `${Math.floor(m / 1_440)}일 전`; };

export function account(c: Ctx) {
  const fail = (e: unknown) => c.toast("잘 안 됐어요", (e as Error).message);
  /** 누르는 동안 단추를 잠가 두 번 눌리지 않게 한다 */
  const busy = (fn: Act): Act => async (k, b) => { const x = b as HTMLButtonElement; x.disabled = true; try { await fn(k, b); } catch (e) { fail(e); } finally { x.disabled = false; } };
  let clock = 0;

  // ---- 휴대폰 첫 화면
  function link(code: string, why = "") {
    const box = (html: string) => c.screen(`${LOGO}${html}`);
    if (ios && !alone) return box(`<h2 class="big">먼저 홈 화면에 추가해 주세요</h2><p class="muted">${ipad ? "아이패드" : "아이폰"}은 이렇게 해야 알림을 받을 수 있어요.</p>${HOME}${/^\d{6}$/.test(code) ? `<p>열린 화면에 이 번호를 적어 주세요</p><p class="code">${code}</p>` : ""}`);
    box(`<h2 class="big">이 기기를 연결할까요?</h2><p class="muted">PC의 MobiParty 모집 화면에서 <b>내 캐릭터 → 내 기기와 알림 → 휴대폰 연결</b>을 누르면 번호가 나와요.</p><div class="linkrow"><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6자리 번호" aria-label="6자리 번호" value="${/^\d{6}$/.test(code) ? code : ""}"><button class="btn fire" data-a="link">연결하기</button></div>${why && why !== "다시 연결해 주세요." ? `<p class="extra">${esc(why)}</p>` : ""}`);
  }
  const askPush = () => c.screen(`${LOGO}<h2 class="big">연결됐어요 🎉</h2>${canPush ? `<p>같이 갈 사람이 모이면 이 기기로 알려 드릴게요. 게임을 하지 않을 때는 오지 않아요.</p><div class="acts"><button class="btn plain" data-a="enter">나중에</button><button class="btn fire" data-a="pushfirst">알림 켜기</button></div>` : `<p>이 브라우저는 알림을 받을 수 없어요. 모집 화면은 그대로 쓸 수 있어요.</p><div class="acts"><button class="btn fire" data-a="enter">모집 화면 열기</button></div>`}`);

  // ---- 내 기기와 알림
  async function devices() {
    clearInterval(clock);
    const [{ devices }, push] = await Promise.all([c.api<{ devices: { id: number; kind: string; label: string; seenAt: number; current: boolean }[] }>("/api/devices"), c.api<{ on: boolean }>("/api/push")]);
    const pc = devices.some((d) => d.current && d.kind === "connector"); // 커넥터가 연 창. 알림은 커넥터가 띄운다
    c.openSheet(`<h2>내 기기와 알림</h2>${devices.map((d) => `<div class="row"><span>${d.kind === "connector" ? "🖥️" : "📱"} ${esc(d.label)}${d.current ? " <b>(이 기기)</b>" : ""}<br><span class="muted">${ago(d.seenAt)} 사용</span></span>${d.current ? "" : `<button class="btn plain" data-a="revoke" data-k="${d.id}" data-t="${esc(d.label)}">끊기</button>`}</div>`).join("")}
<div class="row"><span>🔔 이 기기의 알림<br><span class="muted">${pc ? "연결한 휴대폰이 없으면 이 PC에 커넥터가 알려 드려요" : push.on ? "켜져 있어요" : canPush ? "꺼져 있어요" : ios && !alone ? "홈 화면에 추가한 아이콘으로 열면 켤 수 있어요" : "이 브라우저는 알림을 받을 수 없어요"}</span></span>${pc ? "" : push.on ? '<button class="btn plain" data-a="pushtest">시험</button><button class="btn plain" data-a="pushoff">끄기</button>' : canPush ? '<button class="btn" data-a="pushon">켜기</button>' : ""}</div>
<div class="acts"><button class="btn fire" data-a="addphone">📱 휴대폰 연결</button></div><div class="chips"><button class="link" data-a="logout">이 기기에서 로그아웃</button><button class="link danger" data-a="leave">길드에서 탈퇴</button></div><div class="acts"><button class="btn plain" data-a="close">닫기</button></div>`);
  }
  async function addPhone() {
    const { code, url, expiresAt } = await c.api<{ code: string; url: string; expiresAt: number }>("/api/device/code", {}), qr = qrcode(0, "M");
    qr.addData(url); qr.make();
    c.openSheet(`<h2>휴대폰 연결</h2><p class="muted">휴대폰 카메라로 찍거나, 휴대폰에서 <b>${esc(new URL(url).host)}</b>을 열고 번호를 적어 주세요.</p><div class="qr">${qr.createSvgTag({ cellSize: 5, margin: 12, scalable: true })}</div><p class="code">${code}</p><p class="muted center" id="left"></p><div class="acts"><button class="btn plain" data-a="devices">뒤로</button></div>`);
    const tick = () => {
      const el = $("left"), s = Math.ceil((expiresAt - Date.now()) / 1_000);
      if (!el) return clearInterval(clock);
      el.textContent = s > 0 ? `${Math.floor(s / 60)}분 ${s % 60}초 안에 연결해 주세요` : "시간이 지났어요. 뒤로 가서 다시 눌러 주세요";
      if (s <= 0) clearInterval(clock);
    };
    clearInterval(clock); clock = window.setInterval(tick, 1_000); tick();
  }

  // ---- 길드 관리
  async function admin() {
    const { members } = await c.api<{ members: Row[] }>("/api/admin/members"), wait = members.filter((m) => m.state === "pending"), on = members.filter((m) => m.state === "active"), me = c.state()?.me.member;
    c.openSheet(`<h2>길드 관리</h2><h3 class="sub">가입 신청 ${wait.length}건</h3>${wait.map((m) => `<div class="row"><span><b>${esc(m.name)}</b> ${m.info?.job ? `${jobIcon(m.info.job)} ${esc(m.info.job)}` : ""}${m.info?.cp ? ` ${nf(m.info.cp)}` : ""}${m.info?.realm ? ` <span class="muted">${esc(m.info.realm)}</span>` : ""}<br>확인 번호 <b class="num">${esc(m.code ?? "")}</b>${m.existing ? '<br><span class="danger">이미 있는 이름이에요. 승인하면 그 회원의 새 PC로 연결돼요</span>' : ""}</span><button class="btn plain" data-a="reject" data-k="${m.id}">거절</button><button class="btn fire" data-a="approve" data-k="${m.id}" data-e="${m.existing ? 1 : ""}">승인</button></div>`).join("") || '<p class="muted">기다리는 신청이 없어요.</p>'}${wait.length ? '<p class="muted">본인이 카톡으로 보낸 번호와 같은지 꼭 확인해 주세요.</p>' : ""}
<h3 class="sub">길드원 ${on.length}명</h3>${on.map((m) => `<div class="row"><span>${esc(m.name)}${m.admin ? " 🔑" : ""} <span class="muted">기기 ${m.devices}대</span></span>${m.id === me ? "" : `<button class="link" data-a="role" data-k="${m.id}" data-e="${m.admin ? "" : 1}">${m.admin ? "관리자 빼기" : "관리자로"}</button><button class="link danger" data-a="kick" data-k="${m.id}" data-t="${esc(m.name)}">내보내기</button>`}</div>`).join("")}
<h3 class="sub">던전과 전투력</h3>${(c.state()?.tiers ?? []).map(tierForm).join("")}${tierForm()}<div class="acts"><button class="btn plain" data-a="close">닫기</button></div>`);
  }
  function tierForm(t?: Tier): string {
    const n = (k: "min" | "rec" | "over" | "resist", label: string) => `<label>${label}<input data-f="${k}" type="number" inputmode="numeric" min="0" step="500" value="${t?.[k] ?? ""}"></label>`;
    const opt = (v: string | number, label: string, on: boolean) => `<option value="${v}"${on ? " selected" : ""}>${label}</option>`;
    return `<details class="tier"${t ? ` data-id="${esc(t.id)}"` : ""}><summary>${t ? `${esc(full(t))} <span class="muted">${nf(t.min)} / ${nf(t.rec)} / ${nf(t.over)}</span>` : "＋ 새 난이도 넣기"}</summary><div class="grid"><label>던전<input data-f="name" maxlength="20" value="${esc(t?.name ?? "")}"></label><label>난이도<input data-f="tier" maxlength="20" value="${esc(t?.tier ?? "")}"></label>${n("min", "최소 전투력")}${n("rec", "권장 전투력")}${n("over", "압도 전투력")}${n("resist", "마도 저항")}<label>인원<select data-f="size">${opt(4, "4인", t?.size !== 8)}${opt(8, "8인", t?.size === 8)}</select></label><label>종류<select data-f="kind">${opt("raid", "레이드", t?.kind !== "abyss")}${opt("abyss", "어비스", t?.kind === "abyss")}</select></label></div><div class="acts">${t ? `<button class="btn plain danger" data-a="tierdel" data-k="${esc(t.id)}" data-t="${esc(full(t))}">지우기</button>` : ""}<button class="btn" data-a="tiersave">${t ? "고치기" : "넣기"}</button></div></details>`;
  }
  const after = (path: string, body: (k: string, b: HTMLElement) => object | null, done: string, next = admin): Act => busy(async (k, b) => { const v = body(k, b); if (!v) return; try { await c.api(path, v); c.toast(done); } finally { await next(); } });

  const acts: Record<string, Act> = {
    link: busy(async () => { await c.api("/api/device/link", { code: $<HTMLInputElement>("code").value.trim(), label: await deviceName() }); history.replaceState(null, "", "/"); askPush(); }),
    enter: () => c.start(),
    pushfirst: busy(async () => {
      await pushOn(c); await c.api("/api/push/test", {});
      c.screen(`${LOGO}<h2 class="big">방금 시험 알림을 보냈어요</h2><p>화면에 알림이 보였나요?</p><div class="acts"><button class="btn plain" data-a="unseen">안 보여요</button><button class="btn fire" data-a="enter">보였어요</button></div>`);
    }),
    unseen: () => c.screen(`${LOGO}<h2 class="big">이것을 확인해 주세요</h2>${HELP}<div class="acts"><button class="btn plain" data-a="enter">나중에</button><button class="btn fire" data-a="pushfirst">다시 보내기</button></div>`),
    devices: busy(devices), addphone: busy(addPhone),
    pushon: busy(async () => { await pushOn(c); await c.api("/api/push/test", {}); await devices(); c.toast("시험 알림을 보냈어요", "안 보이면 방해금지를 확인해 주세요"); }),
    pushtest: busy(async () => { await c.api("/api/push/test", {}); c.toast("시험 알림을 보냈어요", "안 보이면 방해금지를 확인해 주세요"); }),
    pushoff: busy(async () => { await c.api("/api/push/off", {}); await (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.unsubscribe(); await devices(); }),
    revoke: after("/api/device/revoke", (k, b) => (confirm(`${b.dataset.t} 연결을 끊을까요?`) ? { id: +k } : null), "연결을 끊었어요", devices),
    logout: busy(async () => { if (!confirm("이 기기에서 로그아웃할까요? 다시 쓰려면 번호로 연결해야 합니다.")) return; await c.api("/api/logout", {}); c.close(); c.start(); }),
    leave: busy(async () => { if (!confirm("정말 탈퇴할까요? 내 캐릭터와 기기 연결이 모두 지워집니다.") || !confirm("지운 것은 되돌릴 수 없습니다. 탈퇴합니다.")) return; await c.api("/api/leave", {}); c.close(); c.start(); }),
    admin: busy(admin),
    approve: after("/api/admin/approve", (k, b) => (!b.dataset.e || confirm("이미 있는 회원의 새 PC로 연결합니다. 본인이 맞는지 확인하셨나요?") ? { id: +k, existing: !!b.dataset.e } : null), "승인했어요"),
    reject: after("/api/admin/reject", (k) => ({ id: +k }), "거절했어요"),
    role: after("/api/admin/role", (k, b) => ({ id: +k, admin: !!b.dataset.e }), "바꿨어요"),
    kick: after("/api/admin/remove", (k, b) => (confirm(`${b.dataset.t} 님을 내보낼까요? 모든 기기 연결이 바로 끊깁니다.`) ? { id: +k } : null), "내보냈어요"),
    tierdel: after("/api/admin/tier/remove", (k, b) => (confirm(`${b.dataset.t}을(를) 지울까요? 이곳의 "갈래요"와 모집도 사라집니다.`) ? { id: k } : null), "지웠어요"),
    // 잘못 적었을 때 적던 것이 사라지지 않게 성공했을 때만 다시 그린다
    tiersave: busy(async (_, b) => {
      const box = b.closest<HTMLElement>(".tier")!, v = Object.fromEntries([...box.querySelectorAll<HTMLInputElement>("[data-f]")].map((i) => [i.dataset.f!, ["name", "tier", "kind"].includes(i.dataset.f!) ? i.value : Number(i.value)]));
      await c.api("/api/admin/tier", { ...v, id: box.dataset.id });
      c.toast("저장했어요"); setTimeout(() => admin().catch(fail), 150); // 새 표가 도착한 뒤에 그린다
    }),
  };
  /** 휴대폰이 연결되면 QR 창을 기기 목록으로 바꾼다 */
  const added = () => { if ($("left")) devices().catch(fail); };
  return { link, acts, added };
}
