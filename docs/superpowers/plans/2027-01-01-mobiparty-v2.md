# MobiParty v2 구현 계획서

> **작업하는 에이전트에게:** 필수 하위 스킬: superpowers:subagent-driven-development 또는 superpowers:executing-plans로 작업 단위마다 진행한다. 단계는 체크박스(`- [ ]`)로 표시한다.

상태: **작업 10까지 완료.** 작업 0은 다른 레이드·어비스 기록과 시험 화면 지우기만 남았다. 작업은 `mobiparty-v2` 브랜치에서 한다.

**목표:** 접속한 길드원끼리 갈 수 있는 곳을 알려 주고 "갈래요"를 모으는 서비스를 Cloudflare 위에 만든다.

**구조:** Cloudflare Worker 하나가 웹 화면과 API를 맡고, 길드 전체 상태는 Durable Object(DO) 하나(`Guild`)의 SQLite에 둔다. 판단 규칙은 입출력이 없는 순수 함수로 떼어 서버와 화면이 함께 쓴다. 커넥터는 지금의 Tauri 프로그램을 고쳐 게임 정보를 보내고, 모집 화면을 작은 창으로 연다.

**기술:** TypeScript, Wrangler 4, Durable Objects(SQLite, WebSocket Hibernation), Vitest + `@cloudflare/vitest-plugin`, `@pushforge/builder`(웹 알림), `qrcode-generator`, Tauri 2, Rust `keyring` 4(Windows 자격 증명 관리자)

**기획서:** [../specs/2027-01-01-departure-notifier-design.md](../specs/2027-01-01-departure-notifier-design.md) / **화면 기준:** [../../mockups/recruit-board.html](../../mockups/recruit-board.html)

## 전체에 적용하는 조건

- 화면 문구, 문서, 커밋 메시지는 한국어로 쓴다.
- 파티를 만들지 않는다. 의향만 모은다.
- 유형은 레이드 4인, 레이드 8인, 어비스. 던전과 수치는 기획서 4절의 표 10줄을 그대로 쓴다.
- 역할: 탱 = 전사·기사·빙결술사, 힐 = 힐러·사제·수도사, 나머지 딜. 4인은 탱1·힐1·딜2, 8인은 탱·힐 각 1명 이상.
- 자동 추천은 권장 전투력 이상, 직접 모집은 모집자의 하한 이상, "갈래요"는 최소 전투력 이상. 셋 모두 마도 저항을 확인한다.
- 주간 초기화는 월요일 06:00(한국 시각)이다.
- 화면은 검은색 다크테마, 휴대폰 폭 기준, 가로 스크롤 없음, 빈 공간 낭비 없음.
- 무료 한도(하루 요청 100,000회) 안에서 돈다. 재화, 아이템, 생활 스킬은 보내지 않는다.
- Cloudflare 로그인, 관리자 코드, 비밀 키 등록은 사용자가 직접 한다. 비밀 값은 `.dev.vars`와 Cloudflare secret에만 두고 git에 넣지 않는다.
- NAS의 지금 서버와 `.env`, docker 이미지는 건드리지 않는다.

## 특히 볼 것

기획서가 직접 말하지 않지만 실제로 문제가 되기 쉬운 것이다. 각 항목의 시험은 괄호 안 작업에 넣었다.

1. 접속자 30명인데 힐러가 없을 때도 조합 계산이 느려지지 않고 바로 "불가능"을 준다. (작업 1)
2. 지난주에 횟수를 다 쓴 부캐가 월요일 06:00 뒤에는 다시 갈 수 있는 것으로 계산된다. (작업 1)
3. 인터넷이 몇 초 끊겼다 이어져도 "갈래요"가 사라지지 않고 알림도 다시 오지 않는다. (작업 4, 6)
4. 내보낸 길드원이 열어 둔 화면도 즉시 끊기고, 그 사람의 "갈래요"도 사라진다. (작업 3)
5. 캐릭터 이름에 `<b>`나 따옴표를 넣어도 다른 사람 화면에서 글자로만 보인다. (작업 8)

## 파일 구성

새 폴더 `app/`에 만든다. 기존 `server/`는 2027-01-02에 지웠다.

| 파일 | 맡는 일 |
|---|---|
| `app/wrangler.jsonc`, `package.json`, `vitest.config.ts` | 설정 |
| `app/src/rules.ts` | 역할, 입장 조건, 자리 계산, 가능한 조합, 주간 초기화. 입출력 없음 |
| `app/src/catalog.ts` | 던전 표 첫 값 |
| `app/src/alerts.ts` | 지금 누구에게 어떤 알림을 보낼지 결정. 입출력 없음 |
| `app/src/store.ts` | DO의 SQLite 표와 읽기·쓰기 |
| `app/src/auth.ts` | 토큰 만들기, 해시, 쿠키 |
| `app/src/push.ts` | 웹 알림 보내기 |
| `app/src/guild.ts` | DO. 접속, 메시지 처리, 예약 작업 |
| `app/src/index.ts` | 주소 나누기, 출처 확인 |
| `app/web/` | `index.html`, `app.js`(모집 화면), `account.js`(가입·기기·관리), `art.js`(그림), `style.css`, `sw.js`, `manifest.webmanifest`, 아이콘 |
| `app/test/` | 작업별 시험 |
| `tray/src/main.ts`, `tray/src-tauri/src/lib.rs` | 커넥터 수정 |

