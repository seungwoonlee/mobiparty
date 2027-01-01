// 모집 화면을 글자로 만든다. 화면을 직접 건드리지 않아 시험할 수 있다.
import { canEnter, pickChar, roleOf, seats, weekOk, type Char, type Role, type Slot, type Tier } from "../src/rules";
import type { State } from "../src/state";
import { art, camp, face, jobIcon, type Who } from "./art";

type List = State["lists"][number];
const ROLE: Record<Role, string> = { 탱: "탱커", 힐: "힐러", 딜: "딜러" };
const TYPES: [string, (t: Tier) => boolean][] = [["레이드 4인", (t) => t.kind === "raid" && t.size === 4], ["레이드 8인", (t) => t.kind === "raid" && t.size === 8], ["어비스", (t) => t.kind === "abyss"]];

export const nf = (n: number): string => n.toLocaleString("ko-KR");
export const esc = (s: string): string => s.replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);
export const full = (t: Tier): string => `${t.name} ${t.tier}`;
const nm = (c: Char) => esc(c.name || `${c.job} 부캐`);
const whoIs = (c: Char) => (c.name ? `${nm(c)}(${esc(c.job)})` : nm(c));
const list = (s: State, t: Tier): List => s.lists.find((l) => l.tier === t.id)!;
const inIt = (s: State, l: List) => l.joined.some((j) => j.member === s.me.member);
/** 내가 들어갈 캐릭터. 모집이 있으면 모집 하한, 없으면 최소 전투력 */
const mine = (s: State, t: Tier, now: number) => pickChar(s.me.chars, s.me.current, t, list(s, t).recruit?.floor ?? t.min, now);
/** 지금 접속한 캐릭터, 없으면 마지막으로 접속한 캐릭터가 맨 앞 */
export const myChars = (s: State): Char[] => s.me.chars.toSorted((a, b) => +(b.id === s.me.current) - +(a.id === s.me.current) || b.seenAt - a.seenAt);

export function lack(missing: Slot[]): string {
  const n = new Map<Slot, number>();
  for (const r of missing) n.set(r, (n.get(r) ?? 0) + 1);
  return [...n].map(([r, k]) => (r === "무" ? `역할 무관 ${k}명` : `${ROLE[r]} ${k}명`)).join(", ");
}

/** 펼쳐 보일 곳: 던전마다 내가 갈 수 있는 가장 높은 난이도, 지금 가능한 가장 높은 난이도, 누가 눌렀거나 모집하는 곳 */
export function visible(s: State, now: number): Tier[] {
  const show = new Set<Tier>();
  for (const dungeon of new Set(s.tiers.map((t) => t.dungeon))) {
    const top = s.tiers.filter((t) => t.dungeon === dungeon).sort((a, b) => b.order - a.order);
    for (const t of [top.find((t) => s.me.chars.some((c) => canEnter(c, t, t.rec, now))), top.find((t) => list(s, t).mine)]) if (t) show.add(t);
  }
  for (const t of s.tiers) if (list(s, t).joined.length || list(s, t).recruit) show.add(t);
  const score = (t: Tier) => { const l = list(s, t); return l.joined.length ? seats(t, l.joined).missing.length : l.possible ? 50 : 90; };
  return [...show].sort((a, b) => score(a) - score(b) || b.rec - a.rec);
}

const seatBox = (slot: Slot, label: string, c: Who | null, me = false) => {
  const r = c ? roleOf(c.job) : slot;
  return `<div class="seat ${r}${c ? " on" : ""}${me ? " mine" : ""}"${c ? ` title="${ROLE[r as Role]}, ${esc(c.job)}"` : ""}>${c ? face(c) : `<i>${r === "무" ? "" : r}</i>`}<span>${label}</span></div>`;
};

