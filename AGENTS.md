# AGENTS.md — Consider 프로젝트 규칙

## 프로젝트 개요

- **Consider** (`https://github.com/ConsiderApp/consider`)는 오픈소스 셀프 호스팅 **Notion + Linear 통합 워크스페이스 플랫폼**이다.
- **아키텍처**: `pnpm workspace` 모노레포 — `apps/web`(React 19 + Vite + Tailwind CSS v4 + Tiptap) 정적 SPA를 `apps/server`(Node.js 26 + Hono + Drizzle ORM)가 API와 함께 단일 컨테이너로 서빙하며, 데이터는 `PostgreSQL 16 Alpine` 1대에 저장한다 (총 2개 컨테이너, SSR·Redis·Elasticsearch 미사용).
- **배포 모델**: 순수 셀프 호스팅(No SaaS). 최초 접속 시 `/setup` 설치 마법사로 기본 설정과 `Owner` 계정을 생성하며, 이후 관리자 직접 계정 생성 + 1회용 초대 링크를 병행한다 (이메일 인증 미강제, SMTP 불필요).
- **전체 설계 기준**: 아키텍처·DB 스키마·API 계약·Tiptap 노드 스키마·보안·Docker 규격은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)를 단일 기준(Source of Truth)으로 삼는다.

## 개발 환경

- **런타임**: Node.js 26 (`26.13.1`, `engines.node >= 26.0.0`), `pnpm` (Corepack), Docker Desktop (WSL2 / Linux amd64·arm64)

```bash
# 로컬 DB(PostgreSQL 16 Alpine) 실행
docker compose -f docker/docker-compose.dev.yml up -d

# 의존성 설치 및 개발 서버 실행 (web + server)
pnpm install
pnpm dev

# 전체 빌드
pnpm build
```

## 기존 코드의 의도 존중

- **코드를 수정할 때는 항상 기존 작성자의 의도가 무엇인지 먼저 생각하고, 그 의도를 무시하거나 훼손하지 않도록 한다.**
- 요구하지 않은 추상화, 불필요한 의존성, "나중에 쓸지도 모르는" 설정/래퍼 코드를 추가하지 않는다.

## 새 파일의 배치와 모듈 경계

- 모노레포 패키지 경계를 엄격히 지킨다:
  - `packages/shared`: 프론트/백 공유 Zod 스키마, DTO 타입, 에러 코드, 상수, 순수 유틸리티만 배치 (React/Hono/DB 의존 금지).
  - `apps/server`: Hono 라우트(`routes/`), 미들웨어(`middleware/`), 비즈니스 서비스(`services/`), Drizzle 스키마/마이그레이션(`db/`).
  - `apps/web`: 기능 단위(`features/`), 공용 UI(`components/ui/`), 에디터(`components/editor/`), 레이아웃(`components/layout/`), 다국어(`i18n/locales/`).
- 폴더당 파일 수의 강제 상한은 두지 않는다. 기능·변경 이유·실제 사용처를 기준으로 기존 폴더를 먼저 활용한다.
- 같은 기능의 구현·전용 타입·단위 테스트는 함께 둔다. 여러 기능을 가로지르는 통합/계약 테스트는 `apps/server/tests/` 또는 `apps/web/tests/`에 둔다.
- 기능 폴더의 `index.ts`는 외부 진입점 역할만 수행한다. 내부 모듈끼리는 `index.ts`를 거치지 않고 실제 정의 파일을 직접 참조하며, 모든 폴더에 기계적으로 `index.ts`를 추가하지 않는다.
- 공용 유틸리티(`lib/`, `packages/shared`)가 상위 UI 컴포넌트나 특정 라우트에 역의존하지 않도록 유지한다.

## 네이밍 컨벤션

### TypeScript / React (`apps/web`)

| 대상 | 규칙 | 예시 |
|---|---|---|
| 컴포넌트 파일 | PascalCase | `IssueEmbedCard.tsx`, `CommandPalette.tsx` |
| 훅 파일 | camelCase + `use` 접두사 | `useDocumentAutoSave.ts`, `useShortcuts.ts` |
| 스토어 파일 | camelCase + `use` 접두사 | `useWorkspaceStore.ts`, `useUIStore.ts` |
| 유틸리티/API 파일 | camelCase | `apiClient.ts`, `fractionalIndex.ts` |
| 컴포넌트명 | PascalCase | `const IssueEmbedCard = () => {}` |
| Props 타입 | PascalCase + `Props` 접미사 | `interface IssueEmbedCardProps` |
| 타입/인터페이스 | PascalCase | `type IssueStatus`, `interface DocumentNode` |
| 변수/함수 | camelCase | `isArchived`, `handleMoveBlock()` |
| Zustand 스토어 | `use` + PascalCase + `Store` | `useUIStore`, `useEditorStore` |

### Backend / Database (`apps/server`, `packages/shared`)

| 대상 | 규칙 | 예시 |
|---|---|---|
| 라우트/서비스 파일 | kebab-case | `doc-links.ts`, `issue-key-seq.ts` |
| DB 테이블·컬럼명 | snake_case | `entity_links`, `parent_issue_id` |
| 에러 코드 상수 | `ERR_` + UPPER_SNAKE_CASE | `ERR_DOC_VERSION_CONFLICT` |
| Zod 스키마 | camelCase + `Schema` 접미사 | `createIssueSchema` |

## 코딩 컨벤션

### 언어 및 포맷
- 새로 추가하는 소스 파일은 반드시 **TypeScript** (`.ts` / `.tsx`)를 사용한다.
- 들여쓰기는 TypeScript/CSS **4칸 스페이스**를 기본으로 한다 (JSON/YAML은 2칸).
- 주석은 기술 용어를 제외하면 **한글**로, **키워드/명사형** 스타일로 작성하며 코드로 의도가 명확하면 생략한다 (예: `// 이슈 번호 원자적 증가`).