---

## 작업 0: 먼저 시험하기

코드를 본격적으로 만들기 전에 기획이 달라질 수 있는 것을 확인한다. 결과는 `docs/spike-results.md`에 적고, 아래 표대로 계획을 고친 뒤 작업 1로 간다.

**파일:** 만들기 `spike/`(끝나면 지움), `docs/spike-results.md`

- [x] **1단계:** `git init`, `.gitignore`(`node_modules`, `dist`, `target`, `.wrangler`, `.dev.vars`, `.env`, `spike`)를 만들고 지금 상태를 첫 커밋으로 남긴다. GitHub에는 올리지 않는다.
- [x] **2단계:** 알림 시험용 Worker를 만든다. 비밀 주소로만 열리는 한 화면에 "알림 허용"과 "10초 뒤 보내기" 버튼을 두고 `@pushforge/builder`로 보낸다. 길드 정보는 넣지 않는다.
- [x] **3단계:** 사용자가 `npx wrangler login`을 한 뒤 배포하고, 아이폰 12(홈 화면에 추가)와 갤럭시 기기에서 **화면을 잠근 채** 알림을 받는다.
- [ ] **4단계:** CLI 기록 스크립트(`spike/record/record.mjs`, 만들고 시험함)로 `get_my_info`, `get_activity`, `get_growth_guide`, `get_quests`, `get_current_environment`를 10초마다 읽어 **바뀐 값만** 적는다. 조회 명령만 쓴다. `GameSpaceDisplayName`(지금 있는 곳 이름)으로 레이드 안인지 알 수 있을 가능성이 크다. MobiMate에는 카브락 "먼 바다의 바위 협곡", 에이렐 "먼 바다의 춤추는 바람"이 적혀 있다. 사용자가 평소처럼 레이드 한 번, 어비스 한 번을 도는 동안 켜 둔다.
- [ ] **5단계:** 기록에서 (가) 레이드 안에 있음을 알 수 있는 값, (나) 끝낸 레이드를 알 수 있는 값을 찾는다. (나)는 `get_quests`의 "카브락 토벌 완료", "에이렐 토벌 완료" 같은 제목과, 레이드 `RemainingCount`가 줄어든 순간을 함께 본다. 크라테야와 스카스의 제목은 아직 모른다.
**중간 결과 (2027-01-01):**
- 아이폰12: 홈 화면에 추가한 아이콘에서 알림 도착(0.8초), 사용자 확인. 사파리 화면에서는 알림을 켤 수 없어 안내가 꼭 필요하다.
- 트라이폴드(Chrome): 5번 모두 도착(0.5~0.7초). 다만 Chrome이 "스팸일 수 있음"으로 내용을 가렸다. Google 설명으로는 기기 안의 모델이 알림의 제목·본문·버튼 글을 보고 판단하며, 사용자가 그 사이트를 항상 허용할 수 있다. 이렇게 가려진 것은 "🔥 시즌3 어비스 어려움, 힐러 1명만 더 있으면 돼요" / "MobiParty 알림 시험입니다"이다.
- 문구 비교(트라이폴드, 23:11): 아래 셋은 가려지지 않고 그대로 보였다. 각 한 번씩만 시험했다.
  - "시즌3 어비스 어려움 3/4명" / "힐러 자리가 비어 있습니다. 모인 사람: 가람, 나래, 다온"
  - "MobiParty 길드 모집" / "가람, 나래, 다온 님이 시즌3 어비스 어려움에 가려고 합니다"
  - "가람 님이 시즌3 어비스에 가고 싶어 해요" / "지금 3명 모였어요. 힐러를 기다리고 있어요"
- 접힌 알림에서는 제목이 두세 글자만 보인다("가람…", "시즌…"). **어디로, 몇 명, 무엇이 필요한지는 본문 앞 두 줄 안에 모두 넣는다.**
- 작업 6의 알림 문구를 친근한 말투로 바꿨고, 확정한 문구 4개가 트라이폴드에서 모두 가려지지 않고 보였다(사용자 확인).
- 아이패드에어4: 알림 도착, 사용자 확인.
- 탭S10울트라: 3번 모두 기기에 도착(0.5~0.7초). 방해금지가 켜져 있으면 알림이 보이지 않았고, 끄니 보였다(사용자 확인). 서버에서는 두 경우가 똑같이 "도착"으로 보인다.

