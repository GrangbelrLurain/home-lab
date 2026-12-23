# 운영 배포 안내

`wrangler.prd.jsonc`를 이용한 일반 배포 절차입니다. 도메인, 데이터베이스 ID, 시크릿은 배포자 본인의 값으로 교체해야 합니다. 실제 운영 기록이나 계정 정보는 이 문서에 두지 않습니다.

## 사전 준비

- Cloudflare 계정과 `wrangler` 로그인(`npx wrangler login`)
- 사용할 커스텀 도메인(선택) — DNS를 Cloudflare에서 관리하면 Worker custom domain으로 연결할 수 있습니다.
- Google Cloud Console의 OAuth 2.0 클라이언트(웹 애플리케이션)
- (선택) Workers AI를 쓰려면 Cloudflare AI 바인딩 — `wrangler.prd.jsonc`에 이미 `AI` 바인딩이 선언돼 있습니다.

## 1. D1 데이터베이스 생성

```bash
npx wrangler d1 create home-lab-prd
```

출력된 `database_id`를 `wrangler.prd.jsonc`의 `d1_databases[0].database_id`에 넣습니다. 템플릿 값 `00000000-0000-0000-0000-000000000000`은 예시이므로 그대로 배포하면 동작하지 않습니다.

## 2. 마이그레이션 적용

Worker를 배포하기 **전에** 원격 D1에 마이그레이션을 적용합니다. `migrations/`의 파일 전체가 순서대로 적용됩니다(설정 파일의 `migrations_dir`만으로는 원격 적용이 되지 않습니다).

```bash
npx wrangler d1 migrations apply home-lab-prd --remote --config wrangler.prd.jsonc
```

마이그레이션 이름 목록은 `npx wrangler d1 migrations list home-lab-prd --remote --config wrangler.prd.jsonc`로 확인할 수 있습니다. 특히 `0013_calendar_feed.sql`과 `0014_widget.sql`을 적용하지 않고 배포하면 해당 API가 500 오류를 냅니다.

## 3. 도메인 설정

`wrangler.prd.jsonc`의 `routes[0].pattern`과 `vars.APP_BASE_URL`을 본인 도메인으로 바꿉니다(예: `https://home-lab.example.com`). `APP_BASE_URL`은 캘린더 피드 URL 같은 공개 링크의 기준으로 사용됩니다. `home-lab.example.com` 같은 예시 도메인을 그대로 배포하지 마세요.

## 4. Google OAuth 클라이언트 설정

Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → OAuth 2.0 클라이언트 ID(웹 애플리케이션)에서 **승인된 리디렉션 URI**에 아래 두 주소를 등록합니다. 로그인 콜백은 요청 URL 기준으로 동적 생성되므로 도메인만 바꿔 등록하면 됩니다.

- 로그인: `https://<본인 도메인>/api/v1/auth/google/callback`
- Google Drive 연결(기능을 쓸 때만): `https://<본인 도메인>/api/v1/storage/google/callback`

Drive API 사용 설정도 같은 프로젝트에서 활성화합니다.

## 5. 시크릿 등록

민감한 값은 설정 파일 `vars`가 아니라 Worker 시크릿으로 등록합니다.

```bash
npx wrangler secret put GOOGLE_CLIENT_ID --config wrangler.prd.jsonc
npx wrangler secret put GOOGLE_CLIENT_SECRET --config wrangler.prd.jsonc
npx wrangler secret put TOKEN_ENCRYPTION_KEY --config wrangler.prd.jsonc  # Drive 기능을 쓸 때 필수
```

`TOKEN_ENCRYPTION_KEY`는 32바이트를 base64로 인코딩한 값입니다.

```bash
openssl rand -base64 32
```

Doppler 같은 비밀 관리 도구를 쓴다면 `scripts/prd-secrets.mjs`를 참고할 수 있습니다. 기본값은 dry-run(키 이름만 조회)이며, 실제 전달은 `--apply`일 때만 이뤄집니다. 사용 전 스크립트 상단의 Doppler 프로젝트/구성 이름을 본인 환경에 맞게 바꾸고, `wrangler.prd.jsonc`의 `vars`에 이미 있는 키는 자동으로 제외됩니다.

