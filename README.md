# home-lab

개인·가족용 셀프호스팅 웹앱입니다. Vite + React 프론트엔드, Cloudflare Workers + Hono API, D1(Drizzle) 데이터베이스를 사용합니다.

> **경고: `AUTH_MODE=mock`은 아무 이메일로나 로그인되는 개발용 모드입니다. 인터넷에 공개 배포하면 안 됩니다.** mock 모드는 로컬 개발에서만 쓰세요. 운영 배포는 Google OAuth(`AUTH_MODE=google`)를 사용합니다.

## 기능

- 가족 공간: 가족 생성/멤버 관리, 초대 링크(가족·여행 게스트)
- 여행: 일정(이동 포함), 장소(지도 링크), 예약, 체크리스트, 경비·정산
- 캘린더: 가족 일정과 Google Calendar 구독용 iCal 피드(`/api/v1/calendar-feed/<token>.ics`)
- 할 일, 저장해 둔 장소
- 파일 보관: 가족 전용 Google Drive 폴더 연결(기본 mock, 실제 전환 가능)
- 알림: 웹 푸시(mock/실제 전송), 일정 리마인드(스케줄러)
- AI 파싱/전사: 텍스트·이미지 입력 파싱과 음성 전사(mock, Workers AI, 또는 OpenRouter 폴백)
- MCP: `/mcp` 엔드포인트와 여행 API 키를 이용한 도구 호출
- 홈 화면 위젯 API: 대시보드 조회(읽기 토큰)와 에이전트 상태 전송(쓰기 토큰)
- 레거시 공유 문서(`/api/:doc/*`): Cloudflare Access 인증 기반의 일정·후보·댓글·체크·투표·리비전 공유 API. 개발/프리뷰 빌드에는 예시 문서 `sample-trip` 화면이 포함됩니다.

## 로컬 실행

필요한 것: Node.js 20 이상(Linux/macOS 명령 기준), npm.

```bash
npm ci
cp .dev.vars.example .dev.vars   # 값을 본인 환경에 맞게 교체하세요
npx wrangler d1 migrations apply home-lab-shared-docs --local
```

터미널 1 — Worker/API (포트 8787):

```bash
npx wrangler dev --local --port 8787
```

터미널 2 — 프론트엔드 (포트 5173, `/api`를 8787로 프록시):

```bash
VITE_AUTH_MODE=mock npm run dev
```

확인:

```bash
curl http://127.0.0.1:8787/api/v1/health   # 200 {"status":"ok"}
```

브라우저에서 `http://localhost:5173`을 열고 **개발용 로그인 (Mock)**을 누르면 됩니다. mock 로그인은 입력 이메일을 그대로 사용자 계정으로 만들므로 로컬 전용으로만 쓰세요.

## 셀프호스팅

### 준비물(계정)

- Cloudflare 계정 — Worker, D1, (선택) Workers AI, Access(레거시 API를 쓸 때)
- Google Cloud 프로젝트 — OAuth 클라이언트와 Drive API
- 본인 도메인 — DNS를 Cloudflare에서 관리하면 Worker custom domain으로 연결할 수 있습니다.

### 1. D1 데이터베이스 생성

```bash
npx wrangler d1 create home-lab-prd
```

출력된 `database_id`를 `wrangler.prd.jsonc`의 `d1_databases[0].database_id`에 넣습니다. 템플릿에 들어 있는 `00000000-0000-0000-0000-000000000000`은 예시 값입니다.

### 2. 마이그레이션 적용

Worker 배포 **전에** 원격 D1에 적용합니다(설정 파일만으로는 원격 적용이 되지 않습니다).

```bash
npx wrangler d1 migrations apply home-lab-prd --remote --config wrangler.prd.jsonc
```

### 3. 도메인 설정

`wrangler.prd.jsonc`의 `routes[0].pattern`과 `vars.APP_BASE_URL`을 본인 도메인으로 바꿉니다. 예시 도메인(`home-lab.example.com`)은 그대로 배포하지 마세요.

### 4. Google OAuth 클라이언트

Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → OAuth 2.0 클라이언트 ID(웹 애플리케이션)에서 아래 리디렉션 URI를 등록합니다.

- 로그인 콜백: `https://<본인 도메인>/api/v1/auth/google/callback`
- Drive 연결 콜백(Drive 기능을 쓸 때): `https://<본인 도메인>/api/v1/storage/google/callback`

Drive 기능을 쓴다면 같은 프로젝트에서 Google Drive API도 활성화하세요.

### 5. 환경변수

필수/선택 구분은 Worker 코드(`src/server/db/client.ts`, `src/features/sokcho/server/api.ts`) 기준입니다. `.dev.vars.example`이 전체 목록의 예시입니다.