**레이드 기록 결과 (2027-01-01, 에이렐 1회, 클리어):**
- 안에 있는지: `GameSpaceDisplayName`이 "먼 바다의 춤추는 바람"이 됐고, `get_quests`에 "에이렐 클리어"(남은 부활 횟수)가 생겼다.
- 클리어: 전투가 끝나고 10초 안에 `get_growth_guide`의 "레이드" `RemainingCount`가 4→3이 됐다. 그다음 `get_quests`에 "에이렐 토벌 완료"가 떴지만 **약 10초 만에 사라졌다.**
- 판단 방법: **"○○ 클리어" 퀘스트로 어느 레이드인지 기억해 두고, 레이드 횟수가 줄면 그 레이드를 끝낸 것으로 본다.** "○○ 토벌 완료"를 봤을 때도 끝낸 것으로 본다. 제목의 `<color>` 표시는 지우고 비교한다.
- 들어가는 순간 전투력이 121,573→119,009로 낮게 나왔다가 10초 뒤 돌아왔다. 두 번 연속 같은 값일 때만 보낸다.
- 아직 모름: 크라테야, 스카스, 카브락, 어비스의 실제 기록. 중도 포기했을 때의 값.

- [ ] **6단계:** 결과를 적고 시험용 Worker와 `spike/`를 지운다. 공개 전에 `workers.dev` 이름을 사용자가 고른 것으로 바꾼다(첫 배포 때 `mobiparty-push-spike`로 자동 등록됨).

| 시험 | 안 되면 |
|---|---|
| 아이폰 알림 | 아이폰 사용자는 PC 알림을 받게 하고, 연결 안내에서 아이폰 알림을 뺀다 |
| 끝낸 레이드 알기 | 레이드 전체 횟수가 0일 때만 자동으로 막고, 던전마다 "이번 주에 끝냈어요"를 직접 누르게 한다 |
| 레이드 안인지 알기 | 어비스와 일반 던전만 알림을 미루고, 레이드 중에는 알림이 갈 수 있음을 받아들인다 |

---

## 작업 1: 판단 규칙

**파일:** 만들기 `app/package.json`, `app/tsconfig.json`, (`app/vitest.config.ts`와 `app/wrangler.jsonc`는 서버 코드가 생기는 작업 2에서 만든다) `app/src/rules.ts`, `app/src/catalog.ts`, 시험 `app/test/rules.test.ts`

**다음 작업에 내주는 것:**
```ts
export type Role = "탱" | "힐" | "딜";
export type Tier = { id: string; dungeon: string; name: string; tier: string; size: 4 | 8; kind: "raid" | "abyss"; min: number; rec: number; over: number; resist: number; order: number };
export type Char = { id: number; member: number; name: string; realm: string; job: string; level: number; cp: number; resist: number; raidLeft: number | null; abyssLeft: number | null; done: string[]; seenAt: number };
export const roleOf: (job: string) => Role;
export function weekStart(now: number): number;                       // 가장 최근 월요일 06:00 KST
export function canEnter(c: Char, t: Tier, floor: number, now: number): boolean;
export function pickChar(chars: Char[], current: number | null, t: Tier, floor: number, now: number): Char | undefined; // 현재 캐릭터 먼저, 다음은 전투력 높은 순
export function seats(t: Tier, joined: Char[]): { filled: (Char | null)[]; slots: (Role | "무")[]; extra: Char[]; missing: (Role | "무")[] };
export function possible(t: Tier, people: { member: number; chars: Char[] }[], floor: number, now: number, must?: number): boolean;
export function bestTier(tiers: Tier[], dungeon: string, people: { member: number; chars: Char[] }[], now: number, must?: number): Tier | undefined; // 가장 높은 난이도
```
`catalog.ts`는 `export const CATALOG: Tier[]`로 기획서 표의 10줄을 담는다. `over`(압도 전투력)는 시안 `recruit-board.html`의 `D` 배열 값을 쓴다.

- [x] **1단계: 시험을 먼저 쓴다.**
  - `권장 경계`: 어비스 어려움에서 전투력 111,000·저항 3,200은 `canEnter`가 true, 110,999는 false, 저항 3,199는 false
  - `4인 조합`: 전사·사제·궁수·화염술사 → true. 전사·전사·사제·궁수 → false
  - `8인 조합`: 탱1·힐1·딜6 → true. 힐 없이 8명 → false
  - `한 사람은 한 자리`: 힐러 부캐를 가진 전사 한 명과 딜러 2명 → false
  - `30명인데 힐러 없음`: false이고 50ms 안에 끝난다
  - `must`: 본인이 조건에 못 미치면 나머지로 가능해도 false
  - `주간 초기화`: `seenAt`이 지난주이고 `abyssLeft: 0`인 캐릭터는 월요일 06:00 KST 전 false, 06:00 정각 true. `done`도 같다
  - `횟수 모름`: `raidLeft: null`이면 막지 않는다
  - `자리`: 탱 2·힐 1이 누른 4인 → `extra` 1명, `missing`은 `["딜","딜"]`
