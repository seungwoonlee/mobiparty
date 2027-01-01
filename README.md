# MobiParty

마비노기 모바일 아이라서버 전설 길드의 레이드·어비스 모집 도우미. 지금 접속한 길드원으로 갈 수 있는 곳을 찾아 알리고, "갈래요"를 모은다. 게임 안의 파티는 길드원이 직접 만든다.

| 폴더 | 내용 |
|---|---|
| `app/` | 서버와 모집 화면 (Cloudflare Workers) |
| `tray/` | 커넥터 (Windows 트레이, Tauri) |
| `docs/` | 기획서, 계획서, 시안 |

## 이 PC에서 돌려 보기

`app/.dev.vars`에 `INVITE`, `ADMIN_CODE`, `VAPID_PRIVATE_KEY`가 있어야 한다.

```powershell
cd app; npm install; npm run dev     # http://localhost:8788
node bots.ts up 8                    # 가짜 길드원 8명 접속
node bots.ts open                    # 가짜 길드장의 모집 화면 주소(30초 동안 한 번)
```

시험: `app`에서 `npm test`와 `npm run check`, `tray`에서 `npm test`와 `npx tsc --noEmit`, `tray/src-tauri`에서 `cargo test`. 저녁 동안의 알림 횟수 어림: `app`에서 `npm run sim`(몇 분 걸림).

## 공개하기

1. `app`에서 `node keys.mjs`. 비밀 값 세 개가 `app/.env.public.json`에 생긴다. git에는 들어가지 않는다. 잃어버리면 모든 휴대폰이 알림을 다시 켜야 하므로 따로 보관한다.
2. `npx wrangler deploy`. 끝에 나오는 `https://….workers.dev`가 서버 주소다.
3. `npx wrangler secret bulk .env.public.json`.
4. 커넥터를 그 주소로 만든다. 두 값이 없으면 빌드가 멈춘다.

```powershell
cd tray
$env:MOBIPARTY_SERVER = "https://….workers.dev"
$env:MOBIPARTY_INVITE = (Get-Content ../app/.env.public.json | ConvertFrom-Json).INVITE
$env:RUSTFLAGS = "--remap-path-prefix=$HOME=~"   # 실행 파일에 내 PC 경로가 남지 않게
npm run tauri build
```

5. `tray/src-tauri/target/release/bundle/nsis/`의 설치 파일을 깐다. 이름을 적고, "길드장이라면"을 펼쳐 `ADMIN_CODE`를 넣으면 첫 길드장이 된다.
6. 다른 길드원은 이름만 적고, 길드장이 모집 화면에서 확인 번호를 맞춰 보고 승인한다.

서버만 고쳤으면 `npx wrangler deploy`만 다시 한다. 초대코드나 주소가 바뀌면 커넥터도 다시 나눠야 한다.
