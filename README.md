# 찰칵 (Chal-Kak)

**찰칵**은 레퍼런스 인물 사진의 **신체 포즈·얼굴 방향과 구도**를 따라 촬영할 수 있도록 실시간 가이드를 제공하는 모바일 웹 서비스입니다. 별도의 앱 설치 없이 스마트폰 브라우저에서 사용하며, 카메라 영상의 신체·얼굴 분석은 사용자 기기에서 처리하는 것을 원칙으로 합니다.

> **설계 기준:** Reference-first · On-device Analysis · Pose/Composition 분리 · One Cue Guidance  
> **설계 기준일:** 2026-12-02. 아래 제품 기능은 목표 설계이며 실제 구현 현황은 체크아웃한 브랜치와 GitHub Issues/Projects를 확인하세요.

## 핵심 사용자 흐름

```mermaid
flowchart LR
    A["Reference Library (/) : 공개 / 저장 / 내 사진"] --> B["레퍼런스 선택·접근 및 유효성 검증"]
    B -->|성공| C["Camera (/camera)"]
    B -->|실패| A
    C --> D["실시간 가이드·촬영"]
    D -->|촬영 성공| E["Review (/review)"]
    D -. "촬영 성공 시 기록" .-> H["저장된 레퍼런스 이용 이력"]
    E -->|재촬영| C
    E -->|저장 완료·종료| A
    C -->|Reference 변경| A
```

- **Reference-first:** 첫 화면에서 공개·저장된 레퍼런스 또는 내 사진을 탐색하거나 직접 레퍼런스를 등록합니다. **레퍼런스를 선택하기 전에는 카메라 권한을 요청하지 않습니다.**
- **선택 후 촬영:** 유효한 레퍼런스를 선택하면 추가 시작 버튼 없이 카메라 화면으로 이동합니다. 카메라 권한은 이 시점에 요청합니다.
- **촬영 후 Review:** 자동·수동 촬영 후 결과를 확인합니다. 재촬영은 같은 레퍼런스를 유지하며, 촬영 완료 시 라이브러리로 돌아갑니다. 기기 다운로드와 클라우드 사진첩 저장은 별개의 동작입니다.

## 주요 기능과 설계 원칙

| 기능 | 설명 |
|---|---|
| 포즈 따라하기 | 레퍼런스에서 확인된 신체 관절각·팔다리 방향 또는 얼굴 방향을 비교합니다. 화면 위치와 크기의 일치를 요구하지 않습니다. |
| 포즈·구도 따라하기 | 포즈에 더해 신체 영역 또는 얼굴 영역의 화면 위치·크기·프레이밍·여백을 비교합니다. |
| 실시간 가이드 | MediaPipe Pose/Face Landmarker로 레퍼런스에 맞춰 분석하고, 목표 스켈레톤 또는 얼굴 중심축·눈 기준선과 적용되는 구도 프레임을 표시합니다. |
| One Cue·음성 안내 | 우선순위가 높은 수정 행동 하나를 선택해 음성으로 안내하고, 중복·빈번한 안내를 제어합니다. |
| 자동·수동 촬영 | 사용자가 직접 촬영하거나, 판정 조건·움직임·자세 유지 시간을 충족했을 때 자동으로 촬영합니다. |
| 촬영 결과 분석 | 촬영 시점의 매칭 결과를 보존하고 포즈·구도·방향·선명도 등을 진단합니다. |
| 레퍼런스 관리 | 기본·공개·등록 Reference의 검증, 저장·이용 이력, 재사용을 지원합니다. |
| 내 사진·공개 | 본인 촬영 사진 관리 및 권한 있는 촬영/등록 사진의 공개·철회를 제공합니다. |

**Pose Matching과 Composition Matching은 서로 다른 모듈**입니다. 실시간 촬영 가능 여부는 단순한 0~100 점수가 아니라 매칭 조건으로 판단하며, 촬영 후 진단용 점수와 구분합니다. 단안 카메라 기반 3D 정보는 보조 신호로 취급합니다.

## 레퍼런스 라이브러리