- [x] **2단계:** `npx vitest run test/rules.test.ts` → 함수가 없어 실패
- [x] **3단계:** 구현한다. `possible`은 자리를 하나씩 되짚는 방식 대신 **탱 후보 × 힐 후보 쌍을 돌며** 나머지 자리를 채울 수 있는 사람 수를 센다(4인은 딜 2명 이상, 8인은 아무나 6명 이상). `must`가 쌍에도 나머지에도 들 수 없으면 그 쌍은 버린다.
- [x] **4단계:** 같은 명령 → 모두 통과
- [x] **5단계:** 커밋 `판단 규칙과 던전 표 추가`

## 작업 2: 가입과 승인

**파일:** 만들기 `app/src/auth.ts`, `store.ts`, `guild.ts`, `index.ts`, 시험 `app/test/join.test.ts`

**내주는 것:**
```ts
// auth.ts
export function newToken(): string;                         // 임의 32바이트, base64url
export function hash(token: string): Promise<string>;       // SHA-256
// store.ts
export type Member = { id: number; name: string; state: "pending" | "active" | "removed"; admin: boolean; rest: boolean; code: string; createdAt: number; removedAt: number | null };
export type Device = { id: number; member: number; kind: "connector" | "web"; label: string; seenAt: number };
```
표: `member`, `device`(토큰은 해시만), `char`, `intent`, `recruit`, `tier`, `push_sub`, `alert_log`, `ticket`, `attempt`. 표는 쓰는 작업에서 하나씩 만든다(작업 2는 `member`, `device`, `attempt`). DO 이름은 `guild` 하나로 고정하고 `new_sqlite_classes`로 등록한다.

| 주소 | 하는 일 |
|---|---|
| `POST /api/join` `{invite, name, info, label}` | 신청을 만들고 `{token, code}`를 준다. `code`는 4자리 확인 번호 |
| `GET /api/me` | 내 상태 `{state, name, admin, code}` |
| `POST /api/admin/claim` `{code}` | 관리자가 한 명도 없을 때만 관리자 코드로 첫 길드장 등록 |
| `GET /api/admin/members`, `POST /api/admin/approve` `{id, existing}`(목록에서 본 `existing`을 그대로 보낸다. 그사이 같은 이름이 승인됐으면 409), `POST /api/admin/reject` `{id}`, `POST /api/admin/role` `{id, admin}` | 관리자만 |

인증은 `Authorization: Bearer`(커넥터) 또는 `__Host-mp` 쿠키(웹, HttpOnly·Secure·SameSite=Lax). 쿠키로 들어온 쓰기 요청과 WebSocket은 `Origin`이 같은 주소인지 확인한다. 비밀 값: `INVITE`, `ADMIN_CODE`. 관리자 코드도 같은 IP에서 한 시간에 5번까지만 받는다.

- [x] **1단계: 시험을 쓴다.**
  - 초대코드가 틀리면 403, 이름이 비었거나 12자를 넘으면 400
  - 신청 직후 `/api/me`는 `pending`, `/api/admin/members`는 403
  - 승인하면 같은 토큰으로 `active`
  - 같은 이름의 활성 회원이 있으면 신청 목록에 `existing: true`가 붙고, 승인하면 **새 회원이 아니라 그 회원의 기기**로 붙는다
  - `claim`은 두 번째부터 409, 코드가 틀리면 403
  - 같은 IP에서 한 시간에 신청 5번을 넘으면 429, 대기 신청이 30개면 429
  - DB의 `device` 표에 원래 토큰 문자열이 없다
- [x] **2단계:** `npx vitest run test/join.test.ts` → 실패
- [x] **3단계:** 구현한다.
- [x] **4단계:** 같은 명령 → 통과
- [x] **5단계:** 커밋 `가입 신청과 길드장 승인 추가`

## 작업 3: 기기 연결, 끊기, 지우기

**파일:** 수정 `store.ts`, `guild.ts`, `index.ts`, 시험 `app/test/device.test.ts`

| 주소 | 하는 일 |
|---|---|
| `POST /api/device/code` | 6자리 번호와 QR 주소 `/link#번호`. 5분, 한 번만, 다섯 번 틀리면 폐기 |
| `POST /api/device/link` `{code, label}` | 웹 쿠키를 준다 |
| `POST /api/ticket` | 30초, 한 번만 쓰는 입장권. 커넥터의 WebSocket과 모집 화면 열기에 쓴다 |
| `POST /api/open` `{ticket}` | 입장권을 웹 쿠키로 바꾼다 |
| `GET /api/devices`, `POST /api/device/revoke` `{id}`, `POST /api/logout`, `POST /api/leave` | 본인 기기 목록, 끊기, 로그아웃, 탈퇴 |
| `POST /api/admin/remove` `{id}` | 내보내기 |

커넥터가 연 모집 화면의 쿠키는 그 커넥터에 딸린 기기(`device.parent`)로 두어 목록에 따로 보이지 않고 커넥터와 함께 끊긴다. 새 표를 만드는 작업(4, 5, 6, 7)은 **`Store.wipe`에 그 표를 더하고, 내보내기·탈퇴 때 지워지는 시험을 그 작업에 넣는다.**

