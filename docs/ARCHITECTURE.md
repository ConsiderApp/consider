# Consider — 오픈소스 셀프 호스팅 Notion + Linear 통합 플랫폼 아키텍처 및 구현 계획서

## Goal Description

문서 작성(Notion)과 이슈·스프린트 관리(Linear)가 분리되어 발생하는 **기획서-이슈 간 맥락 단절** 문제를 해결하는 오픈소스 셀프 호스팅 통합 워크스페이스 플랫폼 **`Consider`**를 설계한다.

### 프로젝트 메타데이터 & 확정된 핵심 의사결정
- **프로젝트명 / GitHub**: `Consider` / `https://github.com/ConsiderApp/consider` (패키지 스코프 `@consider/*`, GHCR 이미지 `ghcr.io/considerapp/consider:latest`)
- **개발 및 런타임 환경**: `Node.js 26` (로컬 `26.13.1`, Docker `node:26-alpine`, `engines.node >= 26.0.0`), Windows Docker Desktop 검증 완료
- **아키텍처**: `React 19 (Vite SPA)` + `Hono (Node.js 26)` 단일 앱 서버 + `Drizzle ORM` + `PostgreSQL 16 Alpine` (총 2개 컨테이너, SSR/Redis/Elasticsearch 미사용).
- **블록 에디터**: `Tiptap` (ProseMirror 기반) 커스텀 블록 에디터 + ProseMirror JSONB 저장 (v2 Yjs 확장 대비).
- **협업 범위 (MVP)**: 개인 및 소규모 팀 멀티유저 인증 + 디바운스 자동 저장 + `version` 낙관적 충돌 감지 (실시간 동시 편집은 v2).
- **오픈소스 라이선스**: **Apache-2.0** (`LICENSE`, `NOTICE` 포함 — 특허 보호 조항 및 기업·개인 기여 친화).
- **다국어(i18n)**: MVP 초기부터 경량 JSON 기반 `en` / `ko` i18n 구조 탑재 (외부 기여자가 언어팩 PR을 쉽게 추가할 수 있는 구조).

### 핵심 설계 목표
1. **문서와 이슈의 네이티브 통합**: 문서와 이슈 상세가 동일한 **Tiptap 블록 에디터**를 공유하며, 문서 내에서 `/issue`로 이슈를 즉시 생성·임베드하고 `#KEY-12` / `@문서` 양방향 백링크를 자동 유지한다.
2. **저사양 서버 최적화**: TypeScript 풀스택 + PostgreSQL 구성을 유지하면서도 **SSR/Redis/Elasticsearch를 제거**해 총 2개 컨테이너(`app` + `postgres`), 상시 메모리 **~180~280MB** 수준으로 1 vCPU / 1GB RAM VPS 및 Raspberry Pi(ARM64)에서도 안정적으로 구동한다.
3. **1분 셀프 호스팅 & 멀티 플랫폼 Docker**: `linux/amd64`, `linux/arm64`, Windows Docker Desktop 환경을 공식 지원하며 `docker compose up -d` 한 번으로 자동 마이그레이션과 초기 웹 설정 위저드를 제공한다.
4. **기여하기 쉬운 오픈소스 구조**: 단일 언어(TypeScript) 모노레포, 엄격한 공유 타입(Zod), 깔끔한 모듈 경계, 멀티아키텍처 CI/CD 및 기여 가이드를 갖춘다.

---

## System Architecture

### 전체 아키텍처 (2-Container Minimal Footprint)

```mermaid
flowchart LR
    User["Browser (Desktop / Mobile)"] -->|"HTTP / HTTPS"| Proxy["Optional Reverse Proxy (Caddy / Nginx / CF Tunnel)"]
    Proxy --> App

    subgraph Docker["Docker Compose Stack (amd64 / arm64)"]
        subgraph App["app Container (Node 26 Alpine, <= 300MB RAM)"]
            Static["Static Assets (React + Vite SPA)"]
            API["Hono REST API + Auth + Upload"]
            Migrator["Startup DB Migrator"]
        end

        subgraph DB["postgres Container (Postgres 16 Alpine, <= 300MB RAM)"]
            PG["Relational Tables + JSONB Docs"]
            FTS["pg_trgm + tsvector Search"]
            Sess["Sessions Table (No Redis)"]
        end

        VolDB[("pg_data Volume")]
        VolUp[("uploads Volume")]
    end

    API -->|"Drizzle ORM (Pool <= 10)"| PG
    API -->|"Local File Storage"| VolUp
    PG --- VolDB
```

### 저사양 서버 메모리 예산 (Target: 1 vCPU / 1GB RAM)

| 구성 요소 | 기본 상시 메모리 | 상한(Limit) | 최적화 기법 |
|---|---|---|---|
| `app` (Node 26 + Hono + SPA) | ~80–130 MB | 300 MB | `NODE_OPTIONS="--max-old-space-size=256"`, 정적 파일 gzip/brotli 사전 압축, SSR 미사용 |
| `postgres` (PostgreSQL 16 Alpine) | ~60–140 MB | 300 MB | `shared_buffers=128MB`, `work_mem=4MB`, `max_connections=30`, `effective_cache_size=256MB` |
| **합계** | **~140–270 MB** | **600 MB** | **Redis, Elasticsearch, 별도 프론트 Nginx 컨테이너 제거** |

