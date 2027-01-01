# 출발 알리미 구현 계획

> **폐기 (2027-01-01):** 기획이 크게 바뀌어 이 계획은 쓰지 않는다. 새 계획서는 [2027-01-01-mobiparty-v2.md](2027-01-01-mobiparty-v2.md)다.

> **작업자용:** 필수 하위 스킬: superpowers:subagent-driven-development 또는 superpowers:executing-plans 로 이 계획을 작업 단위로 구현한다. 단계는 체크박스(`- [ ]`)로 추적한다.

**목표:** 커넥터를 켠 길드원으로 만들 수 있는 파티를 찾아 알리고, "갈게요"를 누른 사람으로 파티를 확정한다.

**구조:** 규칙, 기억, 조합, 제안 흐름은 Cloudflare와 무관한 순수 TypeScript로 만들어 Node에서 바로 시험한다. Worker 하나와 Durable Object 하나가 접속, 저장, 알람만 맡아 이 코드를 호출한다. 웹과 커넥터는 기존 것을 고친다.

**기술:** TypeScript, Cloudflare Workers + Durable Objects(SQLite), wrangler, 프레임워크 없는 HTML/CSS/JS, Tauri 2(Rust)

**설계 문서:** `docs/superpowers/specs/2027-01-01-departure-notifier-design.md`

## 공통 제약

- 동시 접속 최대 30명, Cloudflare 무료 한도 안에서 동작한다.
- 역할: 탱 = 전사·기사·빙결술사, 힐 = 힐러·사제·수도사, 나머지 딜.
- 구성: 4인 = 탱1·힐1·딜2, 8인 = 탱·힐 각 1명 이상. 어비스는 4인, 레이드는 4인 또는 8인.
- 자동 제안은 권장 전투력(`recCombat`)과 최소 마도 저항(`minMdef`), 직접 만든 방은 최소 전투력(`minCombat`)과 `minMdef`를 쓴다.
- 시간: 조합 유지 1분, 응답 3분, 빈자리 대기 15분, 확정 유지 30분, 재접속 유예 1분, 한 명 부족 알림 간격 30분, QR 5분.
- 하루는 오전 6시(KST), 한 주는 월요일 오전 6시(KST)에 바뀐다.
- 길드원 PC에 MobiMate가 없다고 가정하고, MobiMate의 파일을 읽지 않는다.
- CLI는 조회 명령 `get_my_info`, `get_growth_guide`, `get_activity`만 실행한다.
- 화면 문구는 한국어, 웹은 모바일 폭이며 기존 디자인을 유지한다.
- 새 의존성은 `wrangler`(개발용)와 커넥터의 `qrcode-generator` 둘뿐이다.
- `server/`와 NAS는 이전이 끝날 때까지 건드리지 않는다.

## 중점 점검

아래는 설계가 직접 말하지 않지만 사용자가 겪기 쉬운 상황이다. 시험은 괄호 안 작업에 넣었다.

1. 캐릭터 선택 화면에서는 CLI가 직업 없이 레벨 0을 준다. 캐릭터로 등록하지 않는다. (작업 2)
2. 알림과 웹에서 "갈게요"를 두 번 누른다. 한 번만 처리하고 오류를 내지 않는다. (작업 4)
3. 시간이 지난 뒤 "갈게요"를 누른다. 확정을 깨지 않고 이미 지난 제안이라고 알린다. (작업 4)
4. 제안 도중 서버가 다시 시작된다. 수락 상태와 남은 시간이 유지된다. (작업 4, 7)
5. 이름 앞뒤에 공백이 있거나 한글 조합 방식이 다르다. 같은 이름으로 본다. (작업 6)

## 파일 구성

| 파일 | 역할 |
|---|---|
| `worker/src/rules.ts` | 입장 컷, 역할, 구성, 던전 순서 |
| `worker/src/memory.ts` | 회원·계정·캐릭터 기억, 날짜 경계 |
| `worker/src/match.ts` | 조합 찾기, 한 명 부족 찾기 |
| `worker/src/engine.ts` | 접속자, 제안 흐름, 직접 만든 방, 알림 |
| `worker/src/auth.ts` | 기기 열쇠, 승인, QR, 관리자 |
| `worker/src/index.ts` | Worker 주소 처리와 Durable Object |
| `worker/web/*` | `server/web`을 복사해 고친 웹 화면 |
| `worker/test/*.test.ts` | Node로 실행하는 시험 |
| `worker/test/bots.ts` | 가상 길드원 |
| `tray/src/*`, `tray/src-tauri/src/lib.rs` | 커넥터 |