번호와 입장권은 주소의 `#` 뒤에 두어 서버 기록에 남지 않게 한다.

- [x] **1단계: 시험을 쓴다.**
  - 번호는 한 번 쓰면 두 번째는 410, 5분 1초 뒤 410
  - 틀린 번호 5번 → 맞는 번호도 410. 여러 번호를 바꿔 가며 찍는 것도 IP마다 10분에 10번을 넘으면 429
  - 입장권은 31초 뒤 401, 두 번째 사용 401
  - 기기 하나를 끊으면 그 기기만 401이고 다른 기기는 그대로
  - 내보내면 열려 있던 WebSocket이 코드 4003으로 닫히고, 그 사람의 `intent`와 `recruit`가 사라지며, 다른 사람의 다음 상태에 나오지 않는다
  - 내보낸 기록은 30일 뒤, 답 없는 신청은 7일 뒤 지워지고, 90일 안 쓴 기기는 401
  - 탈퇴하면 `char`, `push_sub`, `device`가 바로 0줄
  - 마지막 관리자는 탈퇴하거나 관리자에서 내려올 수 없다(409)
- [x] **2~4단계:** 실패 확인 → 구현 → `npx vitest run test/device.test.ts` 통과. 날짜가 지난 것은 하루 한 번 DO 알람에서 지운다.
- [x] **5단계:** 커밋 `기기 연결과 끊기 추가`

## 작업 4: 접속과 캐릭터 기억

**파일:** 수정 `guild.ts`, `store.ts`, 시험 `app/test/presence.test.ts`

**커넥터 → 서버** (`GET /api/ws?ticket=…`):
```ts
type FromConnector =
  | { type: "info"; realm: string; job: string; level: number; cp: number; resist: number; raidLeft: number | null; abyssLeft: number | null; cleared: string[]; busy: boolean }
  | { type: "game_off" }
  | { type: "rest"; on: boolean };
type ToConnector =                                         // 툴팁과 PC 알림
  | { type: "status"; character: string; picks: string[]; rest: boolean }
  | { type: "alert"; title: string; body: string; tier: string };
```
캐릭터는 `(회원, 서버, 직업)`으로 구분한다. 커넥터는 값이 바뀌었을 때와 5분마다 보낸다.

회원의 상태는 `online`(커넥터 연결, 게임 켜짐), `game_off`, `grace`(끊긴 지 60초 안), `offline`. 인원으로 세는 것은 `online`과 `grace`뿐이다.

- [x] **1단계: 시험을 쓴다.**
  - 처음 보는 직업이 오면 캐릭터가 늘고 이름은 빈칸, 같은 직업이 다시 오면 값만 바뀌고 이름은 그대로
  - 전투력이 음수, 문자열, 10억 이상이면 무시하고 연결은 유지
  - 직업이 비었거나 레벨 0(캐릭터 선택 화면)이면 캐릭터를 만들지 않고 `game_off`로 본다
  - 끊기고 59초 뒤 다시 붙으면 `intent`가 그대로, 61초면 사라진다
  - 커넥터가 둘(PC 두 대)이면 하나가 끊겨도 `online`
  - 웹 화면만 연 사람은 `online`이 아니다
  - "오늘은 쉬기"는 커넥터와 웹 어디서 켜도 양쪽에 반영되고, 다음 날 06:00(한국 시각)에 저절로 풀린다
- [x] **2~4단계:** 실패 확인 → 구현 → `npx vitest run test/presence.test.ts` 통과. WebSocket은 Hibernation(`ctx.acceptWebSocket`)으로 받고, 60초 유예는 메모리 타이머가 아니라 DO 알람으로 잰다.
- [x] **5단계:** 커밋 `접속 상태와 캐릭터 기억 추가`

## 작업 5: "갈래요"와 직접 모집

**파일:** 수정 `guild.ts`, `store.ts`, 시험 `app/test/intent.test.ts`

**화면 → 서버:**
```ts
type FromWeb =
  | { type: "join"; tier: string } | { type: "cancel"; tier: string }
  | { type: "recruit"; tier: string; floor: number } | { type: "stop"; tier: string }
  | { type: "made"; tier: string }                       // 게임에서 만들었어요
  | { type: "name"; char: number; name: string } | { type: "forget"; char: number }
  | { type: "done"; char: number; dungeon: string; on: boolean }
  | { type: "rest"; on: boolean };
```
**서버 → 화면:** 바뀔 때마다 사람별 전체 상태 하나.
```ts
type State = {
  type: "state"; me: { member: number; name: string; admin: boolean; rest: boolean; current: number | null; chars: Char[] };
  online: { member: number; name: string; job: string; cp: number }[];
  tiers: Tier[]; lists: { tier: string; joined: { member: number; name: string; job: string }[]; recruit: { by: string; floor: number } | null; possible: boolean; fit: number; call: { name: string; job: string }[] }[];
  error?: string;
};
```
- [x] **1단계: 시험을 쓴다.**
  - 최소 전투력 이상이면 `join` 성공, 미만이면 `error`와 함께 명단 그대로
  - 현재 캐릭터가 못 가면 부캐로 들어간다
  - 커넥터가 꺼진 사람의 `join`은 "커넥터를 켜 주세요"
  - 정원이 차도 `join`을 막지 않는다
  - `recruit`는 모집자를 명단에 넣고, 하한은 `min`~`over`로 맞춘다. 하한을 올려도 이미 누른 사람은 남는다
  - 모집자가 오프라인이 되면 모집은 끝나고 다른 사람의 "갈래요"는 남는다
  - `stop`과 `made`는 모집자나 명단에 있는 사람만 할 수 있다
  - 그 던전의 이번 주 횟수를 다 쓰면 `intent`가 저절로 사라진다
  - **다른 사람의 상태에 내 부캐 목록과 주간 횟수가 없다**(JSON 전체에서 부캐 이름을 찾아 확인)