| 탭 | 표시 내용 |
|---|---|
| 공개 레퍼런스 | 기본 제공 및 사용자가 공개한 레퍼런스 |
| 저장된 레퍼런스 | 직접 등록, 직접 저장, 실제 촬영 성공에 이용한 레퍼런스 |
| 내 사진 | 찰칵을 통해 촬영하고 사진첩에 저장한 본인 사진 |

회원의 이미지 등록은 검증 후 계정에 자동 저장하며 비회원은 기기에 저장합니다. 회원의 저장·이용 이력은 계정에, 비회원은 기기에 보관합니다. 촬영 결과를 저장하지 않아도 정상 촬영에 성공하면 이용 이력을 남깁니다. 선택만으로는 기록하지 않습니다.

사용자는 본인이 촬영하거나 등록한 유효한 사진을 공개 권한 확인 후 명시적으로 게시할 수 있습니다. 기본은 비공개이며, 공개를 철회하면 다른 사용자의 공개·저장 목록에서 제거됩니다.

## 기술 구성

| 영역 | 기술 | 역할 |
|---|---|---|
| 웹 앱 | Next.js App Router · React · TypeScript | 페이지, 사용자 인터페이스, 클라이언트/서버 로직 |
| 스타일 | Tailwind CSS | 모바일 UI |
| 카메라·그래픽 | MediaDevices API · Canvas 2D | 카메라 스트림·오버레이·촬영 |
| 포즈·얼굴 인식 | MediaPipe Pose / Face Landmarker | 브라우저 내 Landmark 추론 |
| 비교·가이드 | TypeScript 모듈 | Pose/Composition/Orientation · Match Policy · One Cue |
| 음성 | Web Speech API | 음성 안내 |
| 로컬 저장 | IndexedDB | 사용자 레퍼런스 캐시·로컬 보관 |
| 서비스 데이터 | Supabase Auth · PostgreSQL · Storage | 인증·사진첩·레퍼런스·공개·저장 관계 |
| 배포 | Vercel | Next.js 호스팅 및 HTTPS |

실시간 카메라 프레임 분석을 위한 별도의 Python 서버는 사용하지 않습니다. OpenCV.js는 기본 필수 의존성이 아닙니다.

> **기준 커밋의 구현 범위 (`cf2215a3`):** 사용자 레퍼런스 등록·기기 보관·명시적 계정 저장, 전·후면 카메라 전환, 2D 포즈·구도 가이드, 수동·자동 촬영, 방향·선명도 결과 진단, 기기 다운로드, Supabase 로그인, 개인 사진첩 및 기존 공유 링크 관련 코드가 존재합니다. 원문 README의 구현 설명은 실기기/테스트 통과를 보장하지 않습니다.
>
> **목표 설계 중 기준 커밋에서 구현 확인이 필요한 기능:** One Cue 음성 안내 및 최종 UI, 세 탭 통합, 공개 레퍼런스 게시·철회·탐색, 저장/촬영 이용 관계, 회원 자동 저장, 내 사진 재사용, 기존 공유 토큰 폐지 및 관련 DB 마이그레이션. 아직 연결되지 않은 기능은 완료된 것으로 간주하지 않습니다.

현재 라이브러리는 공개 레퍼런스, 저장된 레퍼런스, 내 사진의 세 탭을 제공합니다. 공개 탭에는 기본 제공 항목과 현재 게시된 항목이 표시됩니다. 저장된 레퍼런스에는 등록 사진과 북마크·이용 이력이 표시되며, 내 사진에서 저장한 촬영 사진을 레퍼런스로 다시 선택할 수 있습니다. 카메라에서 촬영 모드 변경, 가이드 일시정지, 음성 안내를 제어할 수 있습니다.

## 로컬 개발 환경

**요구 사항:** Node.js **22 이상**, npm, Git. 의존성은 저장소의 `package-lock.json`을 기준으로 설치합니다.

```bash
# 저장소 복제
git clone https://github.com/Potato-Love/chal-kak.git
cd chal-kak

# 의존성 설치
npm ci

# 개발 서버 실행
npm run dev
```