시험은 모두 `worker/`에서 `node --test "test/*.test.ts"`로 실행하며, 10초 안에 끝나야 한다.

---

### 작업 1: 뼈대와 규칙

**파일:** 생성 `worker/package.json`, `worker/tsconfig.json`, `worker/src/rules.ts`, `worker/test/rules.test.ts`, `.gitignore` / 복사 `server/web` → `worker/web`

**제공:**
```ts
type Role = "tank" | "healer" | "dps";
type Target = { dungeon: string; tier: string; size: 4 | 8 };
type Stats = { level: number; job: string; score: number; resist: number };
type WeeklyKey = "어비스" | "뱅가드 브리치" | "레이드";
type Needs = Partial<Record<Role, number>>;
roleOf(job: string): Role
needsOf(size: 4 | 8): Needs                 // 4: {tank:1,healer:1,dps:2}, 8: {tank:1,healer:1}
weeklyKeyOf(dungeon: string): WeeklyKey
parseTarget(x: unknown): Target | undefined
targetKey(t: Target): string                // "abyss|지옥 1|4"
targetName(t: Target): string               // "어비스 지옥 1"
TARGETS: Target[]                           // recCombat 내림차순, 같으면 8인 먼저
cutProblem(s: Stats, t: Target, use: "auto" | "room"): string | undefined
```

- [ ] **1단계:** 저장소를 만든다: `git init`, `.gitignore`에 `node_modules/`, `target/`, `dist/`, `.wrangler/`, `.env`, `.dev.vars`. 현재 상태를 첫 커밋으로 남긴다.
- [ ] **2단계:** 실패하는 시험을 쓴다.
```ts
test("어려운 난이도부터, 같으면 8인 먼저", () => {
  assert.equal(targetKey(TARGETS[0]), "abyss|지옥 4|4");            // 권장 116000
  const cav = TARGETS.filter(t => t.dungeon === "cavrak" && t.tier === "어려움");
  assert.deepEqual(cav.map(t => t.size), [8, 4]);
  assert.ok(TARGETS.every(t => t.dungeon !== "abyss" || t.size === 4));
});
test("자동은 권장, 방은 최소 컷", () => {
  const s = { level: 100, job: "궁수", score: 90000, resist: 4000 };
  const t = parseTarget({ dungeon: "abyss", tier: "지옥 1", size: 4 })!; // 최소 87500, 권장 92000
  assert.equal(cutProblem(s, t, "room"), undefined);
  assert.equal(cutProblem(s, t, "auto"), "전투력이 2,000 부족합니다");
});
test("주간 항목", () => {
  assert.equal(weeklyKeyOf("airel"), "레이드");
  assert.equal(weeklyKeyOf("vanguard_breach"), "뱅가드 브리치");
});
```
- [ ] **3단계:** `node --test test/rules.test.ts` → 모듈이 없어 실패하는지 확인한다.
- [ ] **4단계:** `rules.ts`를 만든다. `server/index.ts`의 규칙과 문구를 옮기고, `catalog.json`은 JSON import로 읽는다(`with { type: "json" }`).
- [ ] **5단계:** 같은 명령으로 통과를 확인하고 커밋한다: `규칙 모듈 추가`

### 작업 2: 길드원 기억

**파일:** 생성 `worker/src/memory.ts`, `worker/test/memory.test.ts`

**사용:** 작업 1의 `Stats`, `WeeklyKey`

**제공:**
```ts
type Skills = Record<string, [level: number, exp: number]>;
type Reading = Stats & { realm: string; skills: Skills; left: Partial<Record<WeeklyKey, number>>; inDungeon: boolean };
type Character = Stats & { realm: string; left: Partial<Record<WeeklyKey, number>>; seenAt: number; excluded?: boolean };
type Account = { id: string; skills: Skills; seenAt: number; characters: Record<string, Character> }; // 키 "아이라_힐러"
type Memory = { accounts: Account[]; main?: string };
type CharRef = string;                       // "<계정 id>:<서버_직업>"
observe(m: Memory, r: Reading, now: number): CharRef | undefined
leftOf(c: Character, key: WeeklyKey, now: number): number   // 모르거나 지난주 값이면 Infinity
charactersOf(m: Memory): { ref: CharRef; c: Character }[]   // excluded 제외
mainOf(m: Memory): CharRef | undefined       // 지정한 주캐, 없으면 전투력 최고
mergeAccounts(m: Memory, from: string, into: string): void  // 겹치는 캐릭터는 seenAt이 최신인 것
dayStart(now: number): number
weekStart(now: number): number
```

