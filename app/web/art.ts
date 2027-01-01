// 모닥불, 얼굴, 던전 그림. 승인된 시안에서 그대로 옮겼다.
import { roleOf } from "../src/rules";

export const GUILD = "마비노기 모바일 아이라서버 전설 길드";
/** 모집 화면 밖에서 쓰는 로고 */
export const LOGO = `<div class="logo"><img src="/icon-180.png" alt="" width="52" height="52"><div><h1>MobiParty</h1><p>${GUILD}</p></div></div>`;

export type Who = { name: string; job: string };
const HAIR = ["#6b4a3a", "#e3b35c", "#a8556b", "#54627f", "#d9d3e6", "#3c3550", "#c9764a"];
const JOB: Record<string, string> = { 전사: "⚔️", 기사: "🛡️", 빙결술사: "❄️", 힐러: "🌿", 사제: "✨", 수도사: "🙏", 궁수: "🏹", 장궁병: "🎯", 화염술사: "🔥", 음유시인: "🎵" };
export const jobIcon = (job: string): string => JOB[job] ?? "🗡️";
const faceIn = (c: Who): string => {const h=HAIR[[...c.name].reduce((a,x)=>a+x.charCodeAt(0),0)%7]!,r=roleOf(c.job);
 const hat={탱:'<path d="M8 23C8 9 16 5 24 5s16 4 16 18l-5-3H13z" fill="#8db8ff"/><path d="M22 5h4v17h-4z" fill="#5f8de0"/><path d="M24 6c1-5 7-6 9-3-3 0-5 2-6 5z" fill="#ffb45a"/>',힐:'<path d="M7 27C6 11 15 6 24 6s18 5 17 21c-3-8-9-11-17-11S10 19 7 27z" fill="#86ddb0"/><g fill="#fff"><circle cx="34" cy="11" r="3"/><circle cx="39" cy="13" r="3"/><circle cx="35" cy="16" r="3"/></g><circle cx="36" cy="13.3" r="2" fill="#ffb45a"/>',딜:'<path d="M5 20c8-4 30-4 38 0-2 4-36 4-38 0z" fill="#d96b61"/><path d="M12 18C15 9 20 3 33 1c-3 4-1 9 3 17-6-2-18-2-24 0z" fill="#ff9a8f"/><path d="M12 18c6-3 18-3 24 0l-1-4c-6-2-16-2-21 0z" fill="#ffe0a8"/>'}[r];
 return`<path d="M7 27c0-13 7-19 17-19s17 6 17 19c0 8-2 13-5 15H12c-3-2-5-7-5-15z" fill="${h}"/><circle cx="24" cy="29" r="14" fill="#ffe3cc"/><path d="M10 27c3-7 8-9 13-9 7 0 12 3 15 9-5-1-9-3-12-6-4 4-9 6-16 6z" fill="${h}"/><g fill="#3a2f3f"><ellipse cx="18.5" cy="30" rx="1.8" ry="2.5"/><ellipse cx="29.5" cy="30" rx="1.8" ry="2.5"/></g><g fill="#ff9f93" opacity=".65"><circle cx="14.5" cy="34" r="2.3"/><circle cx="33.5" cy="34" r="2.3"/></g><path d="M21.5 35q2.5 2.3 5 0" fill="none" stroke="#9a5a54" stroke-width="1.5" stroke-linecap="round"/>${hat}`};