- [x] **2~4단계:** 실패 확인 → 구현 → `npx vitest run test/intent.test.ts` 통과
- [x] **5단계:** 커밋 `갈래요와 직접 모집 추가`

## 작업 6: 알림 판단

**파일:** 만들기 `app/src/alerts.ts`, 수정 `guild.ts`, 시험 `app/test/alerts.test.ts`

```ts
export type Alert = { member: number; kind: "combo" | "one" | "full"; tiers: string[]; title: string; body: string };
export type Log = { member: number; kind: Alert["kind"]; tier: string; at: number }[];
export const LIMITS = { comboHoldMs: 60_000, comboPerMemberMs: 3_600_000, comboPerDungeonMs: 86_400_000, oneMs: 1_800_000 };
export function decide(world: World, log: Log, now: number): Alert[];   // World = 접속자, 캐릭터, 명단, 모집, 조합이 생긴 시각
```
- [x] **1단계: 시험을 쓴다.**
  - 조합이 59초면 없음, 60초면 갈 수 있는 사람 모두에게 `combo`
  - 세 던전이 함께 가능하면 한 사람에게 알림 하나, `tiers` 3개
  - 같은 던전의 입문과 어려움이 모두 가능하면 어려움만
  - 같은 사람에게 59분 뒤 다른 던전 조합 → 없음, 60분 → 있음. 같은 던전은 23시간 뒤 → 없음
  - 힐러 한 자리가 비면 `one`은 조건 되는 힐러에게만. 아무 곳도 누르지 않은 사람도 받고, 이미 누른 사람은 받지 않는다
  - 인원이 모이면 명단의 모두에게 똑같은 `full` 한 번. `made` 뒤 다시 모이면 다시 한 번
  - 쉬는 사람과 던전 안(`busy`)인 사람은 없음. 나온 뒤에도 여전히 맞으면 그때 보낸다
  - 60초 안에 끊겼다 이어진 사람에게 같은 알림이 다시 가지 않는다
  - 문구: 친근한 말투(사용자 결정). 이모지는 넣지 않는다. 제목은 `"시즌3 어비스 어려움"`처럼 던전과 난이도, 여러 곳이면 `"지금 갈 수 있는 곳"`. 본문은 아래와 같고 제목 없이 읽어도 뜻이 통해야 한다.
    - combo 한 곳: `"시즌3 어비스에 갈 수 있는 4명이 접속해 있어요. 같이 갈래요?"`
    - combo 여러 곳: `"시즌3 어비스, 에이렐에 갈 수 있는 사람들이 접속해 있어요. 같이 갈래요?"`
    - one: `"시즌3 어비스에 3명 모였어요. 힐러를 기다리고 있어요"`
    - full: `"시즌3 어비스에 4명 다 모였어요. 게임에서 만나요"`
- [x] **2~4단계:** 실패 확인 → 구현 → `npx vitest run test/alerts.test.ts` 통과. DO는 상태가 바뀔 때와 알람에서 `decide`를 부르고, 다음 알람은 유예 끝, 조합 60초, 제한이 풀리는 시각, 하루 정리 가운데 가장 이른 때로 잡는다.
- [x] **5단계:** 커밋 `세 가지 알림 판단 추가`

## 작업 7: 알림 보내기

**파일:** 만들기 `app/src/push.ts`, `app/web/sw.js`, `app/web/manifest.webmanifest`, 수정 `guild.ts`, `index.ts`, 시험 `app/test/push.test.ts`

`POST /api/push` `{subscription}`, `DELETE /api/push`. 비밀 값 `VAPID_PRIVATE_KEY`. `push.ts`는 `send(sub, alert): Promise<"ok" | "gone" | "fail">`.