계정 판정: 기억된 스킬이 하나도 줄지 않았고 레벨 합 증가가 15 이하인 계정 중 증가가 가장 적은 것. 없으면 새 계정. 스킬을 못 읽었으면 마지막으로 본 계정.

- [ ] **1단계:** 실패하는 시험을 쓴다. `r(job, skills, extra)`는 기본값을 채우는 시험용 함수다.
```ts
test("같은 계정에서 직업이 바뀌면 부캐로 쌓인다", () => {
  const m = { accounts: [] };
  observe(m, r("힐러", { 낚시: [22, 100] }), T);
  observe(m, r("궁수", { 낚시: [22, 150] }), T + 1);
  assert.equal(m.accounts.length, 1);
  assert.deepEqual(Object.keys(m.accounts[0].characters), ["아이라_힐러", "아이라_궁수"]);
});
test("스킬이 줄거나 크게 늘면 다른 계정", () => {
  const m = { accounts: [] };
  observe(m, r("힐러", { 낚시: [22, 100] }), T);
  observe(m, r("전사", { 낚시: [10, 0] }), T);
  observe(m, r("기사", { 낚시: [38, 0] }), T);   // 22보다 16 높음
  assert.equal(m.accounts.length, 3);
});
test("캐릭터 선택 화면은 등록하지 않는다", () => {
  const m = { accounts: [] };
  assert.equal(observe(m, r("", {}, { level: 0 }), T), undefined);
  assert.equal(m.accounts.length, 0);
});
test("월요일 6시가 지나면 횟수가 초기화된다", () => {
  const sun = Date.parse("2027-01-03T12:00:00+09:00"), mon = Date.parse("2027-01-04T06:00:00+09:00");
  const c = { ...r("힐러", {}), left: { 레이드: 0 }, seenAt: sun };
  assert.equal(leftOf(c, "레이드", mon - 1), 0);
  assert.equal(leftOf(c, "레이드", mon), Infinity);
});
test("스킬을 못 읽어도 새 계정을 만들지 않는다", () => { /* 힐러 관측 뒤 skills {} 로 궁수 관측 → 계정 1개, 캐릭터 2개 */ });
```
마지막 시험도 주석의 내용대로 단언을 쓴다.
- [ ] **2단계:** `node --test test/memory.test.ts` → 실패 확인
- [ ] **3단계:** `memory.ts`를 구현한다. KST는 UTC+9 고정으로 계산한다.
- [ ] **4단계:** 통과 확인 후 커밋: `길드원 캐릭터 기억 추가`

### 작업 3: 조합 찾기

**파일:** 생성 `worker/src/match.ts`, `worker/test/match.test.ts`

**사용:** `Target`, `Role`, `needsOf`, `cutProblem(…, "auto")`, `charactersOf`, `leftOf`

**제공:**
```ts
type Person = { name: string; since: number; current?: CharRef; memory: Memory; declined: string[] }; // declined: targetKey 목록
type Seat = { name: string; ref: CharRef; job: string; score: number; role: Role; switch: boolean };
findParty(people: Person[], t: Target, now: number): Seat[] | undefined
findShort(people: Person[], t: Target, now: number): { seats: Seat[]; missing: Role | "any" } | undefined
findFill(seats: Seat[], people: Person[], t: Target, now: number): Seat | undefined
callable(people: Person[], t: Target, missing: Role | "any", now: number): { name: string; job: string; alt: boolean }[] // 최대 5명
```

계산: 사람마다 역할별 비용을 현재 캐릭터면 0, 기억된 캐릭터면 1로 둔다. 탱과 힐의 모든 쌍을 고르고, 나머지 자리는 비용이 낮고 먼저 접속한 순으로 채운다. 비용 합이 가장 작은 조합을 고르고, 같으면 접속 순위 합이 작은 것을 고른다. 30명이면 쌍이 900개 이하라 그대로 모두 계산한다. `findShort`는 모든 역할이 가능한 가상의 사람 한 명(비용 100)을 더해 같은 계산을 쓴다.