function place(s: State, t: Tier, now: number): string {
  const l = list(s, t), { filled, slots, extra, missing } = seats(t, l.joined), n = l.joined.length, me = inIt(s, l), c = mine(s, t, now), done = !missing.length, off = s.me.status === "offline" || s.me.status === "game_off";
  const left = missing[0], say = done ? `<b>🎉 ${t.size}명 모였어요</b>`
    : n ? (missing.length === 1 ? `<b>🔥 ${left === "무" ? "" : `${ROLE[left as Role]} `}1명만 더 있으면 돼요</b>` : `${n}명 모임, ${lack(missing)} 더 필요`)
    : l.possible ? "✨ 지금 바로 갈 수 있어요" : l.fit < t.size ? `조건에 맞는 접속자 ${l.fit}명, ${t.size - l.fit}명 부족` : "맞는 역할이 모자라요";
  const extraLine = (html: string) => `<p class="extra">${html}</p>`;
  return `<section class="place ${done ? "full" : ""}" id="p-${esc(t.id)}"><div class="line">${art(t.dungeon)}<div class="what"><h3>${esc(t.name)}<span>${esc(t.tier)}</span></h3><p class="state">${say}</p></div>${
    c || me ? `<button class="btn ${me || (!n && !l.possible) ? "plain" : "fire"}" data-a="${me ? "cancel" : "join"}" data-k="${esc(t.id)}" aria-label="${esc(full(t))} ${me ? "취소" : "갈래요"}"${!me && off ? " disabled" : ""}>${me ? "취소" : "갈래요"}</button>` : ""}</div>${
    n ? `<div class="seats">${slots.map((r, i) => { const j = filled[i]; return j ? seatBox(r, esc(j.name), j, j.member === s.me.member) : seatBox(r, r === "무" ? "빈자리" : "기다려요", null); }).join("")}</div>` : ""}${
    extra.length ? extraLine(`역할이 겹친 사람: ${extra.map((j) => `${esc(j.name)}(${esc(j.job)})`).join(", ")}`) : ""}${
    l.recruit ? extraLine(`📣 ${esc(l.recruit.by)} 모집, 전투력 ${nf(l.recruit.floor)} 이상${me || l.recruit.member === s.me.member ? ` <button class="link" data-a="stop" data-k="${esc(t.id)}">모집 끝내기</button>` : ""}`) : ""}${
    !me && c && c.id !== s.me.current && !off ? extraLine(`${whoIs(c)}로 갈 수 있어요`) : ""}${
    l.call.length ? extraLine(`💤 접속하면 갈 수 있는 사람: ${l.call.map((j) => `${esc(j.name)}(${esc(j.job)})`).join(", ")} <button class="link" data-a="call" data-k="${esc(t.id)}">부르는 문구 복사</button>`) : ""}${
    done ? `<div class="roster"><b>게임에서 파티를 만들어 주세요</b>${filled.map((j) => `<span>${esc(j!.name)} ${jobIcon(j!.job)} ${esc(j!.job)}</span>`).join("")}</div>${
      me ? `<div class="done"><button class="btn plain" data-a="names" data-k="${esc(t.id)}">이름 복사</button><button class="btn fire" data-a="made" data-k="${esc(t.id)}">게임에서 만들었어요</button></div>` : ""}` : ""}</section>`;
}

/** 갈 수 없는 까닭. 갈 수 있으면 빈 글자 */
function reason(s: State, t: Tier, now: number): string {
  const cs = s.me.chars, floor = list(s, t).recruit?.floor ?? t.min;
  if (!cs.length) return `전투력 ${nf(floor)} 필요`;
  if (cs.some((c) => canEnter(c, t, floor, now))) return "";
  const fresh = cs.filter((c) => weekOk(c, t, now));
  return !fresh.length ? "이번 주에 끝냄" : fresh.some((c) => c.cp >= floor) ? `마도 저항 ${nf(t.resist)} 필요` : `전투력 ${nf(floor)} 필요`;
}