| 변수 | 필수 여부 | 설명 |
| --- | --- | --- |
| `GOOGLE_CLIENT_ID` | Google 로그인 시 필수 | OAuth 클라이언트 ID |
| `GOOGLE_CLIENT_SECRET` | Google 로그인 시 필수 | OAuth 클라이언트 시크릿 |
| `SESSION_SECRET` | (현재 코드에서 읽지 않음) | 세션은 DB에 저장된 무작위 ID로 관리합니다. 앞으로 쓸 때를 위한 예약 값이라 등록하지 않아도 동작합니다 |
| `TOKEN_ENCRYPTION_KEY` | Drive 사용 시 필수 | 32바이트를 base64 인코딩(`openssl rand -base64 32`) |
| `AUTH_MODE` | 선택 | `mock`(개발용) 또는 그 외 값이면 Google 모드. 기본값으로 두지 마세요 |
| `DRIVE_MODE` | 선택 | `mock`이면 가짜 드라이브, 그 외면 Google Drive |
| `SESSION_COOKIE_NAME` | 선택 | 기본값 `session` |
| `APP_BASE_URL` | 선택 | 공개 URL 기준값(피드 링크 등). 없으면 요청 origin 사용 |
| `PLACE_SEARCH_MODE`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 선택 | `mock`이 아니면 Naver 장소 검색 |
| `PUSH_MODE`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | 선택 | `mock`이 아니면 웹 푸시 |
| `PARSE_MODE`, `PARSE_CHAIN`, `PARSE_IMAGE_CHAIN`, `PARSE_WORKERS_AI_MODEL`, `PARSE_TIMEOUT_MS`, `PARSE_DAILY_LIMIT`, `PARSE_ALLOW_EXTERNAL`, `OPENROUTER_API_KEY`, `PARSE_OPENROUTER_MODEL`, `PARSE_OPENROUTER_VISION_MODEL`, `PARSE_OPENROUTER_ZDR` | 선택 | AI 파싱. `mock`이면 가짜 파서, 아니면 체인 순서대로 실제 제공자 사용. Workers AI는 `AI` 바인딩 필요 |
| `TRANSCRIBE_MODE`, `TRANSCRIBE_WORKERS_AI_MODEL`, `TRANSCRIBE_TIMEOUT_MS` | 선택 | 음성 전사. 비어 있으면 `PARSE_MODE`를 따릅니다 |
| `TEAM_DOMAIN`, `ACCESS_AUD` | 레거시 API 사용 시 필수 | Cloudflare Access 팀 도메인과 애플리케이션 AUD (`wrangler.jsonc`의 `vars`) |
| `DEV_AUTH_EMAIL` | 선택 | 레거시 API의 로컬 전용 인증 이메일(localhost에서만 적용) |
| `DISPLAY_NAMES` | 선택 | 레거시 API 표시 이름 JSON 객체(예: `{"alice@example.com":"Alice"}`). 없거나 잘못되면 이메일 앞부분, 없으면 `익명` |
| `GOOGLE_REDIRECT_URI` | (현재 코드에서 읽지 않음) | 로그인/Drive 콜백은 요청 URL 기준으로 동적 생성됩니다 |
| `VITE_AUTH_MODE`, `VITE_KAKAO_JS_KEY` | 빌드 시 선택 | Worker가 아닌 Vite 빌드 변수(`.env.local` 등에 설정). `VITE_AUTH_MODE=mock`이면 화면에 개발용 로그인이 표시됩니다 |

### 6. 시크릿 등록

```bash
npx wrangler secret put GOOGLE_CLIENT_ID --config wrangler.prd.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET --config wrangler.prd.jsonc
npx wrangler secret put TOKEN_ENCRYPTION_KEY --config wrangler.prd.jsonc  # Drive 기능을 쓸 때 필수
```

필요에 따라 `VAPID_*`, `NAVER_*`, `OPENROUTER_API_KEY`도 같은 방식으로 등록합니다.

### 7. 빌드·배포

```bash
npm run build:prd
npm run deploy:prd
curl https://<본인 도메인>/api/v1/health
```

자세한 배포 체크리스트는 [docs/deploy-prd.md](docs/deploy-prd.md)를 참고하세요.

## 첫 사용자 가입

가입은 초대제입니다. 코드 기준으로 동작은 이렇습니다.

