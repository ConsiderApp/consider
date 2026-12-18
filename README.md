**한국어** | [English](docs/readme_en.md)

<div align="center">
  <img src="assets/brand/consider-app-icon.svg" alt="Consider icon" width="120" height="120">

  <h1>Consider</h1>

  <h3>
    <strong>The Open Source Document Editor</strong>
  </h3>

  [![GitHub release](https://img.shields.io/github/release/ConsiderApp/consider?logo=github)](https://github.com/ConsiderApp/consider/releases)
  [![GitHub License](https://img.shields.io/github/license/ConsiderApp/consider)](https://github.com/ConsiderApp/consider/blob/main/LICENSE.txt)
</div>

Notion과 Linear를 무료로 대체할 수 있도록 블록 기반 문서 편집기와 이슈 트래커를 하나로 결합한 오픈소스 셀프 호스팅 작업공간입니다.

앱 서버와 PostgreSQL 단 두 개의 컨테이너만으로 구성되어 저사양 개인 서버(`1 vCPU / 1 GB RAM`, `linux/amd64`, `linux/arm64`, Windows Docker Desktop)에서도 원활하게 실행됩니다.

## 주요 기능

- **블록 기반 문서 편집**: 20여 종 블록(제목 H1~H4, 문법 강조 코드 블록, KaTeX 수식, 인라인 토글, 콜아웃, 표, 동영상, URL 임베드/멘션, 이미지 독립 블록), `/` 카테고리 슬래시 메뉴, 노션 스타일 입력 팝오버, 좌측 블록 핸들 드래그 이동(자동 스크롤), 한글 IME 안전 처리, 계층 카테고리 트리 및 상단 네비게이터 바를 제공합니다.
- **자동 저장 및 버전 기록**: 1초 디바운스 순차 자동 저장(오프라인 재시도·낙관적 잠금 충돌 방지), 불변(append-only) 버전 히스토리, 버전 미리보기·라인 Diff 비교·원클릭 복원을 지원합니다.
- **실시간 협업 및 팀 메시지**: SSE 기반 문서 라이브 동기화, 협업자 마우스 포인터·타이핑 커서 표시, `@멤버` 멘션 즉시 수신함(Inbox) 알림, 워크스페이스 전체 채팅 및 1:1 DM을 지원합니다.
- **문서–이슈 네이티브 연동**: 문서 안에서 `/issue`로 실시간 이슈 카드를 생성·임베드하고, 선택한 텍스트를 이슈로 전환하거나 `#KEY`·`@문서` 멘션 및 양방향 역링크(Backlinks)를 확인할 수 있습니다.
- **키보드 중심 이슈 트래커**: 리스트/칸반 보드 뷰, 1단계 서브 이슈, 사이클(진행률), 라벨, 활동 타임라인·댓글, 통합 검색을 지원합니다.
- **셀프 호스팅 인증 및 관리**: 최초 실행 시 `/setup` 마법사로 워크스페이스와 관리자 계정을 생성하며, 관리자 직접 계정 생성·1회용 초대 링크·UI/CLI 비밀번호 재설정·최대 업로드 크기 설정·워크스페이스/완전 초기화를 지원합니다.
- **초경량 리소스 & 데이터 이식성**: React SPA + Hono(Node.js 26) 단일 앱 컨테이너와 튜닝된 PostgreSQL 16 Alpine만 사용하며(유휴 메모리 합계 약 75 MiB), GFM Markdown 내보내기·가져오기, 휴지통 복원, 고아 첨부파일 자동 정리(GC)를 제공합니다.

## 빠른 시작 (Docker Compose)

**지원 환경**: Linux (`amd64`, Raspberry Pi 4/5 포함 `arm64`) · Windows 10/11 (Docker Desktop)

```bash
git clone https://github.com/ConsiderApp/consider.git
cd consider

cp .env.example .env
# .env 파일에서 POSTGRES_PASSWORD와 SESSION_SECRET에 강력한 값을 설정하세요.
# (예: openssl rand -hex 32)

docker compose --env-file .env -f docker/docker-compose.yml up -d
```

브라우저에서 `http://localhost:3000`으로 접속하세요. 첫 실행 시 자동으로 `/setup`으로 이동해 인스턴스·워크스페이스·관리자 계정 초기 설정을 진행할 수 있습니다.

### 사용자 지정 포트 · HTTPS 및 리버스 프록시

- **내부 IP + 원하는 포트로 접속** (예: `http://192.168.0.10:3999`): `.env`에서 `APP_PORT`와 `APP_URL`을 접속 주소와 동일하게 맞추고 재시작합니다.
  ```env
  APP_PORT=3999
  APP_URL=http://192.168.0.10:3999
  ```
- **개인 도메인 + 자동 HTTPS**: 루트 도메인 또는 서브도메인(`https://consider.example.com`)을 지원합니다(서브패스 `/consider` 호스팅 미지원). `.env`에 `APP_URL=https://consider.example.com`과 `TRUST_PROXY=true`를 설정하면 세션 쿠키의 `Secure` 플래그·HSTS 헤더 및 실제 클라이언트 IP 기반 Rate Limit이 자동 활성화됩니다.

Caddy 예시 (Let's Encrypt 인증서 자동 발급·갱신):

```caddyfile
consider.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

공유기 포트포워딩 없이 외부에서 HTTPS로 접속하려면 Cloudflare Tunnel(`cloudflared`)로 `http://127.0.0.1:3000`을 연결해도 동일하게 동작합니다.

## 운영 가이드

### 서버 업데이트

DB(`pg_data`)와 업로드 파일(`uploads_data`)은 Docker 볼륨에 분리되어 있으며, 새 버전 기동 시 `schema_migrations` 테이블을 기준으로 미적용 DB 마이그레이션이 자동 실행됩니다.

```bash
# 1. (권장) 업데이트 전 백업
sh scripts/backup.sh

# 2. 최신 이미지 받기 및 앱 컨테이너 교체 (데이터 유지)
docker compose --env-file .env -f docker/docker-compose.yml pull
docker compose --env-file .env -f docker/docker-compose.yml up -d
```

- **특정 버전 고정 운영**: `.env`에 `CONSIDER_IMAGE=ghcr.io/considerapp/consider:0.1.0`처럼 태그를 지정하고 올릴 때만 버전을 변경하세요.
- **새 버전 알림**: 서버는 시작 시 및 12시간마다 GitHub Releases를 확인해 새 버전이 있으면 서버 로그와 관리자 상단 배너로 알려줍니다(폐쇄망 환경에서는 `.env`에 `CHECK_UPDATES=false` 설정).

### 백업 및 복원

```bash
# PostgreSQL 덤프 + uploads 볼륨을 단일 .tar.gz 아카이브로 백업
sh scripts/backup.sh

# 백업 아카이브에서 복원
sh scripts/restore.sh backups/consider-backup-YYYYMMDD-HHMMSS.tar.gz
```

### 비밀번호 재설정 (CLI)

관리자 비밀번호를 분실한 경우:

```bash
docker compose --env-file .env -f docker/docker-compose.yml exec app \
    node dist/cli/reset-password.js admin@example.com
```

24시간 동안 유효한 1회용 비밀번호 재설정 URL이 출력됩니다.

## 로컬 개발

사전 요구 사항: **Node.js 26+**, **pnpm 12+**, **Docker**

```bash
# 1. 로컬 PostgreSQL 16 Alpine 실행
pnpm db:up

# 2. 워크스페이스 의존성 설치
pnpm install

# 3. (선택) 데모 워크스페이스 시드 생성 (demo@consider.local / consider1234)
pnpm db:seed

# 4. API (:3000) 및 Web (:5173) 동시 실행
pnpm dev
```

### 검증 명령어

```bash
pnpm run verify       # 아래 5단계 전체 일괄 검증
pnpm run check:i18n   # en/ko 번역 키 일치 검증
pnpm run typecheck    # 전체 패키지 TypeScript 검사
pnpm run lint         # ESLint 검사
pnpm run test         # Vitest 단위 테스트
pnpm run build        # 프로덕션 빌드 (shared -> web -> server)
```

## 기술 스택 및 아키텍처

- **Frontend (`apps/web`)**: React 19, Vite, Tailwind CSS v4, TanStack Query, Zustand, Tiptap (ProseMirror), Lucide Icons
- **Backend (`apps/server`)**: Node.js 26, Hono, Drizzle ORM, PostgreSQL 16 (`pg_trgm` 검색, `crypto.scrypt` 인증)
- **Shared (`packages/shared`)**: Zod 계약 스키마, 에러 코드, DTO 타입, ProseMirror/Markdown 유틸리티

DB 스키마, API 계약, 보안 규칙 및 로드맵은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)를, 버전별 패치 노트는 [CHANGELOG.md](CHANGELOG.md)([English](docs/changelog_en.md))를 참고하세요.

## 기여 및 보안

기여와 번역 PR을 환영합니다. PR을 열기 전에 [CONTRIBUTING.md](CONTRIBUTING.md)와 [SECURITY.md](SECURITY.md)를 확인해 주세요.

## License

[Apache-2.0 License](LICENSE.txt)