- [ ] **1단계:** 실패하는 시험을 쓴다. `p(name, [직업, …])`는 첫 직업이 현재 캐릭터이고 모두 전투력 120000, 저항 9000인 사람이다. `HELL1`은 어비스 지옥 1, `RAID8`은 카브락 어려움 8인이다.
```ts
test("4인은 탱1 힐1 딜2", () => {
  const s = findParty([p("가",["전사"]), p("나",["사제"]), p("다",["궁수"]), p("라",["댄서"])], HELL1, T)!;
  assert.deepEqual(s.map(x => x.role).sort(), ["dps","dps","healer","tank"]);
});
test("바꾸는 사람이 가장 적은 조합", () => {
  const s = findParty([p("가",["궁수","전사"]), p("나",["사제"]), p("다",["궁수"]), p("라",["댄서"]), p("마",["기사"])], HELL1, T)!;
  assert.equal(s.filter(x => x.switch).length, 0);
});
test("부캐로 바꾸면 되는 조합", () => {
  const s = findParty([p("가",["궁수","전사"]), p("나",["사제"]), p("다",["궁수"]), p("라",["댄서"])], HELL1, T)!;
  assert.deepEqual(s.filter(x => x.switch).map(x => [x.name, x.job]), [["가","전사"]]);
});
test("한 사람은 한 자리만", () => {
  assert.equal(findParty([p("가",["전사","사제"]), p("나",["궁수"]), p("다",["댄서"])], HELL1, T), undefined);
});
test("8인은 탱 힐 한 명 이상", () => {
  const dps = ["다","라","마","바","사","아"].map(n => p(n, ["궁수"]));
  assert.equal(findParty([p("가",["전사"]), p("나",["사제"]), ...dps], RAID8, T)!.length, 8);
  assert.equal(findParty([p("가",["궁수"]), p("나",["사제"]), ...dps], RAID8, T), undefined);
});
test("한 명 부족한 역할", () => {
  assert.equal(findShort([p("가",["전사"]), p("나",["사제"]), p("다",["궁수"])], HELL1, T)!.missing, "dps");
  assert.equal(findShort([p("가",["전사"]), p("나",["궁수"]), p("다",["댄서"])], HELL1, T)!.missing, "healer");
});
```
추가 시험: 횟수가 0인 캐릭터 제외, `declined`에 든 던전 제외, `excluded` 캐릭터 제외, `callable`은 마지막 접속이 14일을 넘은 사람을 제외. 각각 사람 4명에서 한 명만 조건을 어기게 하고 결과가 `undefined`(callable은 빈 배열)인지 단언한다.
- [ ] **2단계:** 실패 확인 → **3단계:** 구현 → **4단계:** 통과 확인 후 커밋: `파티 조합 계산 추가`

### 작업 4: 제안에서 확정까지

**파일:** 생성 `worker/src/engine.ts`, `worker/test/engine.test.ts`

**사용:** 작업 1~3 전부

**제공:**
```ts
type Proposal = {
  id: string; target: Target; status: "asking" | "short" | "confirmed";
  seats: (Seat & { state: "asked" | "accepted"; askedAt: number; ready?: boolean })[];
  tried: string[]; shortSince?: number; confirmedAt?: number; leader?: string; missing?: Role | "any";
};
type Out = { to: string[]; msg: object };
class Engine {
  constructor(saved?: object)
  toJSON(): object
  setMembers(list: { name: string; memory: Memory }[]): void
  connect(name: string, client: "connector" | "web", now: number): void
  disconnect(name: string, client: "connector" | "web", now: number): void
  reading(name: string, r: Reading | null, now: number): void     // null = 게임 꺼짐
  rest(name: string, on: boolean, now: number): void
  answer(name: string, proposal: string, yes: boolean, now: number): string | undefined  // 오류 문구
  cancel(name: string, now: number): void                         // 수락 취소, 확정 뒤 이탈
  tick(now: number): void
  nextWake(now: number): number | undefined
  drain(): Out[]                                                  // 보낼 메시지를 꺼내고 비운다
  view(name: string, now: number): object                         // 웹에 보낼 전체 상태
}
```

보내는 메시지: `invite{proposal,target,title,seats,switchTo?,expiresAt}`, `confirmed{proposal,title,leader,seats}`, `cancelled{proposal,title,reason}`, `short{…}`(작업 5).