### 의도적으로 제외한 항목 (MVP 범위 통제)
- **Redis / BullMQ**: 소규모 팀 셀프 호스팅에서 세션과 알림은 PostgreSQL로 충분함.
- **Elasticsearch / Meilisearch**: PostgreSQL `pg_trgm`(한글 부분 일치) + `tsvector`(영문 어간 검색)로 10만 건 미만 데이터는 50ms 이내 검색 가능.
- **실시간 CRDT(Yjs)**: v2 로드맵으로 분리. 단, MVP에서 `content_json (ProseMirror JSONB)` + `version` 낙관적 락으로 저장하여 v2 확장 시 스키마 파괴 없이 전환 가능하게 설계.
- **복잡한 RBAC / SSO(SAML)**: MVP는 `Owner / Admin / Member` 3단계 역할과 이메일+비밀번호 세션 인증만 구현 (OAuth/OIDC는 v1.1).

---

## Proposed Project Structure (Monorepo)

```text
consider/
├── apps/
│   ├── web/                      # React 19 + Vite + Tailwind v4 + Tiptap SPA
│   │   ├── src/
│   │   │   ├── app/              # Router, Providers (QueryClient, Theme, I18nProvider)
│   │   │   ├── i18n/             # 경량 i18n 로더 + locales/en.json, locales/ko.json
│   │   │   ├── components/
│   │   │   │   ├── ui/           # Radix 기반 접근성 공용 컴포넌트 (Dialog, Popover, Command)
│   │   │   │   ├── layout/       # AppShell, ResizableSidebar, TopBar, CommandPalette
│   │   │   │   ├── editor/       # Tiptap 블록 에디터, SlashMenu, DragHandle, IssueEmbedNode
│   │   │   │   └── issues/       # IssueList, KanbanBoard, IssueDetailDrawer, FilterBar
│   │   │   ├── features/         # auth, workspaces, docs, issues, cycles, search
│   │   │   ├── lib/              # api-client, keyboard-shortcuts, optimistic-helpers
│   │   │   └── styles/           # design tokens (graphite dark/light CSS variables)
│   │   └── vite.config.ts
│   └── server/                   # Node 26 + Hono + Drizzle ORM + Static File Server
│       ├── src/
│       │   ├── db/               # schema.ts, migrate.ts, seed.ts, client.ts
│       │   ├── middleware/       # session-auth, workspace-guard, rate-limit, error-handler
│       │   ├── routes/           # setup, auth, workspaces, docs, issues, cycles, labels, search, uploads
│       │   ├── services/         # doc-links (역링크 추출기), issue-key-seq, storage
│       │   └── index.ts          # API + apps/web/dist 정적 서빙 + SPA fallback
│       └── drizzle/              # SQL 마이그레이션 파일
├── packages/
│   └── shared/                   # 프론트/백 공유 Zod 스키마, 상수, DTO 타입, 에러 코드
├── docker/
│   ├── Dockerfile                # Multi-stage (builder -> alpine runtime, non-root)
│   ├── docker-compose.yml        # 프로덕션 원클릭 배포용
│   ├── docker-compose.dev.yml    # 로컬 개발용 (PostgreSQL만 기동)
│   └── postgres.lowmem.conf      # 저사양 서버용 PG 튜닝 설정
├── docs/
│   └── ARCHITECTURE.md
├── .github/
│   ├── workflows/
│   │   ├── ci.yml                # Lint, Typecheck, Unit/Integration Test, Build, i18n 키 누락 검사
│   │   └── docker-publish.yml    # Release 태그 시 amd64 + arm64 GHCR 자동 배포
│   ├── ISSUE_TEMPLATE/
│   └── PULL_REQUEST_TEMPLATE.md
├── .env.example
├── .gitattributes                # *.sh text eol=lf (Windows 호환성 필수)
├── CONTRIBUTING.md
├── LICENSE                       # Apache License 2.0
├── NOTICE                        # Apache-2.0 저작권/고지 파일
└── README.md
```

---

## Core Feature Design & Integration Model

### 1. 문서 ↔ 이슈 양방향 통합 (핵심 차별화)

| 통합 시나리오 | 사용자 동작 | 시스템 동작 |
|---|---|---|
| **문서 내 즉시 이슈 생성** | 블록 에디터에서 `/issue` 입력 후 제목 작성 | 현재 워크스페이스에 이슈 생성(`ENG-14`) + 문서에 실시간 상태가 반영되는 `IssueEmbed` 블록 삽입 + `entity_links` 기록 |
| **텍스트 → 이슈 전환** | 문서 문장 드래그 선택 → 버블 메뉴 `Create Issue` 클릭 | 선택한 텍스트를 제목으로 이슈 생성, 원본 텍스트를 인라인 `IssueMention` 링크로 치환 |
| **문서/이슈 상호 멘션** | 에디터에서 `#`(이슈) 또는 `@`(문서) 입력 | 통합 자동완성 팝오버 표시, 저장 시 JSONB 트리를 파싱해 `entity_links` 테이블 자동 동기화 |
| **역링크(Backlinks) 패널** | 이슈 상세 또는 문서 우측/하단 패널 열기 | 해당 이슈를 언급/임베드한 모든 기획서와 관련 이슈 목록을 한눈에 표시 |
| **단일 에디터 경험** | 문서 작성 ↔ 이슈 설명 작성 | 둘 다 동일한 Tiptap 블록 에디터(슬래시 커맨드, 체크리스트, 코드블록, 이미지 붙여넣기) 사용 |

