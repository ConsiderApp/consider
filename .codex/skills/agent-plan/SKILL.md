---
name: agent-plan
description: "구현 전 독립 검증 관점으로 계획을 검토한다. 다패키지·DB 스키마·보안·설계 갈림 등 실패 비용이 큰 변경에 사용."
---

# 계획 독립 검증

1. 관련 코드(`packages/shared`, `apps/server`, `apps/web`)와 `docs/ARCHITECTURE.md`를 확인해 변경 범위와 영향 대상을 사실 위주로 정리한다.
2. 서브에이전트(또는 독립 분석 단계)에 메인의 결론을 넘기지 않고 **사실 정보만** 전달해 단계별 구현 계획, 누락된 영향 범위·보안/동시성/저사양 리스크, 더 단순한 대안을 도출한다.
3. 피드백 중 정확성·보안·누락 범위·더 나은 접근만 반영한다. 불필요한 방어 코드나 프로젝트 컨벤션에 어긋나는 추상화 제안은 제외한다.

## 검증 초점
- `packages/shared` ↔ `apps/server` ↔ `apps/web` 계약 정합성
- 저사양(1GB RAM)·2-컨테이너(`app` + `postgres`)·ARM64/Windows Docker Desktop 제약 준수
- 인증·RBAC·CSRF·업로드 보안 및 데이터 무결성(`version`, `entity_links`, Soft Delete)

## 출력
메인 분석 → 독립 검증 피드백 → 최종 계획 → 리스크