- [ ] **1단계:** 실패하는 시험을 쓴다. `ready4(e)`는 전사 가, 사제 나, 궁수 다, 댄서 라를 접속시키고 61초 뒤까지 `tick`한 뒤 제안을 돌려준다. `S`는 1000이다.
```ts
test("1분 유지되어야 제안한다", () => { /* 59초 tick → 제안 0개, 61초 tick → invite 4명 */ });
test("전원이 누르면 확정, 첫 수락자가 파티장", () => {
  const p = ready4(e); for (const n of ["다","가","나","라"]) assert.equal(e.answer(n, p.id, true, T2), undefined);
  assert.equal(p.status, "confirmed"); assert.equal(p.leader, "다");
});
test("거절하면 그 자리만 다음 사람에게, 그날은 다시 안 권한다", () => { /* 궁수 마 추가 접속, 다가 거절 → 다 자리에 마, 가·나 수락 유지, 이후 같은 던전에 다 없음, 다음 날 6시 뒤에는 다시 포함 */ });
test("3분 무응답은 넘어가고, 연속 2번이면 쉬게 한다", () => { /* 181초 → 대체, 두 번째 제안도 무응답 → 후보에서 제외, 웹 접속 시 복귀 */ });
test("채울 사람이 없으면 15분 뒤 취소", () => { /* status short → 15분 1초 → cancelled 가 수락자에게만 */ });
test("같은 답을 두 번 눌러도 한 번만", () => { /* answer 두 번 모두 undefined, accepted 1명 */ });
test("지난 제안에 답하면 알려 준다", () => {
  /* 다가 교체된 뒤 */ assert.equal(e.answer("다", p.id, true, T3), "이미 지난 제안입니다");
});
test("저장했다 불러와도 남은 시간이 같다", () => {
  const e2 = new Engine(JSON.parse(JSON.stringify(e))); assert.equal(e2.nextWake(T2), e.nextWake(T2));
});
test("1분 안에 재접속하면 자리를 유지한다", () => { /* 50초 뒤 복귀 → 유지, 61초 → 대체 */ });
test("확정 뒤 나가면 그 자리만 다시 채운다", () => { /* cancel → 남은 3명에게 알림, status asking */ });
test("모두 던전에 들어가거나 30분이 지나면 끝난다", () => { /* 두 경우 모두 proposals 0개 */ });
```
주석은 상황과 기대값이며, 모두 단언으로 옮긴다.
- [ ] **2단계:** 실패 확인
- [ ] **3단계:** 구현한다. 모든 시간은 인자로 받은 `now`만 쓴다. 한 번에 하나의 조합을 기다리게 하고, 구성원과 던전이 그대로 1분 유지되면 제안한 뒤 남은 사람으로 이어 계산한다. 쉬기, 던전 안, 게임 꺼짐, 자리 비움, 다른 제안이나 방에 든 사람은 후보에서 뺀다. 확정된 사람이 정해진 캐릭터로 접속하면 `ready`를 켠다.
- [ ] **4단계:** 통과 확인 후 커밋: `제안과 확정 흐름 추가`

### 작업 5: 한 명 부족 알림과 직접 만든 방

**파일:** 수정 `worker/src/engine.ts`, 생성 `worker/test/extras.test.ts`

**제공:**
```ts
Engine.createRoom(name, target: Target, mode: "roles" | "free", title: string, now): string | undefined
Engine.joinRoom(name, id: string, now): string | undefined
Engine.leaveRoom(name, now): void
Engine.setRoomMode(name, mode: "roles" | "free"): void
kakaoText(t: Target, have: number, missing: Role | "any", people: { name; job; alt }[]): string
```
`view()`에 `short: {target, have, missing, callable, text}`를 더한다. 메시지 `short{title, missing, have}`, `party_ready{room,title,members}`.

- [ ] **1단계:** 실패하는 시험을 쓴다.
```ts
test("카톡 문구", () => {
  assert.equal(kakaoText(HELL1, 3, "dps", [{ name: "하람", job: "궁수", alt: false }, { name: "도윤", job: "화염술사", alt: true }]),
`[MobiParty] 어비스 지옥 1 · 3/4명
딜러 1명만 더 오면 출발합니다.
가능하신 분: 하람(궁수), 도윤(부캐 화염술사)
커넥터를 켜 주세요!`);
});
```
추가 시험: 부를 사람이 없으면 "가능하신 분" 줄이 없다. `missing`이 `any`면 "1명만 더 오면 출발합니다."로 쓴다. 여러 난이도가 모자라면 가장 어려운 것 하나만 알린다. 같은 사람에게 29분 뒤에는 안 보내고 31분 뒤에는 보낸다. 던전 안에 있으면 안 보낸다. 방은 최소 컷을 쓰고, 가득 차면 `party_ready`를 한 번만 보내며, 방에 든 사람은 자동 제안에서 빠진다.
- [ ] **2단계:** 실패 확인 → **3단계:** 구현(방 규칙은 `server/index.ts`에서 옮김) → **4단계:** 전체 시험 통과 확인 후 커밋: `한 명 부족 알림과 방 추가`

