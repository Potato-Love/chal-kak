# 찰칵 개발 인수인계

기준일은 2026-12-04입니다. 작업 브랜치는 `feat/capture-session-contracts`이고 확인한 HEAD는 `6f68772c`입니다. 아래 구현은 커밋 이후의 **현재 작업 트리**를 포함합니다. 새 세션도 같은 워크스페이스에서 열고 `git status --short --branch`부터 확인하세요. 디자인 이미지와 신규 코드·SQL에는 미추적 파일이 있습니다. 커밋·푸시·배포는 사용자가 관리하므로 요청 없이 수행하지 않습니다.

## 시작할 때 읽을 파일

- [AGENTS.md](AGENTS.md)의 작업 경계와 역할 분담을 따릅니다. 메인 에이전트는 통합을 담당하고, 필요에 따라 `requirements_auditor`, `ui_developer`, `qa_reviewer`를 사용합니다.
- [PROJECT.md](docs/PROJECT.md), [ARCHITECTURE.md](docs/ARCHITECTURE.md), [DATABASE.md](docs/DATABASE.md)는 최종 설계이고 [TEST_PLAN.md](docs/TEST_PLAN.md)는 수용·회귀 기준입니다. [MIGRATION.md](docs/MIGRATION.md)와 [PROTOTYPE_INTEGRATION.md](docs/PROTOTYPE_INTEGRATION.md)는 전환과 프로토타입 참고용입니다.
- UI 원본 시안은 [docs/design_references](docs/design_references/)에 있습니다. 공개 탐색·저장 목록·내 사진·로그인 확대 캡처와 카메라 시안이 있습니다.

## 구현 상태

| 범위 | 현재 동작 |
| --- | --- |
| 라이브러리·미리보기 | 공개·저장·내 사진 세 탭과 아이콘 하단 메뉴. 사진을 열면 미리보기에서 모드를 선택하며, 촬영을 요청하고 분석이 성공한 뒤 카메라가 열립니다. 첫 화면과 미리보기에는 카메라 권한 요청이 없습니다. |
| 촬영·리뷰 | 기기 내 포즈·구도·얼굴 방향 분석, 수동·자동 촬영, 리뷰와 다운로드, 계정 사진첩 저장. 기존 분석 엔진과 세션을 재사용합니다. |
| 레퍼런스 업로드 | 회원의 새 이미지는 계정에 비공개로 자동 저장됩니다. 비회원은 IndexedDB에 저장합니다. 기존 기기 사진은 로그인 시 자동 업로드되지 않습니다. |
| 개발용 게시·철회 | 주인은 명시적으로 게시할 수 있습니다. Next.js 서버가 인증과 저장 원본의 소유권·JPEG·크기를 확인하고, 샌드박스 Chromium의 MediaPipe로 정지 사진 한 장의 포즈를 검증합니다. 검증 중 원본 또는 철회 회차가 바뀌면 게시를 차단합니다. 공개 이미지 응답은 비공개 버킷의 정확한 원본에 한정되며, 응답 직전 재확인하고 캐시하지 않습니다. 철회하면 다른 사용자의 접근과 공개 저장 관계가 차단됩니다. |
| 북마크·이용 이력·재사용 | 회원은 계정, 비회원은 IndexedDB에 저장합니다. 촬영 결과가 세션에 수락될 때 이용 이력을 기록하며 사진첩 저장은 별도입니다. 북마크 해제 후 이용 이력은 남습니다. 내 사진에서 저장한 촬영 사진을 미리보기로 열어 레퍼런스로 다시 선택할 수 있습니다. |

주요 시작점은 [라이브러리](src/features/reference/components/reference-library.tsx), [사진첩](src/features/gallery/components/private-gallery.tsx), [촬영 세션](src/features/session/capture-session-provider.tsx), [레퍼런스 관계](src/features/reference/reference-relations.ts), [검증·게시 API](src/app/api/references/validate-publication/route.ts), [공개 이미지 API](src/app/api/references/%5Bid%5D/route.ts), [서버 포즈 검증기](src/lib/mediapipe/publication-image-pose.ts)입니다.

## 개발 DB와 실행

