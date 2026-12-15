---
name: agent-review
description: "인증·RBAC, DB 마이그레이션, 낙관적 동시성, 파일 업로드, 역링크/GC처럼 실패 비용이 큰 변경에 대한 엄격한 코드 리뷰."
---

# 적대적 코드 리뷰

1. 리뷰 전에 자동 검증(`pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`)을 먼저 통과시킨다.
2. `git diff`를 기준으로 읽기 전용 리뷰를 수행하며, 작업 트리를 변경하는 명령(`git checkout`/`stash`/`restore`)을 실행하지 않는다.
3. 아래 우선순위로 정확성·보안·명시된 요구사항에 영향을 주는 문제만 보고한다:
   - **1순위**: 보안·권한 격리(RBAC, CSRF, 업로드 XSS/SVG 차단, `/setup` 잠금, 타 워크스페이스 접근 차단)
   - **2순위**: 데이터 무결성·동시성(원자적 이슈 채번, `version` 409 충돌, `entity_links` 동기화, Soft Delete/GC)
   - **3순위**: 기능 완결성(Zod 공유 계약, `en`/`ko` i18n 누락, 한글 IME/키보드 단축키 충돌) 및 회귀 위험
4. CRITICAL·HIGH 항목은 수정 후 검증을 재실행하고, 보류 항목은 사유를 남긴다.

## 출력
종합 판정(`SHIP` / `FIX-FIRST`) + 한 줄 평가 → 이슈 목록(심각도, 파일:라인, 문제, 수정안) → 보류 사유