### 작업 6: 가입, 승인, 관리자

**파일:** 생성 `worker/src/auth.ts`, `worker/test/auth.test.ts`

**제공:**
```ts
type Device = { hash: string; name: string; approved: boolean; createdAt: number };
type Who = { name: string; approved: boolean; role: "admin" | "sub" | "member" };
class Auth {
  constructor(saved?: object); toJSON(): object
  async register(name: string, now: number): Promise<{ token: string } | { error: string }>
  async who(token: string): Promise<Who | undefined>
  async pairCode(token: string, now: number): Promise<string>
  async claimPair(code: string, now: number): Promise<{ token: string } | undefined>
  async claimAdmin(token: string, code: string, expected: string): Promise<boolean>
  pending(): { id: string; name: string; extra: boolean; createdAt: number }[]   // extra = 이미 있는 이름의 추가 기기
  decide(by: Who, id: string, ok: boolean): string | undefined
  remove(by: Who, name: string): string | undefined
  setRole(by: Who, name: string, role: "sub" | "member"): string | undefined
  cleanName(raw: unknown): string | undefined     // NFC, 앞뒤 공백 제거, 1~20자
}
```
열쇠와 QR 코드는 `crypto.getRandomValues` 32바이트, 저장은 SHA-256 해시만 한다.

- [ ] **1단계:** 실패하는 시험을 쓴다: 가입 직후 `approved`는 false이고 승인 뒤 true. 이미 있는 이름으로 가입하면 `extra`가 true이고 승인 전에는 접근 불가. `"빅클라우드 "`와 NFD 표기는 `"빅클라우드"`와 같다. 대기 50명이면 51번째는 오류. QR은 한 번 쓰면 두 번째는 `undefined`, 5분 1초 뒤에도 `undefined`. 승인 대기 기기의 QR로 로그인한 웹도 대기 상태이고, 그 기기를 승인하면 함께 승인된다. 관리자 코드는 관리자가 생긴 뒤에는 맞아도 false. 부관리자는 `decide`만 되고 `remove`, `setRole`은 오류. 내보낸 사람의 모든 열쇠는 `who`가 `undefined`. `JSON.stringify(auth)`에 열쇠 원문이 없다.
- [ ] **2단계:** 실패 확인 → **3단계:** 구현 → **4단계:** 통과 확인 후 커밋: `가입 승인 추가`

### 작업 7: Worker와 Durable Object

**파일:** 생성 `worker/wrangler.jsonc`, `worker/src/index.ts`, `worker/test/smoke.ts`

**주소:**

| 주소 | 내용 |
|---|---|
| `POST /api/register` | `{invite, name}` → `{token}` |
| `POST /api/pair` | `Authorization: Bearer` → `{code}` |
| `POST /api/pair/claim` | `{code}` → `Set-Cookie: mp=…; HttpOnly; Secure; SameSite=Strict; Max-Age=31536000` |
| `GET /ws?client=connector` | 열쇠를 하위 프로토콜 `["mobiparty", token]`으로 받는다 |
| `GET /ws?client=web` | 쿠키로 확인하고, `Origin`이 같은 주소인지 검사한다 |

**받는 메시지:** `reading{…}`, `game_off`, `rest{on}`, `answer{proposal,yes}`, `cancel`, `create_room`, `join_room`, `leave_room`, `set_mode`, `char{ref,excluded?,main?,remove?}`, `merge{from,into}`, `admin_claim{code}`, `decide{id,ok}`, `remove_member{name}`, `set_role{name,role}`

**보내는 메시지:** `state`(= `Engine.view` + `me`, 관리자에게는 `pending`), 작업 4·5의 메시지, `join_request{name}`(관리자와 부관리자에게), `error{message}`. 승인 대기자는 `state{me}`만 받고 `admin_claim` 외의 메시지는 거절한다.