- [x] **1단계: 시험을 쓴다**(바깥으로 나가는 요청은 가짜로 바꾼다).
  - 휴대폰을 연결한 사람은 웹 알림만, 연결하지 않은 사람은 커넥터에 `{type:"alert", title, body, tier}`만
  - 404나 410이 오면 그 주소를 지우고 **같은 알림을 커넥터로** 보낸다
  - 500이면 한 번만 다시 시도하고, 실패해도 다른 사람의 알림은 간다
  - 알림 주소는 알려진 푸시 서비스(`fcm.googleapis.com`, `*.push.apple.com`, `*.notify.windows.com`, `updates.push.services.mozilla.com`)만 받고 나머지는 400
  - 가입 신청이 오면 관리자에게, 새 기기가 붙으면 본인의 다른 기기에 알린다
- [x] **2~4단계:** 실패 확인 → 구현 → `npx vitest run test/push.test.ts` 통과. 유효 시간은 10분으로 두어 늦은 알림이 오지 않게 하고, 알림을 누르면 `/#던전`이 열린다.
- [x] **5단계:** 커밋 `휴대폰과 PC 알림 보내기 추가`

## 작업 8: 모집 화면

**파일:** 만들기 `app/web/index.html`, `app.js`, `art.js`, `style.css`, 시험 `app/test/board.test.ts`

시안 `recruit-board.html`에서 모양, 그림, 문구를 그대로 옮기고 "연습용 조작"만 뺀다. 가짜 상태 `S`를 서버의 `State`로 바꾼다. 자리 계산은 `rules.ts`를 묶은 파일을 함께 쓰고 다시 만들지 않는다. 시안의 `esc`는 `'`도 바꾸도록 고친다.

- [x] **1단계: 시험을 쓴다.** `app.js`는 `render(state: State): string`을 내보낸다.
  - 이름 `<b>"x'` → 결과에 `<b>"x'`가 그대로 없다
  - 거의 다 모인 곳이 맨 위, 누른 사람이 없으면 빈자리 칸이 없다
  - 접속자 30명이면 모닥불에 8명과 "외 22명"
  - 4명이 모이면 명단, "이름 복사", "게임에서 만들었어요"
- [x] **2~4단계:** 실패 확인 → 옮기기 → `npx vitest run test/board.test.ts` 통과
- [x] **5단계:** 연결이 끊기면 위에 "다시 연결하는 중"을 띄우고 1·2·5·10초 간격으로 다시 잇는다. 4003으로 닫히면 다시 잇지 않고 로그인 안내를 보인다.
- [x] **6단계:** `npx wrangler dev`로 띄우고 390×844, 300×420, 1000×900에서 시안과 나란히 비교한다. 가로 스크롤이 없어야 한다.
- [x] **7단계:** 커밋 `모집 화면 추가`

## 작업 9: 가입 안내, 내 기기, 관리 화면

**파일:** 만들기 `app/web/account.js`, 수정 `index.html`, `style.css`, `index.ts`, 시험 `app/test/admin.test.ts`

- [x] **1단계: 시험을 쓴다.** `POST /api/admin/tier`는 관리자만, `0 < min ≤ rec ≤ over`, 인원은 4 또는 8만 받는다. 고치면 접속자에게 새 상태가 바로 간다. 난이도를 지우면 그곳의 "갈래요"와 모집도 사라진다.
- [x] **2단계:** 실패 확인 → 구현 → `npx vitest run test/admin.test.ts` 통과
- [x] **3단계:** 화면을 만든다. 모두 시안의 아래 창 모양을 쓴다.
  - 승인 대기: 확인 번호를 크게, "카톡에 이 번호를 적어 주세요"
  - 기기 연결: QR과 6자리 번호, 남은 시간
  - 휴대폰 첫 화면: 번호 입력, 알림 허용. 아이폰은 사파리로 열면 "공유 → 홈 화면에 추가" 그림 안내를 먼저 보인다. 알림을 허용하면 바로 시험 알림을 보내고 "알림이 보였나요?"를 묻는다. 안 보였다고 하면 방해금지 끄기(또는 브라우저를 방해금지 예외로 넣기)와, 갤럭시 Chrome에서 "스팸일 수 있음"이 뜨면 항상 허용하기를 안내한다
  - 내 기기: 이름, 마지막 접속, 끊기. 로그아웃, 탈퇴(한 번 더 묻기)
  - 관리: 신청(이름, 서버, 직업, 전투력, 확인 번호, "이미 있는 이름의 새 기기"), 회원과 기기 수, 내보내기, 부관리자, 던전 표
- [x] **4단계:** 가입 → 승인 → 휴대폰 연결 → 기기 끊기를 브라우저 두 개로 끝까지 눌러 본다.
- [x] **5단계:** 커밋 `가입, 기기, 관리 화면 추가`

## 작업 10: 커넥터

**파일:** 수정 `tray/src/main.ts`, `tray/index.html`, `tray/src/styles.css`, `tray/src-tauri/src/lib.rs`, `Cargo.toml`, `capabilities/default.json`