- Google 로그인(`AUTH_MODE=google`)에서, 이미 등록된 사용자(`google_sub` 또는 이메일 일치)는 바로 로그인됩니다.
- 신규 Google 계정은 유효한 초대 토큰이 없으면 가입되지 않습니다(403 `INVITE_REQUIRED`). 초대 토큰은 로그인 시작 시 `?invite=<token>`으로 전달돼 쿠키에 보존되고, 콜백에서 사용자 생성과 가족/여행 멤버십 부여가 함께 일어납니다.
- 초대 발급(화면 또는 `POST /families/:id/invites`)은 로그인한 가족 OWNER만 할 수 있고, API로 발급하는 가족 초대의 역할은 `MEMBER`/`VIEWER`로 제한됩니다.

즉, 첫 사용자가 들어갈 통로가 없습니다. 배포 직후 관리자는 아래처럼 첫 가족과 OWNER 초대 레코드를 원격 D1에 직접 넣은 뒤 그 초대 링크로 로그인하세요. 이 시드는 1회용(`max_uses=1`)으로 두는 것을 권장합니다.

```bash
TOKEN=$(openssl rand -hex 32)
npx wrangler d1 execute home-lab-prd --remote --config wrangler.prd.jsonc --command "
INSERT INTO users (id, google_sub, email, name, created_at)
  VALUES ('bootstrap-creator', 'bootstrap-creator', 'bootstrap-creator@example.com', 'bootstrap', datetime('now'));
INSERT INTO families (id, name, type, enabled_features, created_at, version)
  VALUES ('first-family', '우리 가족', 'HOUSEHOLD', '[\"tasks\",\"calendar\",\"trips\"]', datetime('now'), 1);
INSERT INTO invites (id, token, target_type, target_id, assigned_role, created_by, expires_at, max_uses, used_count, revoked_at)
  VALUES ('first-invite', '$TOKEN', 'FAMILY', 'first-family', 'OWNER', 'bootstrap-creator', NULL, 1, 0, NULL);
"
echo "https://<본인 도메인>/invite/family/$TOKEN"
```

링크를 열어 Google로 로그인하면 본인 계정이 생성되고 OWNER 멤버십이 부여됩니다(`assigned_role`이 `OWNER`이므로). 이후부터는 가족 상세 화면에서 초대 링크를 발급해 다른 사람을 초대할 수 있습니다.

로컬 mock으로 만든 계정은 `google_sub`가 `mock:<이메일>` 형태라, 같은 이메일의 실제 Google 로그인 시 이메일 충돌(`EMAIL_CONFLICT`)이 발생합니다. mock 계정을 운영 Google 계정으로 쓰지 마세요.

## 위젯 토큰 설정

로그인 후 설정(`/settings`)의 **홈 화면 위젯** 섹션에서 토큰을 발급합니다. 원문은 발급 직후 한 번만 표시됩니다.

- **읽기(READ) 토큰**: 폰 위젯이 `GET /api/v1/widget/dashboard`를 조회할 때 `Authorization: Bearer <token>`으로 사용합니다.
- **쓰기(PUSH) 토큰**: VM 에이전트가 `PUT /api/v1/widget/agent-status`로 상태를 전송할 때 사용합니다.

VM 에이전트는 `scripts/push-agent-status.mjs`이며, `scripts/systemd/`에 예시 유닛이 있습니다. `~/.config/home-lab/widget-agent.env`(권한 600)에 `WIDGET_API_BASE`와 `WIDGET_PUSH_TOKEN`을 넣고 유닛의 체크아웃 경로를 본인 환경에 맞게 바꾼 뒤 타이머를 활성화합니다. 토큰을 URL에 넣지 말고, 로그나 문서에 남기지 마세요. 재생성하면 기존 토큰은 즉시 끊깁니다.

## 검증 명령

```bash
npm run typecheck
npm run build
npm run build:prd
node --test tests/*.test.mjs
npx vitest run --pool=forks --poolOptions.forks.maxForks=1 --poolOptions.forks.minForks=1
npx wrangler deploy --dry-run --config wrangler.prd.jsonc
npx wrangler d1 migrations apply home-lab-shared-docs --local
```

## 배포 시 직접 바꿔야 하는 파일

- `public/about.html`, `public/privacy.html`, `public/terms.html`에는 예시 도메인(`home-lab.example.com`), 예시 문의 메일(`hello@example.com`), 예시 시행일이 들어 있습니다. 셀프호스팅할 사람은 서비스 URL, 문의처, 시행일 등 본인 정보로 바꾼 뒤 배포하세요.
- `wrangler*.jsonc`의 도메인, `database_id`, Access 값은 본인 리소스로 교체하세요(파일 안 TODO 주석 참고).

## 라이선스

MIT — `LICENSE` 파일을 참고하세요(`Copyright (c) 2026 GrangbelrLurain`).

단, `public/brand/` 아래 제3자 로고(지도 서비스 등의 상표)는 각 소유자의 상표이며 MIT 라이선스 대상이 아닙니다.