- [ ] **1단계:** `wrangler.jsonc`: 이름 `mobiparty`, `assets`는 `./web`(`run_worker_first: ["/api/*", "/ws"]`), Durable Object `Hub`, `migrations`에 `new_sqlite_classes: ["Hub"]`. `INVITE`, `ADMIN_CODE`는 비밀 값으로 두고 로컬은 `.dev.vars`를 쓴다.
- [ ] **2단계:** `Hub`를 만든다. 접속은 `ctx.acceptWebSocket`과 `serializeAttachment({name, client, tokenHash})`로 받고, 깨어날 때 저장 값과 `ctx.getWebSockets()`로 `Engine`, `Auth`를 되살린다. 변경마다 `ctx.storage.put`으로 저장하고 `nextWake`로 알람을 맞춘다. `ping`은 `setWebSocketAutoResponse`로 답한다. 한 메시지는 16KB까지 받고, 숫자와 문자열 형식을 검사한다.
- [ ] **3단계:** `smoke.ts`를 쓴다. 이 스크립트가 빈 포트와 임시 저장 폴더로 `wrangler dev`를 직접 띄우고 끝나면 종료한다. 확인: 틀린 초대코드 403, 승인 전 `reading` 거절, 관리자 코드 등록, 4명 승인 후 `reading` 전송 시 `state.online`이 4, 다른 `Origin`의 웹 접속 거절, 내보낸 회원의 접속 종료, wrangler를 재시작해도 회원과 캐릭터 기억 유지.
- [ ] **4단계:** `node test/smoke.ts` → `ok` (60초 이내). 전체 시험도 통과하면 커밋: `Cloudflare Worker 추가`

### 작업 8: 가상 길드원

**파일:** 생성 `worker/test/bots.ts`, `worker/test/soak.ts`

- [ ] **1단계:** `bots.ts <주소> <초대코드> <관리자 이름 열쇠 파일> [명수=12]`. 봇마다 계정 하나와 캐릭터 1~4개를 갖고, 80% 수락, 10% 거절, 10% 무응답하며 가끔 캐릭터를 바꾸거나 접속을 끊는다. 봇 이름은 모두 `봇-`으로 시작해 진짜 길드원과 구분한다. 승인은 관리자 열쇠로 자동 처리한다.
- [ ] **2단계:** `soak.ts`는 서버 없이 `Engine`에 가상 시계를 넣어 봇 12명의 하루를 돌리고 출력한다: 제안 수, 확정 수, 취소 수, 사람당 알림 수(평균과 최대). 난수 씨앗을 고정하고, 한 사람이 동시에 두 파티에 들어가지 않는지 매 순간 단언한다.
- [ ] **3단계:** `node test/soak.ts`를 실행해(60초 이내) 결과를 사용자에게 보여 준다. 사람당 알림이 시간당 4건을 넘으면 시간 값을 조정할지 묻는다.
- [ ] **4단계:** 커밋: `가상 길드원과 하루 시험 추가`

### 작업 9: 웹 화면

**파일:** 수정 `worker/web/index.html`, `worker/web/app.js`, `worker/web/style.css`

**사용:** 작업 7의 메시지

- [ ] **1단계:** 로그인 양식을 없앤다. 주소의 `#pair=코드`를 `/api/pair/claim`으로 바꾼 뒤 `history.replaceState`로 지운다. 로그인되지 않았으면 "커넥터 메뉴의 모집 화면 열기나 휴대폰 연결로 들어와 주세요"를 보여 준다. 승인 대기 화면에는 안내와 접힌 관리자 코드 입력칸을 둔다.
- [ ] **2단계:** 설계 9절 순서로 화면을 바꾼다: 내 상태와 쉬기, 출발 가능, 한 명만 더, 지금 접속, 내 캐릭터, 직접 만든 방. 자리 표시는 기존 `seatRow`를 쓰고 수락하지 않은 자리는 흐리게, 캐릭터를 바꿔야 하는 자리는 직업 이름을 함께 표시한다. 남은 응답 시간을 보여 준다. 빠른 매칭 코드는 지운다.
- [ ] **3단계:** "내 캐릭터"에는 주캐 표시, 전투력, "3일 전 기준", 남은 횟수, 추천에서 빼기, 주캐로 정하기, 삭제, 계정 합치기를 넣는다. 관리자에게는 승인 목록과 회원 관리를 보여 준다. 삭제와 내보내기는 확인을 받는다.
- [ ] **4단계:** 카톡 문구는 `navigator.clipboard.writeText`로 복사하고, 실패하면 선택할 수 있는 글상자로 보여 준다. 이름과 제목은 모두 기존 `esc()`를 거친다.
- [ ] **5단계:** 로컬 서버와 봇으로 375×812, 1280×800에서 확인한다: 승인 대기, 제안 받음, 확정, 한 명 부족, 내 캐릭터, 승인 목록. 이름을 `<b>x`로 한 봇이 글자 그대로 보이는지도 확인한다. 화면을 사용자에게 보여 주고 커밋: `출발 알리미 웹 화면`