### 2. Tiptap 커스텀 블록 에디터 설계

- **기반 엔진**: `@tiptap/react`, `@tiptap/starter-kit` (ProseMirror 기반 — 브라우저 네이티브 `contenteditable` 대비 한글 IME 조합 안정성 검증됨).
- **MVP 지원 블록 (12종)**:
  1. 본문 (`Paragraph`), 제목 (`H1`–`H3`)
  2. 글머리/번호/체크리스트 (`BulletList`, `OrderedList`, `TaskList`)
  3. 인용 (`Blockquote`), 콜아웃 (`Callout` — info/warn/danger 커스텀 노드)
  4. 코드 블록 (`CodeBlockLowlight` — 주요 언어만 지연 로딩해 번들 절감)
  5. 구분선 (`HorizontalRule`), 표 (`Table` 기본 행/열 추가·삭제)
  6. 토글 접기 (`Details/Toggle` 커스텀 노드)
  7. 이미지 (`Image` — 클립보드 붙여넣기/드래그 업로드 → `/api/v1/w/:ws/uploads`)
  8. **이슈 임베드 카드 (`IssueEmbedNode`)** — `issueId`만 저장하고 표시 데이터는 TanStack Query 캐시에서 실시간 렌더링 (문서 JSON과 이슈 상태 불일치 원천 차단)
  9. **인라인 멘션 (`EntityMentionNode`)** — `#ENG-12` / `@PRD 문서`