export const face = (c: Who): string => `<svg class="face" viewBox="0 0 48 48" aria-hidden="true">${faceIn(c)}</svg>`;
const ART: Record<string, string> = {crateya:'<rect width="48" height="48" fill="#6b2b35"/><path d="M0 48 15 20h18l15 28z" fill="#3b2238"/><path d="M15 20h18l-4 7-4-3-3 9-3-8z" fill="#ff8a4a"/><path d="M24 18c-7-3-5-9-1-14 0 4 6 5 5 10-1 2-2 3-4 4z" fill="#ffc45e"/><circle cx="10" cy="12" r="1.5" fill="#ffb45a"/><circle cx="38" cy="9" r="2" fill="#ffb45a"/>',
scars:'<rect width="48" height="48" fill="#35193c"/><circle cx="25" cy="20" r="14" fill="#e5484f"/><circle cx="20" cy="16" r="3" fill="#c5343f"/><circle cx="30" cy="24" r="4" fill="#c5343f"/><path d="M0 48V36l7-5 5 4 6-8 5 9 7-4 6 5 7-7 5 5v13z" fill="#1c0f26"/><path d="M8 12q4-4 6 0 2-4 6 0-4-1-6 3-2-4-6-3z" fill="#1c0f26"/>',
eirel:'<rect width="48" height="48" fill="#2b6f7c"/><g fill="none" stroke="#d6fff2" stroke-width="3.5" stroke-linecap="round"><path d="M6 18h24a6 6 0 1 0-6-6"/><path d="M12 26h26a5 5 0 1 1-5 5"/><path d="M5 34h17a5 5 0 1 1-5 5"/></g><path d="M38 9q5 0 5 5-5 0-5-5z" fill="#9be8a8"/>',
kabrak:'<rect width="48" height="48" fill="#4b3a78"/><path d="M10 6q9 2 12 9h6q4-7 12-9-1 9-6 13 4 7 0 14l-7 11h-6l-7-11q-4-7 0-14-4-4-4-13z" fill="#191428"/><path d="m14 23 8 3-5 3zM34 23l-8 3 5 3z" fill="#ffb45a"/><path d="M21 39h1M26 39h1" stroke="#ffb45a" stroke-width="2" stroke-linecap="round"/>',
abyss:'<rect width="48" height="48" fill="#1e3f74"/><path d="M8 48V22a16 16 0 0 1 32 0v26z" fill="#8f9cc9"/><path d="M13 48V23a11 11 0 0 1 22 0v25z" fill="#150f33"/><path d="M24 36a9 9 0 1 1 7-9c0 5-10 6-10 0 0-3 5-3 5 0" fill="none" stroke="#a98bff" stroke-width="2.5" stroke-linecap="round"/><g fill="#fff"><circle cx="6" cy="9" r="1"/><circle cx="42" cy="12" r="1.3"/></g>'};
// 길드장이 새 던전을 넣으면 모닥불 그림을 쓴다
const PLAIN = '<rect width="48" height="48" fill="#26262a"/><path d="M24 38c-10 0-11-9-5-15 1 3 2.5 3 3.5 2.5C21 19 24 15 28 12c0 6 7.500 9 6.700 17.500C34 34.500 30.500 38 24 38z" fill="#ff8a4a"/>';
export const art = (dungeon: string): string => `<svg class="art" viewBox="0 0 48 48" aria-hidden="true">${ART[dungeon] ?? PLAIN}</svg>`;

/** 모닥불에 둘러앉은 접속자. 8명까지 그리고 나머지는 숫자로 적는다 */
export function camp(online: Who[]): string {
  const X = [150, 280, 108, 322, 66, 364, 26, 404], Y = [66, 66, 60, 60, 64, 64, 58, 58], n = online.length;
  const people = online.slice(0, 8).map((c, i) => `<g transform="translate(${X[i]! - 19} ${Y[i]! - 19})"><path d="M5 46q1-14 14-14t14 14z" fill="${{ 탱: "#5f8de0", 힐: "#4fae80", 딜: "#d96b61" }[roleOf(c.job)]}"/><svg width="38" height="38" viewBox="0 0 48 48">${faceIn(c)}</svg></g>`).join("");
  return `<svg class="camp" viewBox="0 0 430 118" role="img" aria-label="모닥불 앞에 ${n}명이 모여 있어요"><rect width="430" height="118" fill="#0d0d0f"/><circle cx="385" cy="22" r="12" fill="#f5e6b8"/><circle cx="379" cy="19" r="11" fill="#0d0d0f"/><g fill="#f1ede2"><circle cx="40" cy="18" r="1.2"/><circle cx="96" cy="30" r="1"/><circle cx="160" cy="14" r="1.4"/><circle cx="262" cy="24" r="1"/><circle cx="318" cy="12" r="1.3"/></g><path d="M0 88 18 46l12 24 16-38 18 44 14-26 18 38zM430 88l-16-44-14 26-18-40-16 42-14-22-20 38z" fill="#1c1d22"/><path d="M0 92q215-26 430 0v26H0z" fill="#1b241d"/><ellipse cx="215" cy="98" rx="105" ry="17" fill="#ffb45a" opacity=".22"/>${people}<text class="guild" x="215" y="30" text-anchor="middle">${GUILD}</text><g class="flame"><path d="M215 94c-20 0-22-18-11-29 1 6 4 7 6 6-3-12 4-19 11-25-1 10 15 18 13 33-1 9-8 15-19 15z" fill="#ff8a4a"/><path d="M215 94c-11 0-12-11-5-17 1 4 3 4 4 3 0-6 3-9 6-11 0 6 7 10 6 17-1 5-5 8-11 8z" fill="#ffd66e"/></g><path d="m194 99 42-9M194 90l42 9" stroke="#8a5638" stroke-width="7" stroke-linecap="round"/>${n > 8 ? `<text x="215" y="114" text-anchor="middle" fill="#f1ede2" font-size="12">외 ${n - 8}명</text>`:""}</svg>`;
}