**Rust 명령:**
```rust
fn config() -> &'static str                                      // 서버 주소. 초대코드는 가입할 때 적는다
fn token_get() -> Option<String>; fn token_set(t: String) -> Result<(), String>; fn token_clear() -> Result<(), String>
fn run_cli(cmd: String) -> Result<String, String>                // 허용 목록: get_my_info, get_activity, get_growth_guide, get_quests, get_current_environment
fn pick_cli() -> Result<String, String>                          // 사용자가 게임 폴더의 CLI를 고른다
fn open_board(ticket: String) -> Result<(), String>              // 430×860 창으로 /open#입장권
```
- [x] **1단계:** Rust 시험을 쓴다: `run_cli("write_chat")`과 `run_cli("get_my_info x")`는 거절, `find_cli`는 기본 위치 → 각 드라이브의 `\Nexon\MabinogiMobile\` 순으로 찾고 없으면 `None`. 사용자가 고른 위치만 커넥터 설정 파일에 저장한다(개인 정보가 아니며 PC마다 달라 서버에 둘 수 없다). `cargo test` → 실패 → 구현 → 통과
- [x] **2단계:** 인증을 `keyring` 4로 Windows 자격 증명 관리자에 둔다. 지금의 `localStorage` 이름은 가입 칸의 첫 값으로만 쓰고 지운다.
- [x] **3단계:** 서버가 커넥터의 출처(`http://tauri.localhost`)에서 오는 `Authorization` 요청을 받게 한다. 그 밖의 출처는 거절한다(`app/test/join.test.ts`에 추가).
- [x] **4단계:** 첫 실행은 이름 한 칸, 다음은 "승인 대기, 확인 번호". 승인되면 창을 닫고 트레이로 간다.
- [x] **5단계:** 트레이 글: 캐릭터, 직업, 전투력, 마도 저항, "갈래요"를 누른 곳. Windows 제한 때문에 120자에서 자르며 누른 곳을 먼저 줄인다. 끊기면 "연결 안 됨".
- [x] **6단계:** 메뉴: 모집 화면 열기, 기기 연결, 오늘은 쉬기, 이 PC에서 로그아웃, 종료. 모집 화면 창에는 커넥터 명령 권한을 주지 않는다. 창 크기와 위치는 기억한다.
- [x] **7단계:** 게임 정보는 20초마다 읽되 바뀌었을 때와 5분마다만 보낸다. 작업 0에서 찾은 값으로 `cleared`와 `busy`를 채운다. 레이드 안에서는 `get_quests`와 `get_growth_guide`를 5초마다 읽는다(완료 제목이 약 10초만 보이기 때문). 전투력은 두 번 연속 같을 때만 보낸다.
- [ ] **8단계:** `npm run tauri build` 성공. 설치본으로 가입, 재시작 뒤 자동 접속, 알림, 로그아웃을 확인한다. Windows 자격 증명 관리자에 항목이 생기고 로그아웃하면 사라지는지 본다.
- [x] **9단계:** 커밋 `커넥터를 새 서버에 맞춤`

## 작업 11: 가상 길드원 시험과 공개

**파일:** 만들기 `app/bots.ts`, 수정 `README.md`

- [x] **1단계:** `bots.ts`는 로컬 서버에만 가짜 길드원 30명을 접속시킨다. 주소가 `localhost`가 아니면 멈춘다. 접속, 끊김, 직업 바꾸기, "갈래요"를 섞고, 한 시간을 1분으로 줄여 **사람마다 받은 알림 수**를 표로 낸다.
- [ ] **2단계:** 한 사람이 하루 저녁(4시간)에 받는 알림 수를 사용자에게 보여 주고 `LIMITS`를 정한다.
- [x] **3단계:** 전체 시험 `npx vitest run`, `cargo test`, `npm run build` 통과
- [ ] **4단계:** 사용자가 `INVITE`, `ADMIN_CODE`, `VAPID_PRIVATE_KEY`를 `npx wrangler secret put`으로 직접 넣는다. 배포한 뒤 사용자가 첫 길드장으로 등록한다.
- [ ] **5단계:** 사용자의 PC와 휴대폰 4종(아이폰12, 아이패드에어4, 탭S10울트라, 트라이폴드)에서 가입부터 알림까지 확인한다.
- [ ] **6단계:** 믿을 만한 길드원 2~3명과 며칠 써 보고, 문제가 없으면 전체에 커넥터를 나눈다.
- [ ] **7단계:** NAS의 옛 서버를 멈출지 사용자에게 묻는다. 묻기 전에는 그대로 둔다.

---

## 사용자가 직접 해야 하는 것

| 언제 | 할 일 |
|---|---|
| 작업 0 | Cloudflare 가입과 로그인, 휴대폰에서 알림 허용, 기록을 켜 둔 채 레이드와 어비스 한 번씩 |
| 작업 11 | 비밀 값 세 개 넣기, 첫 길드장 등록, 휴대폰 확인, 길드원에게 나누기 |

## 이번에 하지 않는 것

자동 업데이트, 웹 채팅, 시간 예약, 통계, 커넥터 코드 서명. 서명이 없으면 길드원이 설치할 때 Windows의 "알 수 없는 게시자" 경고를 볼 수 있다.