- **사용성 디테일**:
  - `/` 슬래시 커맨드 팝오버 (한글 초성/키워드 필터링, `compositionstart` ~ `compositionend` 구간에는 트리거 차단).
  - 블록 좌측 `+` 추가 버튼 및 드래그 핸들(블록 순서 변경 + 키보드 `Alt+↑/↓` 블록 이동으로 WCAG 2.5.7 비드래그 대안 제공).
  - 마크다운 단축키(`# `, `- `, `[] `, ` ``` `) 즉시 변환.
  - **저장 메커니즘**: 입력 후 600ms 디바운스 자동 저장 + `If-Match` / `version` 숫자 비교로 다중 탭·타 사용자 동시 수정 충돌 감지 시 "최신 버전 불러오기 / 내 내용 복사" 배너 노출.

### 3. Linear 스타일 이슈 트래커 설계

- **기본 상태(Status) 5단계**: `Backlog`, `Todo`, `In Progress`, `In Review`, `Done` (+ `Canceled`).
- **우선순위(Priority) 5단계**: `No Priority`, `Low`, `Medium`, `High`, `Urgent`.
- **핵심 뷰 2종**:
  - **List View**: 상태별 그룹핑, 가상 스크롤(`@tanstack/react-virtual`), 인라인 상태/우선순위/담당자 1클릭 변경, 키보드 `J`/`K` 탐색 + `S`/`P`/`A`/`L` 단축키.
  - **Board View (Kanban)**: 상태 컬럼 드래그 앤 드롭(`@dnd-kit` — 키보드 `Space`+방향키 이동 지원), 낙관적 업데이트 + 서버 실패 시 롤백.
- **서브이슈 (`parent_issue_id`)**: 1단계 부모-자식 구조 지원. 순환 참조 방지를 위해 자식을 가진 이슈는 다른 이슈의 자식이 될 수 없도록 서버에서 검증한다. 이슈 상세 상단에 진행률(`2/5`)과 인라인 서브이슈 추가를 제공한다.
- **활동 로그 (`issue_activities`)**: 상태·우선순위·담당자·사이클·제목 변경 시 경량 diff JSON을 기록하고 이슈 상세 하단 댓글 타임라인에 시간순으로 통합 표시한다.
- **Inbox (앱 내 알림)**: 담당자 배정, `@사용자` 멘션, 참여 이슈의 새 댓글 발생 시 `notifications` 테이블에 기록. 저사양 유지를 위해 WebSocket 대신 **탭 포커스 시 갱신 + 30초 경량 폴링**으로 배지 카운트를 표시하고 읽음/모두 읽음/아카이브를 지원한다.
- **경량 Cycle(스프린트) & Label**: 기간(시작/종료일)과 진행률 바(완료/전체 이슈 수)만 제공하는 단순 구조.
- **통합 커맨드 팔레트 (`Cmd/Ctrl + K`)**: 문서 이동, 이슈 이동, 새 문서 생성, 새 이슈 생성, 테마/언어 전환을 마우스 없이 실행.

### 4. 문서 휴지통(Trash) & 고아 첨부파일 정리(GC) 정책

- **휴지통 (Soft Delete)**:
  - 문서 삭제 시 `deleted_at`, `deleted_by`를 기록하며 **하위 문서 트리 전체를 동일 트랜잭션에서 Soft Delete**한다.
  - **복원 규칙**: 복원 대상 문서의 `parent_id`가 휴지통에 있거나 이미 영구 삭제된 상태라면 자동으로 워크스페이스 루트(`parent_id = null`)로 승격해 복원한다.
  - **영구 삭제**: 휴지통에서 수동 영구 삭제하거나, 기본 30일(`TRASH_RETENTION_DAYS=30`) 경과 시 자동 정리한다.
- **고아(Orphan) 첨부파일 GC**:
  - 별도 cron 컨테이너 없이 `app` 서버 내부의 경량 일일 스케줄러(24시간 주기)가 실행한다.
  - 업로드 후 24시간 이상 지났는데 어떤 문서·이슈·댓글 JSON에도 참조되지 않은 파일(`attachments`)과 영구 삭제된 문서의 첨부파일을 찾아 DB 행과 `/data/uploads/<uuid>` 물리 파일을 함께 삭제한다.

### 5. 다국어(i18n) 초기 아키텍처 설계

- **전략**: 무거운 런타임 대신 타입 안전한 경량 i18n 구조(`i18next` + `react-i18next` 또는 자체 경량 로더 + 타입 추론)를 MVP부터 적용하고, **하드코딩된 UI 문자열을 금지**한다.
- **언어 파일 구조**: `apps/web/src/i18n/locales/{en,ko}.json` — 네임스페이스 기반 키(`common.*`, `editor.*`, `issues.*`, `settings.*`, `errors.*`)로 정리해 외부 오픈소스 기여자가 `ja.json`, `zh.json` 등 언어팩 PR을 쉽게 제출할 수 있게 한다.
- **서버 에러 응답 국제화**: 백엔드는 번역된 문장 대신 `packages/shared`의 **표준 에러 코드(`ERR_DOC_VERSION_CONFLICT`, `ERR_UNAUTHORIZED` 등)**를 반환하고, 프론트엔드가 현재 로케일에 맞게 렌더링한다.
- **로케일 결정 우선순위**: 사용자 프로필 설정(`users.locale`) → `localStorage` → 브라우저 `navigator.language` → 기본값 `en` (누락 키는 `en`으로 자동 폴백).
- **날짜/숫자 포맷 및 CI 검증**: `Intl.DateTimeFormat` / `Intl.RelativeTimeFormat` 브라우저 표준 API 사용(moment/dayjs 번들 절감), CI에서 `en.json`과 `ko.json` 간 키 누락을 자동 검증한다.

---

## Security, Auth & RBAC Specification

### 1. 배포 모델 및 최초 설치 마법사 (No SaaS · Pure Self-Hosted)
- **순수 오픈소스 셀프 호스팅**: 별도 중앙 SaaS를 운영하지 않고, 사용자가 각자의 서버에 Docker로 설치해 사용하는 단일 인스턴스 구조다. 퍼블릭 회원가입(`/register`), 결제/플랜, 이메일 인증 강제 등 SaaS 전용 복잡도는 배제한다.
- **최초 설치 마법사 (`/setup`)**:
  - 서버 최초 기동 시 `instance_settings.setup_completed = false` 상태이며, 모든 경로 접속을 자동으로 `/setup`으로 리다이렉트한다.
  - **1단계 (기본 설정)**: 인스턴스 이름, 기본 언어(`en`/`ko`), 첫 워크스페이스 이름 및 이슈 프리픽스(예: `CON`).
  - **2단계 (최초 관리자 생성)**: `Owner` 계정의 이름, 이메일(로그인 식별자), 비밀번호 입력.
  - 완료 시 단일 트랜잭션으로 인스턴스 설정·워크스페이스·Owner 계정을 생성하고 `setup_completed = true`로 영구 잠금(`/setup` 재접근 시 `404` 또는 `/` 리다이렉트)한 뒤 자동 로그인한다.

### 2. 계정 생성·로그인·비밀번호 정책
- **로그인 방식**: **이메일 + 비밀번호 로그인**을 기본 제공한다. **이메일 인증은 필수가 아니며**, SMTP 설정 없이도 즉시 계정을 생성하고 로그인할 수 있다. (OAuth/OIDC는 추후 v1.1+에서 선택적 플러그인/설정으로 추가)
- **사용자 추가 2가지 경로 동시 지원**:
  1. **관리자 직접 계정 생성**: `Settings > Members > Create User`에서 `Owner`/`Admin`이 이름·이메일·초기 비밀번호·역할을 입력해 계정을 즉시 생성한다. (`must_change_password = true` 기본 옵션으로 최초 로그인 시 본인 비밀번호로 변경 유도)
  2. **초대 링크 발급**: `Owner`/`Admin`이 역할과 만료 기간(기본 7일)을 지정한 **1회용 초대 URL**을 생성해 전달하면, 사용자가 링크에서 이름·비밀번호만 입력해 바로 합류한다.
- **SMTP-less 비밀번호 재설정**: 메일 서버가 없는 개인 서버 환경을 기본 전제로 두 가지 경로를 제공한다.
  1. **관리자 UI 발급**: `Settings > Members > Reset Password` 클릭 시 24시간 만료 1회용 재설정 URL을 생성해 클립보드로 복사(메신저 등으로 직접 전달).
  2. **CLI 긴급 복구 (관리자 본인 비밀번호 분실 시)**:
     ```bash
     docker compose exec app node dist/cli/reset-password.js <user-email>
     ```
     실행 시 1회용 재설정 URL을 콘솔에 출력한다.

### 3. RBAC 권한 매트릭스

| 기능 | Owner | Admin | Member |
|---|:---:|:---:|:---:|
| 인스턴스 설정 / 워크스페이스 삭제 / Owner 이양 | O | X | X |
| 워크스페이스 설정 변경(이름·프리픽스·백업) | O | O | X |
| 계정 직접 생성 / 초대 링크 발급 / 멤버 제거 / 비밀번호 재설정 | O | O | X |
| 문서·이슈·사이클·라벨 생성/수정/이동 | O | O | O |
| 타인 문서 영구 삭제(휴지통 비우기) | O | O | X (본인 작성분만) |
| 이슈 삭제 | O | O | 본인 생성 이슈만 |

### 4. 세션·CSRF·Rate Limit·업로드 보안
- **세션 쿠키**: `HttpOnly`, `SameSite=Lax`, `Path=/`, `APP_URL`이 `https://`이면 `Secure=true` 자동 활성화. 세션 만료는 슬라이딩 14일, 비밀번호 변경 시 해당 사용자의 모든 세션 즉시 폐기.
- **비밀번호 해싱**: Node.js 내장 `crypto.scrypt` 사용(네이티브 C++ 애드온 빌드 실패 리스크 제거).
- **CSRF 방어**: 모든 상태 변경 요청(`POST`, `PATCH`, `PUT`, `DELETE`)에서 `Origin` 또는 `Referer` 헤더의 호스트가 `APP_URL`과 일치하는지 검증하는 Hono 미들웨어를 적용한다.
- **Rate Limit (Redis 없음)**: 로그인(`/auth/login`), 초대 수락, 비밀번호 재설정 엔드포인트에 IP+계정 키 기반 인메모리 슬라이딩 윈도우(분당 10회)를 적용한다.
- **파일 업로드 보안**:
  - 허용 MIME 화이트리스트: 이미지(`image/png`, `image/jpeg`, `image/webp`, `image/gif`), 일반 첨부(`application/pdf`, `text/plain`, `text/markdown`, `application/zip`). **SVG, HTML, JS 등 스크립트 실행 가능 파일은 차단**.
  - 파일 확장자 외에 파일 헤더 매직 바이트를 검사하고, 저장 파일명은 원본명 대신 UUID를 사용한다.
  - 다운로드 응답에 `X-Content-Type-Options: nosniff`를 강제하고, 비이미지 파일은 `Content-Disposition: attachment`로 내려준다.

---

## Database Schema (PostgreSQL 16 + Drizzle ORM)

```mermaid
erDiagram
    users ||--o{ sessions : has
    users ||--o{ auth_tokens : uses
    users ||--o{ workspace_members : joins
    users ||--o{ notifications : receives
    workspaces ||--o{ workspace_members : has
    workspaces ||--o{ auth_tokens : issues
    workspaces ||--o{ documents : contains
    workspaces ||--o{ issues : contains
    workspaces ||--o{ cycles : contains
    workspaces ||--o{ labels : contains
    documents ||--o{ documents : parent_child
    issues ||--o{ issues : parent_subissue
    cycles ||--o{ issues : groups
    issues ||--o{ issue_labels : tagged
    labels ||--o{ issue_labels : tags
    issues ||--o{ comments : has
    issues ||--o{ issue_activities : logs
    workspaces ||--o{ entity_links : tracks
    workspaces ||--o{ attachments : stores

    instance_settings {
        int id PK "singleton row = 1"
        text instance_name
        text default_locale "en|ko"
        boolean setup_completed "locks /setup"
        timestamp updated_at
    }
    users {
        uuid id PK
        text email UK
        text password_hash
        text name
        text avatar_url
        text locale "en|ko default en"
        boolean must_change_password "default false"
        timestamp created_at
    }
    auth_tokens {
        uuid id PK
        text token_hash UK
        text kind "invite|password_reset"
        uuid workspace_id FK "nullable"
        uuid target_user_id FK "nullable"
        text role "admin|member"
        timestamp expires_at
        timestamp used_at "nullable"
    }
    workspaces {
        uuid id PK
        text name
        text slug UK
        text issue_prefix "e.g. CON"
        int next_issue_number "atomic counter"
        timestamp created_at
    }
    documents {
        uuid id PK
        uuid workspace_id FK
        uuid parent_id FK "nullable tree"
        text title
        text icon "lucide icon name"
        jsonb content_json "ProseMirror JSON"
        text search_text "plain text for FTS"
        double position "fractional index"
        int version "optimistic lock"
        timestamp deleted_at "nullable soft delete"
        uuid deleted_by FK "nullable"
        uuid updated_by FK
        timestamp updated_at
    }
    issues {
        uuid id PK
        uuid workspace_id FK
        uuid parent_issue_id FK "nullable 1-level subissue"
        int number "unique with workspace_id"
        text title
        jsonb description_json "ProseMirror JSON"
        text search_text
        text status "backlog|todo|in_progress|in_review|done|canceled"
        smallint priority "0..4"
        uuid assignee_id FK
        uuid cycle_id FK
        double sort_order "fractional index"
        int version
        timestamp updated_at
    }
    issue_activities {
        uuid id PK
        uuid issue_id FK
        uuid actor_id FK
        text action "status|priority|assignee|cycle|title"
        jsonb payload "from/to values"
        timestamp created_at
    }
    notifications {
        uuid id PK
        uuid workspace_id FK
        uuid user_id FK
        uuid actor_id FK
        text kind "assigned|mentioned|commented"
        text entity_type "doc|issue"
        uuid entity_id
        timestamp read_at "nullable"
        timestamp created_at
    }
    entity_links {
        uuid id PK
        uuid workspace_id FK
        text source_type "doc|issue"
        uuid source_id
        text target_type "doc|issue"
        uuid target_id
        text link_kind "embed|mention|relation"
    }
    attachments {
        uuid id PK
        uuid workspace_id FK
        uuid uploaded_by FK
        text storage_key UK "uuid filename"
        text original_name
        text mime_type
        int size_bytes
        timestamp created_at
    }
```

### 주요 DB 설계 포인트
- **원자적 이슈 번호 채번**: `UPDATE workspaces SET next_issue_number = next_issue_number + 1 WHERE id = $1 RETURNING next_issue_number`로 동시 생성 시 중복 없는 `CON-1`, `CON-2` 보장.
- **Fractional Indexing (`position` / `sort_order`)**: 문서 트리 정렬 및 칸반 카드 이동 시 단 1개 행만 `UPDATE`하여 쓰기 부하 최소화 (간격이 좁아질 때만 해당 그룹 재정렬).
- **한글/영문 통합 검색 인덱스**:
  ```sql
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX idx_documents_search_trgm ON documents USING gin (title gin_trgm_ops, search_text gin_trgm_ops);
  CREATE INDEX idx_issues_search_trgm ON issues USING gin (title gin_trgm_ops, search_text gin_trgm_ops);
  ```
- **자동 역링크 동기화**: 문서/이슈 저장 트랜잭션 안에서 `content_json` 트리를 순회하여 `issueEmbed`, `entityMention` 노드를 추출하고 `entity_links`를 diff upsert한다.

---

## API Design & Technical Contracts

### 1. 공통 응답·에러·페이지네이션 규격
- **성공 응답**: `{ "data": T, "meta"?: { "nextCursor": string | null } }`
- **에러 응답**: `{ "error": { "code": ErrorCode, "details"?: Record<string, unknown> } }` (번역은 프론트엔드 i18n이 `code` 기준으로 처리)
- **페이지네이션**: 이슈 목록·알림·검색은 대량 데이터에서도 안정적인 **Cursor 기반(`?cursor=<id>&limit=50`, 최대 100)** 적용.
- **표준 에러 코드 예시**: `ERR_UNAUTHORIZED`, `ERR_FORBIDDEN`, `ERR_NOT_FOUND`, `ERR_VALIDATION`, `ERR_DOC_VERSION_CONFLICT`, `ERR_RATE_LIMITED`, `ERR_UPLOAD_INVALID_TYPE`, `ERR_TOKEN_EXPIRED`.

### 2. 주요 REST 엔드포인트 (`/api/v1`)

| 도메인 | 주요 엔드포인트 | 비고 |
|---|---|---|
| **Setup / Health** | `GET /api/health`, `GET /api/v1/setup/status`, `POST /api/v1/setup/init` | 최초 1회 관리자 + 기본 워크스페이스 생성 |
| **Auth** | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/change-password`, `POST /auth/tokens`, `POST /auth/accept-invite`, `POST /auth/reset-password` | 비밀번호 로그인, 초대/재설정 1회용 토큰 공용 (이메일 인증 미강제) |
| **Workspaces** | `GET/POST /workspaces`, `PATCH /workspaces/:id`, `POST /workspaces/:id/members/create-user`, `GET/DELETE /workspaces/:id/members/:userId` | 관리자 직접 계정 생성 + RBAC 역할 검증 미들웨어 |
| **Documents** | `GET /w/:ws/docs/tree`, `GET/POST/PATCH/DELETE /w/:ws/docs/:id`, `PATCH /w/:ws/docs/:id/move`, `POST /w/:ws/docs/:id/restore`, `GET /w/:ws/docs/:id/export.md` | `version` 충돌 시 `409 Conflict`, Soft Delete/복원/MD 내보내기 |
| **Issues** | `GET/POST /w/:ws/issues`, `GET/PATCH/DELETE /w/:ws/issues/:id`, `GET /w/:ws/issues/:id/activities`, `POST /w/:ws/issues/:id/comments` | 상태/담당자/사이클/라벨/서브이슈 필터 및 활동 로그 |
| **Inbox** | `GET /w/:ws/notifications`, `PATCH /w/:ws/notifications/:id/read`, `POST /w/:ws/notifications/read-all` | 30초 폴링 + 탭 포커스 갱신 |
| **Backlinks & Search** | `GET /w/:ws/links/:type/:id`, `GET /w/:ws/search?q=...` | 문서+이슈 통합 검색 (커맨드 팔레트용) |
| **Uploads** | `POST /w/:ws/uploads`, `GET /uploads/:fileId` | MIME·매직 바이트·크기(10MB) 검증 + 멤버 권한 검사 |

### 3. Tiptap 커스텀 노드 JSON 계약 (v2 Yjs 호환 기준)

`packages/shared`에 노드 스키마를 정의하고, 서버의 역링크 추출기(`extractEntityLinks(docJson)`)는 이 스키마에만 의존하는 순수 함수로 구현한다.

```json
// 1) 이슈 임베드 블록 (상태/담당자는 캐시에서 실시간 조회, 문서에는 ID만 보관)
{ "type": "issueEmbed", "attrs": { "issueId": "uuid" } }

// 2) 인라인 멘션 (#CON-12, @PRD, @홍길동)
{ "type": "entityMention", "attrs": { "entityType": "issue|doc|user", "entityId": "uuid", "label": "CON-12" } }

// 3) 콜아웃 블록
{ "type": "callout", "attrs": { "variant": "info|warn|danger" }, "content": [...] }

// 4) 토글(접기/펼치기) 블록
{ "type": "toggleBlock", "attrs": { "open": true }, "content": [{ "type": "toggleSummary" }, { "type": "toggleContent" }] }
```

### 4. 키보드 단축키 충돌 방지 맵

우선순위 스코프: **`Modal / Command Palette` > `Editor Focused` > `Issue List / Board` > `Global`**. `input`, `textarea`, `contenteditable`에 포커스가 있을 때는 **단일 문자 단축키(`C`, `S`, `P`, `J`, `K`)를 자동 비활성화**한다.

| 스코프 | 단축키 | 동작 |
|---|---|---|
| **Global** | `Cmd/Ctrl + K` | 통합 커맨드 팔레트 열기 |
| **Global** | `Cmd/Ctrl + \` | 좌측 사이드바 접기/펼치기 |
| **Global** | `G` → `I` / `G` → `D` / `G` → `N` | 이슈 / 문서 / Inbox 이동 (시퀀스 단축키) |
| **Issue View** | `C` | 새 이슈 생성 모달 |
| **Issue View** | `J` / `K` / `Enter` | 다음/이전 이슈 포커스 이동 및 상세 열기 |
| **Issue View** | `S` / `P` / `A` / `L` | 포커스된 이슈의 상태 / 우선순위 / 담당자 / 라벨 빠른 변경 |
| **Editor** | `/` · `#` · `@` | 슬래시 블록 메뉴 / 이슈 멘션 / 문서·사용자 멘션 (IME 조합 중 차단) |
| **Editor** | `Alt + ↑` / `Alt + ↓` | 현재 블록 위/아래 이동 (드래그 핸들의 키보드 대안) |

---

## UI/UX Design Direction

- **Product**: 문서 작성과 이슈 추적을 한 화면에서 잇는 셀프 호스팅 팀 워크스페이스.
- **Character**: `calm, exact, tactile` (차분하고, 정밀하며, 키보드 조작감이 살아있는).
- **World**: `graphite & studio ink` — 배경·사이드바·보더는 저채도 Graphite 중립 램프로 유지해 콘텐츠(글과 이슈 상태)가 색을 담당하도록 한다.
- **Moments**: (1) 문서 본문 안에 살아있는 **Live Issue Embed 카드**, (2) 이슈 보드의 정돈된 상태 컬럼과 진행률 바.
- **Signature**: 키보드 단축키 **Keycap(`⌘K`, `C`, `S`)**과 모노스페이스 이슈 식별자(`CON-42`).

### 디자인 토큰 기준 (Light & Dark 동시 지원)

| 토큰 역할 | Dark Mode (Graphite) | Light Mode (Graphite) | 용도 |
|---|---|---|---|
| `--bg-sidebar` | `#0F0F10` | `#F4F4F5` | 좌측 내비게이션 사이드바 (240–260px, 리사이즈 가능) |
| `--bg-canvas` | `#141415` | `#FAFAFA` | 에디터 / 이슈 리스트 메인 배경 |
| `--bg-surface` | `#19191B` | `#FFFFFF` | 카드, 이슈 임베드, 드로어 |
| `--bg-raised` | `#232325` | `#EFEFF1` | 호버, 선택된 행, 인풋 |
| `--border-hairline` | `rgba(237,237,237,0.08)` | `rgba(23,23,23,0.08)` | 1px 보더 |
| `--text-primary` | `#EDEDED` | `#171717` | 본문, 제목 (WCAG AA 4.5:1 이상) |
| `--text-secondary` | `#A1A1A6` | `#525252` | 메타 정보, 보조 라벨 |
| `--text-muted` | `#85858B` | `#737373` | 아이콘, 비활성, 키캡 |
| `--accent` | `#3B82F6` | `#2563EB` | 포커스 링, 활성 선택, 주요 CTA에만 제한적 사용 |

---

## Docker & Multi-Platform Deployment Plan

### 지원 대상 환경
- **Linux x86_64 (`linux/amd64`)**, **Linux ARM64 (`linux/arm64`)**, **Windows Docker Desktop (WSL2)**

### `Dockerfile` 설계 핵심
```dockerfile
FROM node:26-alpine AS builder
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm --filter @consider/shared build \
 && pnpm --filter @consider/web build \
 && pnpm --filter @consider/server build \
 && pnpm --filter @consider/server --prod deploy /prod/server

FROM node:26-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    NODE_OPTIONS="--max-old-space-size=256"
RUN addgroup -S app && adduser -S app -G app \
 && mkdir -p /data/uploads && chown -R app:app /data
COPY --from=builder --chown=app:app /prod/server ./
COPY --from=builder --chown=app:app /app/apps/web/dist ./public
USER app
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/index.js"]
```

### 원클릭 배포용 `docker-compose.yml` 핵심
```yaml
services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: ${POSTGRES_USER:-consider}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}
      POSTGRES_DB: ${POSTGRES_DB:-consider}
    command: >
      postgres
      -c shared_buffers=128MB
      -c effective_cache_size=256MB
      -c work_mem=4MB
      -c maintenance_work_mem=32MB
      -c max_connections=30
    volumes:
      - pg_data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER:-consider}"]
      interval: 10s
      timeout: 5s
      retries: 5
    deploy:
      resources:
        limits:
          memory: 320M

  app:
    image: ghcr.io/considerapp/consider:latest
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    ports:
      - "${APP_PORT:-3000}:3000"
    environment:
      DATABASE_URL: postgres://${POSTGRES_USER:-consider}:${POSTGRES_PASSWORD}@postgres:5432/${POSTGRES_DB:-consider}
      APP_URL: ${APP_URL:-http://localhost:3000}
      SESSION_SECRET: ${SESSION_SECRET:?Set SESSION_SECRET in .env}
      UPLOAD_DIR: /data/uploads
    volumes:
      - uploads_data:/data/uploads
    deploy:
      resources:
        limits:
          memory: 320M

volumes:
  pg_data:
  uploads_data:
```

### 셀프 호스팅 운영 규격
- **서브도메인 전용 공식 지원**: `https://docs.example.com` 또는 `http://localhost:3000` 루트 경로만 공식 지원 (서브패스 `/app` 미지원).
- **표준 백업/복구 (`scripts/backup.sh`, `scripts/restore.sh`)**: `pg_dump --format=custom` + `uploads_data` 볼륨 단일 `.tar.gz` 아카이브.
- **안전한 업그레이드**: `app` 기동 전 Drizzle 마이그레이션 실행, 실패 시 즉시 non-zero 종료.
- **데이터 이식성**: MVP 단일 문서 GFM Markdown(`.md`) 내보내기/가져오기, v1.1 워크스페이스 전체 ZIP 내보내기.

---

## Phased Implementation Roadmap

- **Phase 1 (1주차)**: 모노레포 기반, i18n 초기 구조, Drizzle 스키마/마이그레이터, `/setup` 설치 마법사, 관리자 계정 생성 + 초대 링크, RBAC/CSRF/Rate Limit, `AppShell`.
- **Phase 2 (2–3주차)**: 계층형 문서 트리 + Soft Delete 휴지통, Tiptap 12종 블록 + `/` 메뉴 + 한글 IME 가드, 파일 업로드 보안 + 일일 고아 파일 GC, 디바운스 자동 저장 + `version` 충돌 UI, Markdown 내보내기/가져오기.
- **Phase 3 (4–5주차)**: Linear 이슈 트래커(List/Board), 서브이슈, 활동 로그, `/issue` 즉시 생성 & `IssueEmbedNode`, `#`/`@` 멘션 + 역링크 동기화, Inbox 알림, `pg_trgm` 통합 검색 + `Cmd/Ctrl + K`.
- **Phase 4 (6주차)**: 멀티스테이지 `Dockerfile`, `docker-compose.yml`, 백업/복구 스크립트, 저사양(320MB 제한) 프로파일링, Windows/amd64/arm64 검증.
- **Phase 5 (7주차)**: GitHub Actions(`ci.yml`, `docker-publish.yml` 멀티아키텍처 GHCR), `CONTRIBUTING.md`, `SECURITY.md`, 이슈/PR 템플릿, 데모 시드 스크립트.
- **v2 Post-MVP**: Yjs + Hocuspocus 실시간 동시 편집(`yjs_state` + 파생 JSON/텍스트 이중 저장), OIDC/OAuth, GitHub 웹훅, S3 어댑터.