/** 화면을 조각으로 나눠 준다. 바뀐 조각만 갈아 끼우면 펼친 것과 움직임이 끊기지 않는다 */
export function parts(s: State, now: number): Record<string, string> {
  const me = myChars(s), cur = me[0], show = visible(s, now), rest = s.tiers.filter((t) => !show.includes(t)), here = s.online.filter((p) => !p.off), blank = me.find((c) => !c.name);
  const off = s.me.status === "offline" ? "PC에서 커넥터를 켜면 \"갈래요\"를 누를 수 있어요" : s.me.status === "game_off" ? "게임에 접속하면 \"갈래요\"를 누를 수 있어요" : "";
  return {
    top: `<header class="top"><h1>MobiParty</h1><button class="me" data-a="me" aria-label="내 캐릭터 보기">${cur
      ? `${face({ name: cur.name || s.me.name, job: cur.job })}<span><b>${esc(cur.name || s.me.name)}</b> ${jobIcon(cur.job)} ${esc(cur.job)}${s.me.rest ? " 😴 오늘은 쉬기" : ""}<small>전투력 ${nf(cur.cp)}, 마도 저항 ${nf(cur.resist)}</small></span>`
      : `<span><b>${esc(s.me.name)}</b>${s.me.rest ? " 😴 오늘은 쉬기" : ""}<small>게임에 접속하면 캐릭터를 기억해요</small></span>`}</button></header>`,
    camp: camp(here),
    wait: s.me.waiting ? `<div class="ask flag"><span>📮 가입 신청이 ${s.me.waiting}건 있어요</span><button class="btn" data-a="admin">확인하기</button></div>` : "",
    ask: off ? `<div class="ask flag"><span>💤 ${off}</span></div>` : blank ? `<div class="ask"><span>👋 새로 접속한 ${esc(blank.job)} 캐릭터의 이름을 알려 주세요</span><button class="btn" data-a="me">이름 적기</button></div>` : "",
    head: `<div class="head"><h2>어디 갈래요?</h2><button class="btn" data-a="recruit"${off ? " disabled" : ""}>📣 파티 모집</button></div>`,
    places: show.map((t) => place(s, t, now)).join(""),
    others: rest.length ? `<details><summary>다른 난이도 ${rest.length}곳</summary>${rest.map((t) => { const r = reason(s, t, now); return `<div class="fold">${r ? "" : `<button class="btn" data-a="join" data-k="${esc(t.id)}" aria-label="${esc(full(t))} 갈래요"${off ? " disabled" : ""}>갈래요</button>`}<span>${esc(full(t))}</span><span class="muted">${r}</span></div>`; }).join("")}</details>` : "",
    online: `<section class="online"><h2>접속 중 ${here.length}명</h2><div class="people">${s.online.map((p) => `<span class="who ${p.job ? roleOf(p.job) : ""}${p.off ? " off" : ""}">${p.job ? face(p) : ""}${esc(p.name)} <i>${esc(p.job)}</i><em>${p.off ? "게임 꺼짐" : nf(p.cp)}</em></span>`).join("")}</div></section>`,
  };
}
export const render = (s: State, now: number): string => Object.values(parts(s, now)).join("");