개발용 `Chalkak` Supabase에는 기존 사진첩·개인 레퍼런스·공유 마이그레이션 3개와 공개 카탈로그·게시 및 관계 마이그레이션 2개가 적용됐습니다. CLI가 프로젝트 메인 브랜치를 `production`으로 표시하지만 사용자가 이 프로젝트를 개발용으로 확인했습니다. 마지막 읽기 전용 점검은 새 적용 이력 2건, 비회원 카탈로그 조회 허용, 일반 회원의 게시 RPC 직접 실행 차단, 회원 이용 이력 RPC 허용, 게시 항목 0건을 확인했습니다. 적용한 SQL은 이후 수정하지 말고 후속 마이그레이션을 추가합니다.

- 기존 로컬 미리보기 주소는 `http://127.0.0.1:3088/`입니다. 새 세션에서 실행 여부를 확인하고 필요하면 [README.md](README.md)의 명령으로 다시 시작하세요. 프로젝트 스크립트는 `npm run dev`, `npm run lint`, `npm test`, `npm run build`, `npm run start`입니다.
- 로그인과 비공개 저장에는 `.env.local`의 `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`를 사용합니다. 게시 전 검증에는 `CHALKAK_VALIDATION_CHROMIUM_PATH`가 필요하며 직전 미리보기는 로컬 Chrome 경로를 실행 시점에 주입했습니다.
- **직전 미리보기의 게시 버튼은 꺼져 있습니다.** 개발용 게시·철회 검증에는 서버 전용 `SUPABASE_SECRET_KEY`, `CHALKAK_DEV_PUBLICATION_PROJECT_URL`과 빌드 시 `NEXT_PUBLIC_CHALKAK_DEV_PUBLICATION=1`이 필요합니다. 개발 URL은 앱의 Supabase URL과 일치해야 합니다. 비밀 값은 파일 문서나 채팅, Git에 남기지 않습니다. `.env.local`은 Git 제외 대상이고 `supabase/.temp/`는 로컬 CLI 상태입니다.

## 검증 결과와 다음 순서

- 사용자가 실제 Supabase 계정으로 촬영 사진첩 저장을 확인했습니다. 최근 작업에서 테스트 81개와 린트·빌드가 통과했습니다. Chrome에서 비회원 북마크, 새로고침 후 유지, 촬영 성공 후 이용 이력, 북마크 해제 뒤 이력 유지와 내 사진 미리보기를 확인했습니다.
- 실제 로컬 Chromium과 모의 Supabase로 서버 포즈 검증과 게시 경로, 원본 변경·철회 회차 경쟁을 확인했습니다. PGlite에서 SQL 권한, 중복 통합, 철회·삭제 후 차단을 확인했습니다. 저장소의 pgTAP 파일과 실제 두 계정의 게시·철회·동기화, 배포 환경 Chromium은 아직 실행 검증이 남았습니다.
- 다음은 개발 환경에서만 게시 설정을 켜고 테스트 계정 두 개로 게시·북마크·촬영·철회 흐름을 확인하는 것입니다. 철회 뒤 기존 미리보기와 저장 항목으로 신규 접근이 차단되는지, 원본 소유자의 사진은 유지되는지도 확인하세요.
- 기존 URL 공유 종료 마이그레이션 `20261204080000`을 개발 DB에 적용했습니다. 원격에서 공유 RPC 4개와 토큰 테이블이 제거됐고 두 이미지 버킷의 비공개 상태가 유지됐습니다. 로컬 공유 페이지와 API는 404를 반환합니다. PGlite에서 기존 토큰이 무효화되고 사진 원본 행이 보존되는지 확인했습니다.
- 공개 동의·신고는 사용자가 후순위로 두었습니다. 운영 게시 활성화 전 정책을 확정해야 합니다. 라이브러리·레퍼런스 미리보기·사진첩·로그인·카메라 시안을 반영했고, 촬영 결과는 같은 스타일로 구성했습니다. Chrome 모바일 뷰포트와 가상 영상 입력으로 촬영·다운로드·재촬영·라이브러리 복귀를 확인했습니다. iOS Safari·Android Chrome 실기기 검증은 남아 있습니다.