### 작업 10: 커넥터

**파일:** 수정 `tray/src/main.ts`, `tray/index.html`, `tray/src/styles.css`, `tray/src-tauri/src/lib.rs`, `tray/src-tauri/capabilities/default.json`, `tray/package.json` / 생성 `tray/src/reading.ts`, `tray/test/reading.test.ts`

**제공:** `toReading(info: any, guide: any, activity: any): Reading | null`

- [ ] **1단계:** 알림 버튼을 먼저 시험한다. 설치판에서 버튼 둘이 달린 알림을 띄우고 `onAction`이 누른 버튼을 알려 주는지 사용자와 확인한다. 게임 전체 화면에서도 본다. 이 플러그인은 알림이 화면에 떠 있는 동안의 클릭만 전달한다. 버튼이 안 되면 알림을 누를 때 웹을 여는 방식으로 바꾸고 사용자에게 알린다.
- [ ] **2단계:** `toReading`의 실패하는 시험을 쓴다: 실제 응답 모양에서 `left`가 `{레이드:3, 어비스:3, "뱅가드 브리치":0}`이 된다. 직업이 비었거나 레벨 0이면 `null`. 가이드가 오류면 `left`는 `{}`. 활동이 오류면 `inDungeon`은 false. `State`가 `NotInDungeon`이 아니면 true.
- [ ] **3단계:** 구현한다. 60초마다 `get_my_info` → `get_growth_guide` → `get_activity` → `get_my_info` 순으로 읽고, 앞뒤 직업이나 스킬이 다르면 캐릭터를 바꾸는 중이므로 버린다. 직전과 같으면 보내지 않는다. 오류면 `game_off`를 한 번 보낸다. `run_cli`는 세 조회 명령만 허용하도록 좁히고, 화면이 멈추지 않게 비동기로 바꾼다.
- [ ] **4단계:** CLI 위치를 찾는다: 기본 위치에 있으면 쓰고, 없으면 실행 중인 `MabinogiMobile.exe`의 폴더에서 찾는다. 찾지 못하면 트레이에 "게임을 켜 주세요"를 표시한다.
- [ ] **5단계:** 첫 실행은 이름 입력 → `/api/register` → 열쇠를 `localStorage`에 저장 → "승인 대기"로 바꾼다. 메뉴는 모집 화면 열기, 휴대폰 연결, 오늘은 쉬기(체크 표시), 종료다. 쉬기는 다음 오전 6시에 풀린다. 모집 화면은 `/#pair=코드`로 연다. 휴대폰 연결은 같은 주소의 QR을 창에 띄우고 5분 뒤 닫는다.
- [ ] **6단계:** 알림을 연결한다. `invite`는 버튼 둘, `confirmed`, `cancelled`, `short`, `party_ready`, `join_request`는 알림만 띄운다. 같은 제안은 같은 사람에게 한 번만 띄운다.
- [ ] **7단계:** `node --test test/reading.test.ts`, `npm run build`, `cargo check` 통과 확인 후 커밋: `커넥터를 출발 알리미로 변경`

### 작업 11: 배포와 실제 시험

- [ ] **1단계:** 사용자가 직접 `npx wrangler login`으로 Cloudflare에 로그인한다. 관리자 코드는 사용자가 정해 `npx wrangler secret put ADMIN_CODE`로 넣는다. `INVITE`도 같은 방법으로 넣는다.
- [ ] **2단계:** `npx wrangler deploy` 후 나온 `workers.dev` 주소를 `tray/src-tauri/src/lib.rs`의 `SERVER`에 넣고 설치 파일을 만든다. 설치는 `run_in_terminal`로 한다(앱 안에서 설치하면 전용 폴더로 들어간다).
- [ ] **3단계:** 확인: 실제 캐릭터 연결, 관리자 등록, 부캐로 바꿨을 때 자동 등록, 휴대폰 QR(와이파이를 끄고), 봇과 함께 제안부터 확정까지, 던전 안에서의 `Dungeon.State`, 부캐의 어비스 횟수가 따로인지.
- [ ] **4단계:** 봇을 회원 목록에서 지우고, 하루 사용량을 Cloudflare 화면에서 확인한다.
- [ ] **5단계:** 메모리의 배포 안내를 새 구조로 고치고 커밋한다. 길드원 배포와 NAS 정리는 사용자가 말할 때 한다.