/** 이 하한이면 접속자 가운데 몇 명이 갈 수 있는지 */
export function countLine(s: State, id: string, floor: number): string {
  const can = s.lists.find((l) => l.tier === id)!.fits.filter(([, cp]) => cp >= floor), n = (r: Role) => can.filter(([x]) => x === r).length;
  return `<b>접속자 ${s.online.filter((p) => !p.off).length}명 중 ${can.length}명이 갈 수 있어요</b><br>탱커 ${n("탱")}, 힐러 ${n("힐")}, 딜러 ${n("딜")}`;
}
export function recruitSheet(s: State, id: string, floor: number, now: number): string {
  const t = s.tiers.find((t) => t.id === id)!, taken = list(s, t).recruit;
  const block = (x: Tier) => (pickChar(s.me.chars, s.me.current, x, x.min, now) ? "" : reason(s, x, now) || "갈 수 없음");
  const names = new Set(s.tiers.filter((x) => x.kind === "abyss").map((x) => x.name));
  return `<div class="pickhead">${art(t.dungeon)}<h2>어디로 모집할까요?</h2></div><div class="pick">${TYPES.map(([label, is]) => [label, s.tiers.filter(is)] as const).filter(([, ts]) => ts.length).map(([label, ts]) => `<span>${label}</span><div>${ts.map((x) => `<button class="chip" data-a="pick" data-k="${esc(x.id)}" aria-pressed="${x === t}"${block(x) ? ` disabled title="${block(x)}"` : ""}>${esc(x.kind === "abyss" && names.size === 1 ? x.tier : full(x))}</button>`).join("")}</div>`).join("")}</div>
<label for="rng">전투력 하한</label><br><output id="val" for="rng">${nf(floor)}</output><input id="rng" type="range" min="${t.min}" max="${t.over}" step="500" value="${floor}"><div class="marks"><span>최소 ${nf(t.min)}</span><button class="link" data-a="rec">권장 ${nf(t.rec)}</button><span>압도 ${nf(t.over)}</span></div>
<div class="can" id="can">${countLine(s, id, floor)}</div><p class="muted">${taken && taken.member !== s.me.member ? `${esc(taken.by)} 님이 이미 모집하고 있어요. 닫고 "갈래요"를 눌러 주세요.` : t.resist ? `마도 저항 ${nf(t.resist)} 이상은 자동으로 확인합니다.` : "마도 저항 조건이 없는 곳입니다."}</p>
<div class="acts"><button class="btn plain" data-a="close">닫기</button><button class="btn fire" data-a="start"${taken && taken.member !== s.me.member ? " disabled" : ""}>${esc(full(t))} 모집</button></div>`;
}

export function meSheet(s: State, now: number): string {
  const dungeons = [...new Map(s.tiers.map((t) => [t.dungeon, t])).values()];
  return `<h2>내 캐릭터</h2><p class="muted">접속할 때마다 저절로 기억합니다. 이름만 적어 주세요.</p>${myChars(s).map((c) => `<div class="char"><label><span>${jobIcon(c.job)} ${esc(c.job)}${c.id === s.me.current ? ", 접속 중" : ""}, 전투력 ${nf(c.cp)}, 마도 저항 ${nf(c.resist)}</span><input data-n="${c.id}" value="${esc(c.name)}" placeholder="캐릭터 이름" maxlength="12" autocomplete="off"></label><details><summary>이번 주 끝낸 곳</summary><div class="chips">${dungeons.map((t) => { const on = !weekOk({ ...c, raidLeft: null, abyssLeft: null }, t, now); return `<button class="chip" data-a="done" data-c="${c.id}" data-k="${esc(t.dungeon)}" aria-pressed="${on}">${esc(t.name)}</button>`; }).join("")}${c.id === s.me.current ? "" : `<button class="link danger" data-a="forget" data-c="${c.id}">이 캐릭터 지우기</button>`}</div></details></div>`).join("") || '<p class="extra">아직 기억한 캐릭터가 없어요. PC에서 커넥터를 켜고 게임에 접속해 주세요.</p>'}<label class="toggle"><input type="checkbox" id="rest"${s.me.rest ? " checked" : ""}><span>오늘은 쉬기<br><span class="muted">내일 아침 6시까지 알림을 받지 않고, 추천에서도 빠져요</span></span></label><div class="chips"><button class="chip" data-a="devices">📱 내 기기와 알림</button>${s.me.admin ? '<button class="chip" data-a="admin">🔑 길드 관리</button>' : ""}</div><div class="acts"><button class="btn plain" data-a="close">닫기</button><button class="btn fire" data-a="save">저장</button></div>`;
}