### React 컴포넌트 (`apps/web`)
- 화살표 함수 + Props 인라인 구조분해 패턴을 사용한다.
- Props 타입은 `interface`로 컴포넌트 바로 위에 선언한다.
- 컴포넌트는 `export default`, 훅/유틸리티/스토어는 named export를 사용한다.
- UI 문자열은 하드코딩하지 않고 `i18n` 키(`en.json`, `ko.json`)를 통해 렌더링한다.
- 아이콘은 `lucide-react` 단일 세트(`16px`, `strokeWidth={1.5}`)만 사용하며 인터페이스 내 이모지를 사용하지 않는다.

### 백엔드 (`apps/server`)
- 모든 요청/응답 경계는 `packages/shared`의 Zod 스키마로 검증한다.
- 성공 응답은 `{ data, meta? }`, 에러 응답은 `{ error: { code, details? } }` 형식을 유지한다 (번역된 에러 문장 대신 표준 에러 코드 반환).
- 비밀번호 해싱은 네이티브 빌드 리스크를 피하기 위해 Node.js 내장 `crypto.scrypt`를 사용한다.

## 핵심 불변식 및 안전 규칙

- **인증·권한(RBAC)**: 모든 워크스페이스 API와 `/uploads/:fileId` 다운로드 경로는 세션 인증 + 워크스페이스 멤버십 검증을 통과해야 한다. `setup_completed = true` 이후 `/setup` 재접근은 항상 차단한다.
- **보안 경계**:
  - 모든 변경 요청(`POST`/`PATCH`/`PUT`/`DELETE`)은 `Origin`/`Referer` CSRF 검증을 유지한다.
  - 파일 업로드는 허용 MIME 화이트리스트 + 매직 바이트 검증을 통과해야 하며, **SVG/HTML/JS 실행 가능 파일은 절대 허용하지 않는다**.
- **문서·이슈 데이터 무결성**:
  - 이슈 번호 채번은 반드시 `workspaces.next_issue_number`의 원자적 증가(`UPDATE ... RETURNING`)로만 수행한다.
  - 문서 저장은 `version` 낙관적 잠금을 검증해 불일치 시 `409 Conflict` (`ERR_DOC_VERSION_CONFLICT`)를 반환한다.
  - 문서/이슈 본문 저장 트랜잭션에서 순수 함수 `extractEntityLinks(docJson)`로 `entity_links`를 동기화하며, `IssueEmbedNode`에는 `issueId`만 저장한다 (표시 데이터 중복 저장 금지).
  - 문서 삭제는 즉시 물리 삭제하지 않고 `deleted_at` Soft Delete로 처리하며, 복원 시 부모가 없으면 루트로 승격한다.
  - 고아 첨부파일 정리는 24시간 유예 기간을 두고 DB와 `/data/uploads`를 함께 정리한다.
- **저사양·멀티아키텍처 제약**:
  - Redis, Elasticsearch, 별도 프론트 웹서버 컨테이너, 네이티브 C++ 애드온 의존성을 무단 추가하지 않는다.
  - Docker Compose 볼륨은 Windows Docker Desktop 호환을 위해 Named Volume 기본 구성을 유지하고, 셸 스크립트(`*.sh`)는 LF 줄바꿈을 유지한다.
- **한글 IME & 키보드 접근성**:
  - Tiptap의 `/`, `#`, `@` 트리거는 `compositionstart`~`compositionend` 구간에서 차단한다.
  - `input`/`textarea`/`contenteditable` 포커스 중에는 단일 문자 글로벌/이슈 단축키(`C`, `S`, `P`, `J`, `K`)를 비활성화한다.
  - 드래그 앤 드롭(블록 이동, 칸반 카드 이동)에는 반드시 키보드 대안을 유지한다.

## 문서 및 다국어 동기화

- API 스키마, DB 테이블, Tiptap 커스텀 노드 규격, 단축키 맵이 바뀌면 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)를 함께 갱신한다.
- 프론트엔드 UI 텍스트를 추가/변경할 때는 `apps/web/src/i18n/locales/en.json`과 `ko.json` 양쪽 모두 반영한다.

## 커밋 및 릴리스 컨벤션

- 일반 변경 커밋은 `feat:`, `fix:`, `refactor:`, `docs:`, `chore:` 접두사를 사용한다.
- **버전 릴리스 커밋**은 일반 커밋과 한눈에 구분되도록 반드시 `release: vX.Y.Z` 형식(예: `release: v0.1.1`)으로 작성한다.
  - 릴리스 커밋에는 모든 워크스페이스 `package.json` 버전 동기화 및 `CHANGELOG.md`·`docs/changelog_en.md`의 `## [X.Y.Z] - YYYY-MM-DD` 섹션 추가를 포함한다.
  - 릴리스 PR이 `main`에 머지된 뒤 같은 버전의 Annotated 태그(`vX.Y.Z`)를 생성·푸시해 Docker 멀티아치 빌드 및 GitHub 릴리스 노트를 발행한다.

## 작업 마무리 체크리스트

변경 후 로컬에서 아래 검사를 통과시킨 뒤 작업을 마친다.

1. **타입 체크**: `pnpm typecheck`
2. **린트**: `pnpm lint`
3. **테스트**: `pnpm test` (변경 범위가 좁으면 해당 패키지·파일 우선 실행 후 전체 확인)
4. **빌드**: `pnpm build`
5. **i18n 키 검증** (UI 변경 시): `en.json` ↔ `ko.json` 누락 키 없음 확인
6. **DB 스키마 변경 시**: Drizzle 마이그레이션 파일 생성 및 로컬 PostgreSQL 적용·롤백 영향 확인