개발 서버는 기본적으로 **http://localhost:3000** 에서 확인할 수 있습니다.

### Supabase 회원가입 및 로그인 테스트

팀의 개발용 Supabase 프로젝트 또는 로컬 Supabase의 URL과 Publishable Key를 프로젝트 루트의 `.env.local`에 입력합니다. 서버 실행 또는 빌드 전에 설정하세요.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

**회원가입 설정**은 앱 배포 전에 연결할 Supabase 프로젝트에서 적용합니다.

1. Auth에서 신규 가입과 이메일 제공자를 활성화합니다. **Confirm email**을 켜고 비밀번호 최소 길이를 8자로 설정합니다.
2. **Confirm sign up** 이메일 템플릿에 인증번호 `{{ .Token }}`을 표시하고, 사용자가 찰칵의 이메일 인증 화면에 번호를 입력하도록 안내합니다. 가입 템플릿의 확인 링크를 인증번호 안내로 교체합니다.
3. 로컬 Supabase는 Mailpit에서 메일을 확인할 수 있습니다. 운영 프로젝트에는 사용자 지정 SMTP를 설정하고, 배포 전에 외부 이메일로 수신·재발송·인증 전후 세션을 검증합니다. [이메일 템플릿](https://supabase.com/docs/guides/auth/auth-email-templates) · [SMTP 설정](https://supabase.com/docs/guides/auth/auth-smtp)

**마이페이지 → 회원가입**에서 이메일과 비밀번호를 입력하고 받은 인증번호로 가입을 완료합니다. 인증을 마치면 같은 비밀번호로 다시 로그인할 수 있습니다. 연결 설정 없이도 레퍼런스 선택, 촬영, 기기 다운로드를 테스트할 수 있습니다.

**회원 탈퇴 테스트:** 계정 탈퇴 마이그레이션을 적용한 격리된 Supabase를 연결하고 서버 전용 `SUPABASE_SECRET_KEY`를 설정합니다. 찰칵 전용 Supabase 프로젝트를 사용합니다. 다른 버킷에 원본을 소유한 계정에는 탈퇴를 시작하지 않습니다. 삭제해도 되는 테스트 계정에서만 마이페이지의 회원 탈퇴를 실행합니다.

개인 사진첩은 연결한 Supabase 프로젝트에 `supabase/migrations/20261128033000_private_capture_photos.sql`을 적용한 뒤 테스트합니다. 환경 설정과 마이그레이션 적용을 마치면 **사진 촬영 → 사진첩에 저장 → 내 사진첩**을 열어 새로고침 후에도 사진이 표시되는지 확인하세요.

**DB 전환 안내:** 기존 마이그레이션과 사진 원본은 보존합니다. 목표 데이터 모델 및 권한은 [DB 설계](docs/DATABASE.md), 전환과 기존 토큰 폐지 절차는 [전환 참고서](docs/MIGRATION.md)를 따릅니다. `20261204060000_public_reference_catalog.sql`은 공개 목록과 승인된 비공개 원본의 서버 조회를 준비합니다. `20261204080000_retire_capture_photo_shares.sql`은 기존 URL 공유 RPC와 토큰을 제거합니다. 공개 이미지 제공에는 Next.js 서버의 `SUPABASE_SECRET_KEY`가 필요합니다. 사용자 게시 경로를 활성화하려면 [공개 승인 정책](docs/PROJECT.md#10-세부-정책-결정-사항)을 먼저 확정합니다.

**등록 UI 테스트:** **저장된 레퍼런스 → 내 사진 등록**에서 비교할 관절이 선명한 JPEG, PNG, WebP를 선택하세요. 전신·상반신·단일 팔다리 사진과 한 사람의 얼굴 방향 3축이 읽히는 셀카를 사용할 수 있습니다. 신체와 얼굴이 함께 분석된 레퍼런스는 얼굴 방향 비교를 해제할 수 있습니다. 양쪽 눈 뜸 또는 감음이 확인된 레퍼런스는 눈 비교를 별도로 켜거나 끌 수 있습니다. 검증된 사진은 비회원이면 브라우저에, 회원이면 `supabase/migrations/20261129100000_personal_references.sql`이 적용된 계정의 비공개 저장소에 자동 저장됩니다. 회원은 **내 계정의 레퍼런스**에서 저장된 사진을 다시 선택할 수 있습니다.

**로컬 게시 전 검증:** 서버 환경에 `CHALKAK_VALIDATION_CHROMIUM_PATH`를 샌드박스 실행이 가능한 Chromium 실행 파일의 절대 경로로 설정한 뒤 서버를 재시작합니다. 회원이 저장한 레퍼런스 또는 촬영 사진에서 **레퍼런스 검증**을 실행하면 서버가 원본을 다시 가져와 격리 Chromium에서 신체와 얼굴을 분석합니다. 공개 여부는 명시적 게시 동작으로 결정됩니다.

**개발용 게시·철회 테스트:** 공개 카탈로그와 게시·저장 관계 마이그레이션이 모두 적용된 개발용 DB를 연결합니다. 서버에 `SUPABASE_SECRET_KEY`와 `CHALKAK_DEV_PUBLICATION_PROJECT_URL`(개발용 프로젝트 URL)을 설정하고, `NEXT_PUBLIC_CHALKAK_DEV_PUBLICATION=1`로 빌드합니다. 사진 카드의 게시 버튼은 원본을 서버에서 다시 검증한 뒤 공개하고, 철회하면 다른 사용자의 공개 이미지 접근과 저장 목록이 갱신됩니다. 운영 환경은 아래 Sandbox 검증을 마친 뒤 동일한 플래그로 활성화합니다.

**Vercel에서 게시 검증:** Vercel CLI를 같은 프로젝트에 연결하고, SDK가 사용할 OIDC 설정을 별도 로컬 파일로 내려받습니다. `npm ci`를 실행한 뒤 다음 명령으로 검증 환경을 한 번 준비합니다. 스크립트는 격리된 Chromium에서 기본 레퍼런스의 MediaPipe 추론이 성공한 경우에만 스냅샷 ID를 출력합니다.

```bash
umask 077
vercel env pull .env.vercel-sandbox
node --env-file=.env.vercel-sandbox scripts/create-publication-snapshot.mjs
```

스냅샷 ID를 배포 환경의 서버 전용 `CHALKAK_PUBLICATION_SANDBOX_SNAPSHOT`에 저장하고 재배포합니다. 게시·철회 테스트에 사용하는 환경에는 위 Supabase 설정과 빌드 플래그도 지정합니다. 배포 서버는 검증 요청마다 짧게 실행되는 새 Sandbox에 JPEG 한 장만 보내며 Supabase 키와 사용자 토큰은 서버에 유지합니다. 스냅샷에는 Chromium과 Pose/Face Landmarker 분석 자산만 저장합니다. 얼굴 검증을 배포할 때 기존 포즈 모델 전용 스냅샷을 이 절차로 교체합니다. 기본 스냅샷은 마지막 사용 후 30일이 지나면 만료됩니다. 게시와 별도 검증 요청은 각각 Sandbox 사용량을 소비합니다. 공개 이미지 조회, 상태 확인, 철회에는 Sandbox를 실행하지 않습니다. Playwright, MediaPipe 또는 모델을 업데이트하면 스냅샷을 다시 생성하고 교체가 확인된 뒤 이전 스냅샷을 삭제합니다. Sandbox 사용량은 [Vercel 요금 안내](https://vercel.com/pricing)에서 확인할 수 있습니다.

### 검사 및 빌드

```bash
npm run lint         # ESLint
npx tsc --noEmit     # TypeScript 타입 검사
npm test             # Vitest 단위 테스트
npm run build        # 프로덕션 빌드
npm run start        # 빌드 결과 실행
```

단위 테스트는 `tests/`에 있으며, 촬영 세션, 레퍼런스 검증, 카메라 스트림 해제를 브라우저 없이 검증합니다.

## 작업 디렉터리

```text
chal-kak/
├── src/
│   ├── app/                  # App Router 페이지 · 현재 일부는 자리표시자
│   │   ├── page.tsx          # / : Reference Library로 구성할 진입 화면
│   │   ├── camera/           # /camera
│   │   └── gallery/          # /gallery
│   ├── components/           # 공용 UI
│   ├── features/             # camera, reference, pose, composition, guidance 등
│   ├── lib/                  # 외부 SDK 및 저장소 어댑터
│   └── types/                # 공통 타입
├── public/                   # 정적 리소스 및 모델 자산
├── supabase/migrations/      # 데이터베이스 스키마 변경
├── tests/                    # 테스트
└── docs/                     # 설계·개발 참고 문서
```

목표 라우트는 `/`(Reference Library), `/camera`, `/review`, `/login`입니다. `/gallery`는 내 사진 탭의 호환 경로로 재사용하는 방안을 권장합니다. 아래 촬영 예시는 기준 커밋의 동작입니다. 첫 화면에서 촬영 모드와 **전신 연습 사진**을 선택하면 목표 스켈레톤이 표시됩니다. **포즈와 구도 따라하기** 모드에서는 목표 구도 프레임도 표시합니다. 카메라에서 **사진 촬영**을 누르거나 **자동 촬영**을 켤 수 있습니다. 자동 촬영은 레퍼런스의 비교 관절이 보이고 자세가 안정된 상태에서 필요한 판정이 1초 동안 일치하면 2초 카운트다운을 시작합니다. 결과 화면에서는 진단 확인, JPEG 다운로드, 재촬영을 할 수 있습니다. 스마트폰에서 확인할 때는 HTTPS로 접속합니다.

## 프로토타입과 정식 웹 앱

- **정식 개발:** [`main`](https://github.com/Potato-Love/chal-kak/tree/main) — Next.js 기반 앱 및 공통 개발 구조
- **기능 참고 구현:** [`feature/jiyun-web-prototype/web`](https://github.com/Potato-Love/chal-kak/tree/feature/jiyun-web-prototype/web) — HTML/CSS/JavaScript 기반 Photo Guide 프로토타입

프로토타입은 **Camera-first로 구현되어 있으나, 정식 앱은 Reference-first를 기준으로 개발**합니다. 프로토타입의 매칭·Guidance·촬영 알고리즘을 참고하되, 직접 DOM 조작과 전역 상태는 React 구조로 재구성합니다.

## 프로젝트 문서

- [제품 요구사항 및 사용자 흐름](docs/PROJECT.md)
- [시스템 아키텍처·모듈 책임](docs/ARCHITECTURE.md)
- [데이터베이스·접근 권한](docs/DATABASE.md)
- [전체 수용·회귀 테스트 계획](docs/TEST_PLAN.md)
- [구현 전환 참고서](docs/MIGRATION.md)
- [프로토타입 분석 및 이식 가이드](docs/PROTOTYPE_INTEGRATION.md)
- [AI Coding Agent 규칙](AGENTS.md)

협업 작업은 **GitHub Issue → 작업 브랜치 → 개발·검증 → Pull Request → 코드 리뷰 → `main` 병합** 순서로 진행합니다. `main`에서 직접 개발하지 않고, 설계나 공통 인터페이스를 변경하는 경우 관련 문서도 함께 갱신합니다.

## 주의 사항

- 카메라 영상·얼굴/포즈 데이터는 사용자의 동의와 저장 정책을 존중해 처리합니다. 서버로 실시간 영상을 상시 업로드하지 않습니다.
- 개인 사진과 레퍼런스는 기본 비공개로 보관하고, 인증·RLS·Storage 정책을 적용합니다. 공개 상태를 저장 관계와 분리하고 다른 사용자의 비공개 원본이 노출되지 않도록 합니다.
- 카메라 사용은 브라우저의 보안 컨텍스트(HTTPS 또는 localhost)를 요구하며, 모바일 기기별 성능·권한·음성 호환성을 검증해야 합니다.