## 6. 빌드 및 배포

```bash
npm run build:prd
npm run deploy:prd
```

`build:prd`는 `.env.prd`(`VITE_AUTH_MODE=google`)로 빌드합니다. 배포 전 검증만 하려면 `npx wrangler deploy --dry-run --config wrangler.prd.jsonc`를 사용하세요.

## 7. 첫 사용자 가입

Google 로그인은 초대제입니다. 신규 Google 계정은 유효한 초대 없이는 가입되지 않으며 (`INVITE_REQUIRED`, 403), 초대 발급은 이미 로그인한 가족 OWNER만 할 수 있습니다. 따라서 첫 사용자는 배포 직후 관리자가 직접 초대 레코드를 만들어야 합니다. 자세한 절차는 README의 **첫 사용자 가입** 절을 참고하세요.

## 8. 스모크 테스트

```bash
curl https://<본인 도메인>/api/v1/health          # 200 {"status":"ok"}
curl -i https://<본인 도메인>/api/v1/auth/mock    # google 모드면 404
curl -i https://<본인 도메인>/api/v1/auth/google  # Google 로그인으로 302 리디렉션
```

브라우저에서 도메인을 열고 Google 로그인 후 가족 생성/조회와 여행 생성/조회가 되는지 확인합니다.

## 9. 롤백

문제가 있으면 이전 Worker 버전으로 롤백합니다.

```bash
npx wrangler rollback --config wrangler.prd.jsonc
```

D1 마이그레이션은 자동으로 되돌려지지 않으므로, 스키마 변경이 포함된 배포는 별도 복구 SQL이 필요할 수 있습니다.

## 기능 플래그 전환

`wrangler.prd.jsonc`의 `vars`를 바꿔 기능을 켤 수 있습니다. 전환 전 해당 마이그레이션이 원격 D1에 적용됐는지 먼저 확인하세요.

| 변수 | 템플릿 기본값 | 실제 전환 값 | 함께 필요한 것 |
| --- | --- | --- | --- |
| `DRIVE_MODE` | `mock` | `google` | `TOKEN_ENCRYPTION_KEY`, Drive API 활성화, Drive 콜백 URI 등록 |
| `PUSH_MODE` | `mock` | `web-push` 등 mock이 아닌 값 | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` 시크릿 |
| `PLACE_SEARCH_MODE` | `mock` | `naver` 등 mock이 아닌 값 | `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` 시크릿 |
| `PARSE_MODE` | `live` | `mock`으로 끄거나 값을 유지 | `PARSE_CHAIN=workers-ai`, `PARSE_WORKERS_AI_MODEL`, `AI` 바인딩. OpenRouter 폴백은 `OPENROUTER_API_KEY`를 등록할 때만 동작 |

## 캘린더 구독 피드

Google Calendar 구독용 iCal 피드(`/api/v1/calendar-feed/<token>.ics`)는 사용자별 비밀 토큰으로 동작합니다. 배포 전에 `0013_calendar_feed.sql`을 적용하고, `APP_BASE_URL`이 공개 도메인으로 설정됐는지 확인하세요. Cloudflare Access를 쓰는 경우 이 경로에 로그인 없는 예외(Bypass)가 필요합니다. 피드 URL이 유출되면 설정 화면에서 구독 주소를 재생성하세요.

## 홈 화면 위젯

위젯 대시보드 API는 `0014_widget.sql` 적용 후 배포합니다. 토큰 발급은 배포 후 로그인한 사용자가 설정 화면의 위젯 섹션에서 READ/PUSH 토큰을 각각 발급합니다(원문은 발급 직후 한 번만 표시). VM 에이전트 설치는 `scripts/systemd/`의 예시 유닛을 `~/.config/systemd/user/`에 복사하고, 체크아웃 경로와 `~/.config/home-lab/widget-agent.env`의 `WIDGET_API_BASE`, `WIDGET_PUSH_TOKEN`을 본인 값으로 바꾸는 방식으로 합니다. 날씨 데이터 표기(Open-Meteo 등)는 위젯/문서에 포함하세요.
