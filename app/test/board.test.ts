import { describe, expect, test } from "vitest";
import { CATALOG } from "../src/catalog";
import type { Char } from "../src/rules";
import type { State } from "../src/state";
import { meSheet, recruitSheet, render, visible } from "../web/board";

const NOW = Date.parse("2027-01-15T21:00:00+09:00"), ABYSS = "abyss-hard";
const char = (o: Partial<Char> = {}): Char => ({ id: 1, member: 1, name: "가온", realm: "알리사", job: "전사", level: 100, cp: 200_000, resist: 9_000, raidLeft: 4, abyssLeft: 3, done: [], seenAt: NOW, ...o });
type L = Partial<State["lists"][number]>;
function state(lists: Record<string, L> = {}, o: { chars?: Char[]; online?: State["online"]; me?: Partial<State["me"]> } = {}): State {
  const chars = o.chars ?? [char()];
  return {
    type: "state", tiers: CATALOG, online: o.online ?? [{ member: 1, name: "가온", job: "전사", cp: 200_000, off: false }],
    me: { member: 1, name: "가온", admin: false, waiting: 0, rest: false, status: "online", current: chars[0]?.id ?? null, chars, picks: [], ...o.me },
    lists: CATALOG.map((t) => ({ tier: t.id, joined: [], recruit: null, possible: false, mine: false, fit: 1, fits: [], call: [], ...lists[t.id] })),
  };
}
const J = (...jobs: string[]) => jobs.map((job, i) => ({ member: i + 1, name: `${i + 1}번`, job }));
const places = (html: string) => [...html.matchAll(/<section class="place[^"]*" id="p-([^"]+)"/g)].map((m) => m[1]);
const block = (html: string, id: string) => html.slice(html.indexOf(`id="p-${id}"`)).split("</section>")[0]!;

describe("모집 화면", () => {
  test("이름에 든 태그와 따옴표는 글자로만 나온다", () => {
    const evil = `<b>"x'`, name = { name: evil };
    const s = state({ [ABYSS]: { joined: [{ member: 2, name: evil, job: evil }], recruit: { member: 2, by: evil, floor: 111_000 }, call: [{ name: evil, job: evil }] } },
      { chars: [char(name), char({ id: 2, name: evil, job: evil })], online: [{ member: 2, name: evil, job: evil, cp: 1, off: false }], me: name });
    for (const html of [render(s, NOW), meSheet(s, NOW), recruitSheet(s, ABYSS, 111_000, NOW)]) { expect(html).not.toContain(evil); expect(html).not.toMatch(/<b>&#34;x'/); }
  });
  test("거의 다 모인 곳이 맨 위이고, 아무도 안 누른 곳에는 빈자리 칸이 없다", () => {
    const html = render(state({ "eirel-veryhard": { joined: J("전사", "사제", "궁수") }, [ABYSS]: { joined: J("전사") }, "crateya-hard": { possible: true, mine: true } }), NOW);
    expect(places(html).slice(0, 3)).toEqual(["eirel-veryhard", ABYSS, "crateya-hard"]);
    expect(block(html, "eirel-veryhard")).toContain("딜러 1명만 더 있으면 돼요");
    expect(block(html, ABYSS)).toContain("1명 모임, 힐러 1명, 딜러 2명 더 필요");
    expect(block(html, "crateya-hard")).toContain("지금 바로 갈 수 있어요");
    expect(block(html, "crateya-hard")).not.toContain("class=\"seats\"");
  });
  test("던전마다 내가 갈 수 있는 가장 높은 난이도만 보이고, 누가 누른 곳은 모두 보인다", () => {
    expect(visible(state(), NOW).map((t) => t.id).sort()).toEqual([ABYSS, "crateya-hard", "eirel-veryhard", "kabrak-veryhard", "scars-veryhard"]);
    expect(visible(state({ "abyss-intro": { joined: J("궁수") } }), NOW).map((t) => t.id)).toContain("abyss-intro");
  });
  test("접속자 30명이면 모닥불에 8명과 나머지 수", () => {
    const html = render(state({}, { online: Array.from({ length: 31 }, (_, i) => ({ member: i + 1, name: `${i}번`, job: "궁수", cp: 1000, off: i === 30 })) }), NOW);
    expect(html.match(/<g transform/g)).toHaveLength(8);
    expect(html).toContain("외 22명");
    expect(html).toContain("접속 중 30명");
  });
  test("다 모이면 명단과 단추가 나오고, 명단에 없는 사람에게는 단추가 없다", () => {
    const mine = block(render(state({ [ABYSS]: { joined: J("전사", "사제", "궁수", "궁수") } }), NOW), ABYSS);
    for (const t of ["4명 모였어요", "이름 복사", "게임에서 만들었어요", "게임에서 파티를 만들어 주세요"]) expect(mine).toContain(t);
    const other = block(render(state({ [ABYSS]: { joined: J("전사", "사제", "궁수", "궁수").map((j) => ({ ...j, member: j.member + 1 })) } }), NOW), ABYSS);
    expect(other).toContain("4명 모였어요");
    expect(other).not.toContain("게임에서 만들었어요");
  });
  test("역할이 겹친 사람과 부캐로 가는 경우를 알려 준다", () => {
    const alt = state({ [ABYSS]: { joined: J("궁수", "궁수", "궁수").map((j) => ({ ...j, member: j.member + 1 })) } }, { chars: [char({ cp: 1000 }), char({ id: 2, name: "루미", job: "사제" })] });
    const html = block(render(alt, NOW), ABYSS);
    expect(html).toContain("역할이 겹친 사람: 3번(궁수)");
    expect(html).toContain("루미(사제)로 갈 수 있어요");
  });
  test("커넥터가 꺼져 있으면 안내하고 단추를 잠근다", () => {
    const html = render(state({}, { online: [], me: { status: "offline", current: null } }), NOW);
    expect(html).toContain("PC에서 커넥터를 켜면");
    expect(html).toMatch(/data-a="join"[^>]* disabled/);
    expect(render(state({}, { chars: [], online: [], me: { status: "offline", current: null } }), NOW)).toContain("PC에서 커넥터를 켜면");
  });
  test("못 가는 까닭", () => {
    const html = render(state({}, { chars: [char({ cp: 88_000, resist: 100 })] }), NOW);
    expect(html).toContain("마도 저항 2,500 필요");
    expect(html).toContain("전투력 105,000 필요");
    expect(render(state({}, { chars: [char({ abyssLeft: 0 })] }), NOW)).toContain("이번 주에 끝냄");
  });
  test("모집 창은 하한을 옮기면 갈 수 있는 인원이 바뀐다", () => {
    const s = state({ [ABYSS]: { fits: [["탱", 130_000], ["힐", 112_000], ["딜", 105_000]] } });
    expect(recruitSheet(s, ABYSS, 111_000, NOW)).toContain("2명이 갈 수 있어요");
    expect(recruitSheet(s, ABYSS, 105_000, NOW)).toContain("탱커 1, 힐러 1, 딜러 1");
  });
});
