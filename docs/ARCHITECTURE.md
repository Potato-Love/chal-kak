# 찰칵(Chal-Kak) — 시스템 아키텍처

> **기준**: 최종 시스템 구조 설계 · **개정**: 2026-12-02  
> 요구사항은 [`PROJECT.md`](PROJECT.md), DB/접근 정책은 [`DATABASE.md`](DATABASE.md)를 기준으로 한다. 프로토타입 모듈명은 [`PROTOTYPE_INTEGRATION.md`](PROTOTYPE_INTEGRATION.md)에서 관리한다.

## 1. 설계 원칙

1. **Mobile Web / Reference-first**: Next.js App Router + React + TypeScript로 Reference Library(`/`)를 기본 진입 UI로 구성한다. 유효한 Reference를 선택한 경우에만 Camera(`/camera`)를 실행한다.
2. **On-device Vision**: 실시간 카메라·MediaPipe·Pose/Composition Matching·Guidance·촬영은 브라우저에서 처리한다.
3. **독립된 판정과 안내**: `PoseMatcher`, `CompositionMatcher`, `MatchPolicy`, `GuidanceEngine`, `OneCueController`, `CaptureController`의 책임을 구분한다.
4. **검출 신뢰도 우선**: 가시성·인물 상태·카메라 시점의 불확실성을 확인하고 단안 3D 깊이를 정답처럼 다루지 않는다.
5. **일관된 Review**: 촬영 시점의 판정 스냅샷을 유지하고, 진단용 점수와 촬영 허용 판정을 구별한다.
6. **브라우저와 클라우드 경계**: Supabase는 계정·메타데이터·파일 보관에 사용하고 카메라 영상을 실시간 분석하기 위한 서버는 두지 않는다.
7. **명시적인 상태 전이**: Reference 선택, Guidance 일시정지, Countdown, Review, 탭 숨김을 안전하게 처리한다.
8. **원본·관계·권한 분리**: 세 탭의 표시 관계, 이미지 소유권, 공개 상태 및 영속화 방식을 분리한다. 원본은 기본 비공개이며 공개는 명시적인 정책 변경이다.

## 2. 기술 구성

| 계층·기능 | 기술 | 책임 |
|---|---|---|
| 앱 UI·라우팅 | Next.js App Router, React, TypeScript, Tailwind CSS | Reference Library(공개/저장/내 사진), Camera, Review, Account |
| 카메라·이미지 | MediaDevices API, HTMLVideoElement, Canvas 2D | 권한·영상·표시 좌표·촬영·다운로드 |
| 인체 추론 | MediaPipe Pose Landmarker | Reference / Live Pose Landmarks |
| 얼굴 추론 | MediaPipe Face Landmarker | 얼굴·눈 상태 및 방향의 선택적 신뢰도 보강 |
| 매칭·가이드 | 프로젝트 TypeScript 모듈 | 2D 관절각, Segment, Body-centric 3D 보조, 구도, MatchPolicy, One Cue |
| 음성 | Web Speech API / SpeechSynthesis | 음성 큐 출력 및 중단·대기열 제어 |
| 기기 저장 | IndexedDB / 브라우저 다운로드 | 비회원 Reference·저장/이용 관계, 촬영 파일 다운로드 |
| 인증·영속 저장 | Supabase Auth, PostgreSQL, Storage | 개인 사진첩, Reference, 공개 카탈로그, 저장·이용 관계 |
| 서버 API | Next.js Route Handlers / Server Functions | 공개 카탈로그 조회·이미지 접근·소유권 검증 |
| 호스팅 | Vercel | HTTPS 기반 Next.js 배포 |
| 품질 | TypeScript, ESLint, Vitest, Playwright | 정적 검사, 단위·통합·E2E 테스트 |

모델과 패키지의 실제 버전은 `package.json` 및 모델 자산 관리 정책으로 통제한다. Python 추론 서버와 OpenCV.js는 기본 아키텍처의 필수 요소가 아니다.

## 3. 물리적 실행 위치

```mermaid
flowchart TB
    subgraph Device["스마트폰 브라우저"]
        UI["React Reference Library / Camera / Review"]
        CV["MediaPipe Pose + Face"]
        ANALYSIS["Pose / Composition / Orientation"]
        DECIDE["MatchPolicy + GuidanceEngine + OneCue"]
        OUTPUT["Canvas + Speech + Capture"]
        LOCAL[("IndexedDB / Download")]
        UI --> CV --> ANALYSIS --> DECIDE --> OUTPUT
        UI <--> LOCAL
    end
    subgraph Web["Next.js / Vercel"]
        API["서버 기능 / 공개 권한 검증"]
    end
    subgraph Cloud["Supabase"]
        AUTH["Auth"]
        DB[("PostgreSQL + RLS")]
        OBJ[("Private Storage / 공개 상태 검증")]
    end
    UI <--> |"HTTPS"| API
    API <--> AUTH
    API <--> DB
    API <--> OBJ
    UI -. "RLS/Storage 정책 적용 시 직접 SDK 사용" .-> Cloud
```

브라우저가 Supabase에 직접 접근할 수 있는 기능과 서버의 공개 상태·소유권 검증이 필요한 기능을 구별한다. 서비스 역할 키와 우회 권한은 서버에만 둔다.

## 4. HCI / PD / DM 논리 계층

| 계층 | 주 책임 | 주요 설계 단위 |
|---|---|---|
| HCI | 화면 표시, 사용자 입력, 음성·Canvas 출력 | `CameraView`, `ReferenceLibrary`(Public/Saved/My Photos), `ReviewView`, `GalleryView`(내 사진에서 재사용), `OverlayRenderer`, `VoiceOutput` |
| PD | 분석, 매칭, 행동 선택, 촬영 정책, 서비스 규칙 | `PoseDetector`, `PoseMatcher`, `CompositionMatcher`, `OrientationAnalyzer`, `MatchPolicy`, `GuidanceEngine`, `OneCueController`, `CaptureController`, `PostCaptureDiagnosis`, `ReferenceResolver`, `ReferencePublication`, `ReferenceUsageManager` |
| DM | 로컬/원격 데이터 저장 및 조회 | `LocalReferenceRepository`, `ReferenceRepository`, `PhotoRepository`, `PublicReferenceRepository`, `SavedReferenceRepository`, Supabase Adapter |

HCI/PD/DM은 물리적 서버 구분이 아니라 책임 구분이다. 실시간 인체 추론과 촬영은 브라우저에서 수행하고, 인증·공개 상태 및 소유권 검증은 서버/DB 권한 경계에서 수행한다. 게시 전 검증은 저장된 정지 사진 한 장에 한해 예외로 둔다. Next.js 서버가 회원 권한으로 비공개 원본을 읽고, 격리된 Chromium에서 Pose/Face Landmarker를 실행하고, 원본 등록과 동일한 유효성 판정을 적용한다. Vercel 배포에서는 요청마다 외부 통신을 차단한 비영속 Sandbox를 만들고 검증할 JPEG 한 장을 전달한다. Supabase 키와 사용자 토큰은 Next.js 서버에 남는다. 검증에 사용한 사진과 랜드마크는 별도로 보관하지 않는다. Sandbox 실패 시 게시를 확정하지 않으며 공개 조회·상태 확인·철회는 계속 수행할 수 있다.

## 5. 디렉터리 및 모듈 경계

```text
chal-kak/
├── public/
│   ├── models/                         # MediaPipe 모델 파일
│   └── references/                     # 기본 레퍼런스 이미지
├── src/
│   ├── app/                            # Next.js 라우팅·페이지 조합
│   │   ├── layout.tsx
│   │   ├── page.tsx                    # / : Reference Library (첫 화면)
│   │   ├── camera/page.tsx
│   │   ├── review/page.tsx
│   │   ├── gallery/page.tsx             # 내 사진 탭으로 연결 (호환 경로 권장)
│   │   ├── login/page.tsx
│   │   └── api/                         # 공개 이미지·권한 처리 (필요 시)
│   ├── components/                     # 공통 UI
│   │   ├── ui/
│   │   └── layout/
│   ├── features/                       # 기능별 구현
│   │   ├── reference/
│   │   │   ├── components/
│   │   │   ├── reference-validator.ts
│   │   │   ├── reference-import.ts
│   │   │   ├── reference-analysis.ts
│   │   │   ├── reference-resolver.ts
│   │   │   ├── public-reference-repository.ts
│   │   │   ├── saved-reference-repository.ts
│   │   │   └── reference-publication.ts
│   │   ├── camera/
│   │   │   ├── components/
│   │   │   └── camera-controller.ts
│   │   ├── session/
│   │   │   └── capture-session.ts
│   │   ├── pose/
│   │   │   ├── pose-matcher.ts
│   │   │   └── body-local-3d-comparator.ts
│   │   ├── composition/
│   │   │   └── composition-matcher.ts
│   │   ├── orientation/
│   │   │   └── orientation-analyzer.ts
│   │   ├── matching/
│   │   │   └── match-policy.ts
│   │   ├── guidance/
│   │   │   ├── guidance-engine.ts
│   │   │   ├── one-cue-controller.ts
│   │   │   └── voice-guidance.ts
│   │   ├── capture/
│   │   │   ├── capture-controller.ts
│   │   │   └── post-capture-diagnosis.ts
│   │   ├── gallery/
│   │   └── auth/
│   ├── lib/                            # 외부 기술 연동
│   │   ├── mediapipe/
│   │   ├── supabase/
│   │   └── local-storage/
│   └── types/                          # 공통 데이터 타입
│       ├── pose.ts
│       ├── reference.ts
│       ├── matching.ts
│       └── capture.ts
├── supabase/
│   └── migrations/
├── tests/
├── docs/
├── AGENTS.md
├── README.md
├── package.json
└── tsconfig.json
```

위 디렉터리는 목표 설계이며 파일명은 책임을 설명하는 예시다. 구현된 파일 목록은 실제 저장소를 기준으로 한다. 빈 디렉터리는 `.gitkeep`으로 추적한다. 기능 모듈과 공통 타입의 빈 파일은 구현 위치를 확보하기 위한 스캐폴드이며, 파일 존재가 기능 완성을 의미하지 않는다.


**라우팅과 상태의 소유권**

- `/`는 공개 레퍼런스·저장된 레퍼런스·내 사진의 Reference Library다. Reference 미리보기·선택 자체가 카메라 접근을 요구하지 않는다.
- 미리보기와 촬영 모드 선택은 Library UI 상태다. 미리보기에서 촬영하기를 누르면 레퍼런스 접근 및 분석을 검증하고, 성공한 경우에만 모드와 함께 `ReferenceSelection`을 활성화하여 `/camera`로 이동한다. 카메라 권한은 **CameraView가 진입한 뒤** 요청한다.
- `/camera`는 공통 촬영 세션의 `ready` 상태와 검증된 `ReferenceSelection`을 사용한다. 선택이 없으면 `/`로 돌아간다.
- Camera의 Reference 썸네일은 Library에서 이미 연 정적 이미지 경로 또는 Blob을 활성 세션에서 재사용한다. 썸네일은 매칭 오버레이와 분리하고, Blob URL은 Camera에서 사용하는 동안만 유지한다.
- Library와 Camera는 메모리의 React Context로 세션을 공유한다. Library 복귀 시 활성 선택을 초기화하고, Camera 이탈 시 연결된 스트림과 뒤늦게 반환되는 스트림의 트랙을 종료한다.
- `/review`는 세션의 `CaptureResult`와 해당 Reference에 의존한다. 화면 전환 중 Blob/메타데이터를 유지하고, 새로고침으로 세션이 소실되었을 경우 Library로 안전하게 복귀한다.
- `features/session/capture-session.ts`는 활성 Reference·촬영 모드·촬영 결과를 라우트 사이에서 일시 유지하는 책임을 갖는다. 선택 정보는 React Context 또는 세션 저장소로 전달한다. **IndexedDB에 보관한 Reference 목록·미리보기 캐시가 곧 활성 선택을 뜻하지는 않는다.**
- 내 사진 탭은 기존 Gallery의 조회·저장·삭제·인증 UI 및 Repository를 재사용한다. Gallery 자체는 촬영 세션과 독립적이다. 기존 `/gallery` 경로는 내 사진 탭으로 연결하는 호환 경로를 권장한다.
- 공개 이미지 접근은 현재 공개 상태에 근거한다. 별도 사진 공유 토큰은 제품 인터페이스에 포함하지 않는다.
- 하단 마이페이지는 `/login`에서 제공한다. 내 사진과 저장된 레퍼런스 링크는 라이브러리의 해당 탭을 연다.
- `/login`은 Supabase Auth의 이메일·비밀번호 가입, 이메일 인증번호 확인·재발송, 로그인과 현재 브라우저의 로그아웃을 제공한다. 가입 확인 전에는 계정 세션 없이 비회원 상태를 유지한다. 브라우저 세션은 계정 표시와 사진첩 진입 안내에 사용한다. 비공개 사진 접근 권한은 Supabase RLS와 Storage 정책에서 검증한다.
- 마이페이지는 비회원에게 로그인 폼과 회원가입 링크를 바로 표시하고, 회원에게 개인 보관함과 탈퇴를 제공한다. `POST /api/account/delete`는 현재 세션과 비밀번호를 재확인하고, 삭제 진행 상태 설정 → Storage 원본 삭제 → Auth 계정 삭제를 수행한다. 재시도는 서버에서 남은 원본부터 처리한다.

**의존성 규칙**

- `app`은 페이지 조합과 라우팅을 담당하며 비교·판정 수식을 직접 갖지 않는다. 기능 전용 UI는 `features/<기능>/components`, 범용 UI는 `components/ui`와 `components/layout`에 둔다.
- `features/pose`, `composition`, `matching`, `guidance`의 핵심 판단 로직은 React·DOM·Supabase를 몰라도 테스트할 수 있게 작성한다.
- `lib/mediapipe`가 SDK의 랜드마크 반환 형식을 공통 프로젝트 타입으로 변환한다.
- `VoiceOutput`, `OverlayRenderer`, `CameraStream` 등 외부 효과는 전용 어댑터에서 수행한다.
- 기기 Reference와 계정 Reference는 Repository를 구분하되 기본 제공·공개·저장·이용·내 사진의 모든 출처는 공통 Resolver를 거쳐 분석 엔진에 동일한 모델로 전달한다.
- 공개 여부·소유권·저장 관계를 알고리즘에 전달하는 판정 기준으로 사용하지 않는다. 권한 확인과 이미지 취득은 Reference 공급 경계에서 완료한다. 권한 변경 시 캐시된 분석 데이터만으로 새로운 선택을 허용하지 않는다.
- 파일명에 `v4_6`, `v5_2`처럼 수시로 변하는 버전 번호를 붙이기보다 Git·패키지·스키마 버전으로 변경 이력을 관리한다.

## 6. 사용자 흐름과 런타임 상태

```mermaid
stateDiagram-v2
    [*] --> REFERENCE_LIBRARY: 앱 진입 (카메라 미실행)
    REFERENCE_LIBRARY --> REFERENCE_VALIDATING: Reference 선택
    REFERENCE_VALIDATING --> REFERENCE_LIBRARY: 검증·분석 실패
    REFERENCE_VALIDATING --> CAMERA_GUIDANCE: 선택 확정 및 /camera 이동
    CAMERA_GUIDANCE --> REFERENCE_LIBRARY: Reference 변경 / 촬영 종료
    CAMERA_GUIDANCE --> CAPTURE_COUNTDOWN: 자동 촬영 조건 성립
    CAPTURE_COUNTDOWN --> CAMERA_GUIDANCE: 조건 해제 / 취소
    CAPTURE_COUNTDOWN --> REFERENCE_LIBRARY: Reference 변경
    CAPTURE_COUNTDOWN --> REVIEW: 자동 촬영
    CAMERA_GUIDANCE --> REVIEW: 수동 촬영
    REVIEW --> CAMERA_GUIDANCE: 같은 Reference로 재촬영
    REVIEW --> REFERENCE_LIBRARY: 저장 완료 / 종료
```

- `REFERENCE_LIBRARY`는 **카메라 스트림이 없는 최초 상태**다. 시작 시 `getUserMedia()`를 호출하지 않는다.
- `REFERENCE_VALIDATING`은 이미 캐시된 분석 데이터를 재사용할 수 있는 비동기 전이로, 실패 시 Library에 머무른다. 성공 후 추가 확인 없이 Camera로 이동한다.
- `CAMERA_GUIDANCE`는 유효한 Reference를 요구한다. `guidanceEnabled`가 false라면 같은 세션의 오버레이/음성을 잠시 끌 수 있지만 **레퍼런스 없는 독립 일반 카메라 경로는 없다**.
- Reference 변경/Library 복귀 시 추론을 중단하고 모든 `MediaStreamTrack`을 정리하며 음성과 자동 촬영 타이머를 취소한다. 비동기 `getUserMedia()`가 늦게 반환되면 이전 요청의 스트림도 즉시 폐기한다.
- `REVIEW`에서는 추론·자동 촬영·음성 출력을 중지한다. **재촬영**은 Reference를 유지해 Camera 복귀, **저장 성공 후 완료/저장 없이 완료**는 Library 복귀다. 기기 다운로드만 수행할 때는 Review를 유지해 다른 저장 동작이 가능하다.
- 카메라 권한 거부, 권한 요청 취소, 지원 불가 상황에서는 사용자에게 재시도 및 Library 복귀를 제공한다.
- 전·후면 전환은 기존 트랙과 추론을 정리한 뒤 요청 방향의 카메라를 연다. 다른 방향이 지원되지 않으면 이전 카메라 복귀를 시도한다. 전환 시 자동 촬영을 끄고 미리보기의 좌우 반전 설정은 유지한다.
- 브라우저 새로고침·직접 URL 입력 후 활성 Reference가 없다면 `/camera`에서 Library로 안전하게 이동한다. 촬영 Blob이 없는 `/review`도 Library로 복귀한다.
- 탭이 숨겨질 때 음성과 자동 촬영을 취소하고 추론을 일시정지한다. 복귀 시 카메라 스트림의 유효성과 현재 상태를 재검증한다.

### 6.1 촬영 성공 처리

정상 JPEG와 현재 시도 ID·Reference ID·모드·활성 얼굴 비교 설정이 일치하는 `CaptureResult`를 최초 수락하여 `ready → review`로 전이할 때, 결과 표시와 Reference 이용 이력 기록을 수행한다. 실패·취소·중복·오래된 콜백은 기록하지 않는다. 순수 세션 reducer와 영속 저장 효과를 분리하고, 작업의 인증 범위를 고정한다. 이력 기록 실패는 촬영 결과를 무효화하지 않으며 상세 복구 정책은 PROJECT.md 10절을 따른다.

## 7. 공통 데이터 계약

| 계약 | 핵심 필드/책임 |
|---|---|
| `Landmark` | x/y, 선택적 z·visibility·presence, 해부학적 좌우 의미 |
| `PoseData` | 원본 프레임 픽셀 크기, 이미지 랜드마크, 선택적 world landmarks |
| `ReferenceData` | ID, 분석 버전, Body/Hybrid/Face-only 유형, 해당 신체 범위와 얼굴 샘플, 적용 구도 |
| `ReferenceSelection` | 검증된 Reference, 촬영 모드, 선택 시각, 얼굴 방향·눈 비교 설정 |
| `FaceSample` | 원본 크기, 유효 축과 필수 좌표, 얼굴 영역, 눈 기준선, 눈 상태 |
| `FrameAnalysis` | 현재 또는 고정 프레임의 신체·얼굴 관측, 얼굴 관측 시각과 복수 피사체 여부 |
| `CompositionData` | 인물 Bounding Box·중심·크기·프레임 기준·여백 |
| `PoseMatchResult` | 관절·Segment별 2D 오차, 검출 가능 여부, hard-match 판정, 3D 보조 비교 |
| `CompositionMatchResult` | 경계·중심·크기별 오차, 허용치 및 판정 |
| `FaceAxisComparison` | 방향 축별 목표·현재·부호 있는 오차·허용값·판정 |
| `CaptureDiagnostics` | 보조 몸통·머리 및 신체 3D 방향, 눈 상태와 선명도 |
| `MatchSnapshot` | 촬영 시각·Reference ID·모드·전체 판정, 적용 범위·설정 및 신체·얼굴·구도 결과. 얼굴 상태에서 일치·불일치·분석 불가·비교 제외·비교 해제를 구분 |
| `GuidanceAction` | actor, phase, cueKey, text, priority, 심각도 및 안정화 상태 |
| `CaptureResult` | 촬영 Blob과 MatchSnapshot. Review 진단은 이후 스냅샷에서 계산 |
| `ReferenceCatalogEntry` (논리 계약) | 안정적인 Reference ID, 이미지 식별자/기본 제공 키, 표시 정보, 출처 및 공개 상태. 접근 가능한 목록만 반환 |
| `ImageAsset` (논리 계약) | 원본의 안정적인 식별자, 소유자, 저장 위치, 촬영/등록 출처 |
| `SavedReferenceRelation` (논리 계약) | 사용자 범위 + Reference ID, 직접 저장 시각, 마지막 이용 시각 |
| `ReferenceUsageEvent` (논리 계약) | 확정된 촬영 시도 식별자, Reference ID, 성공 시각, 사용자 범위 |

공통 타입의 실제 구현은 `src/types/`에서 관리하며 본 문서의 목표 계약과 일치해야 한다. Pose/Landmark/Composition 데이터는 `pose.ts`, Reference 계약은 `reference.ts`, 비교 결과와 안내는 `matching.ts`, 촬영 모드와 결과는 `capture.ts`에 둔다. 기존 `pose.ts`의 비교·촬영 타입 import는 호환성을 위해 재내보내기로 유지한다. 실시간 일치 판정에 0~100 점수를 강제하지 않는다. **진단용 품질 점수**는 `PostCaptureDiagnosis`의 별도 출력으로 둘 수 있다.

목록·저장 관련 논리 계약의 명칭·필드는 물리적 타입 구현 예시이며 `ReferenceData`, `ReferenceSelection`, `MatchSnapshot`, `CaptureResult`의 의미를 유지한다. 공개 카탈로그 ID와 기존 기본 제공/기기/계정 식별자는 안정적으로 연결하되 권한 상태를 분석 캐시로 대체하지 않는다.

촬영 세션의 순수 상태 전이는 `idle → ready → review`다. 선택과 재촬영은 새 촬영 시도 ID를 발급한다. 촬영이 시작될 때의 시도 ID와 현재 Reference ID·모드와 활성 얼굴 비교 설정이 맞는 결과만 받아 판정 데이터를 복사한다. 재촬영은 선택·모드·비교 설정을 유지하고, 완료 또는 Reference 변경은 이전 결과를 폐기한다. 선택·촬영 시각은 Unix epoch 밀리초다.

## 8. 실시간 분석 및 Guidance 파이프라인

Reference 선택·검증이 성공한 뒤에만 실시간 카메라 파이프라인을 구동한다. Library의 정적 Reference 분석은 카메라 스트림 없이 수행한다.

```mermaid
flowchart TB
    REF["Reference Image"] --> RV["공통 유효성 검증 / ReferenceSelection"]
    CAM["Camera Frame"] --> POSE["Pose Landmarker / 신체 분석·인물 수"]
    CAM --> FACE["Face Landmarker / 활성 얼굴 축·눈"]
    RV --> FIT["원본 좌표 / 3:4 화면 정렬"]
    POSE --> FIT
    FACE --> FIT
    FIT --> PM["Pose Matcher 또는 Face 방향 비교"]
    FIT --> CM["신체 또는 얼굴 Composition Matcher"]
    FIT --> ORI["보조 몸통·3D / 촬영 품질"]
    PM --> POLICY["모드와 설정의 필수 비교"]
    PM --> PARTS["부위별 참고 결과"]
    CM --> POLICY
    ORI -.-> GEN["Guidance Engine"]
    POLICY --> GEN
    GEN -->|"주 후보 및 관련 대체 후보"| ONE["One Cue Controller / 보정 추세"]
    ONE --> GEOMETRY["Correction Geometry"]
    PARTS --> OUTPUT["스켈레톤·보정 SVG"]
    GEOMETRY --> OUTPUT
    ONE --> VOICE["선택 행동 문구·음성"]
    POLICY --> AUTO["Auto Shoot / 안정성·유지·카운트다운"]
    AUTO --> CAP["고정 후보에서 필수 조건·눈 재검사"]
    MANUAL["수동 셔터"] --> CAP
    CAP --> REVIEW["JPEG + MatchSnapshot → Review"]
```

### 8.1 Pose Matching

- 신체 일치/자동 촬영 허용값은 팔꿈치·무릎 19°/20°, 위팔·허벅지 방향 18°/21°, 아래팔·종아리 방향 25°/29°다. 단일 팔다리에서는 모든 세그먼트 방향에 18°/21°를 적용한다. 고관절각 차이 30° 이상은 가이드와 Review의 참고 항목이다. 포즈 모드의 부분 레퍼런스에서 고관절각에만 쓰이는 특징점은 필수 검출 및 움직임 비교에서 제외한다. 구도 모드는 두 단계 모두 왼쪽·오른쪽 경계에 각각 화면 너비 6%, 위·아래 경계에 각각 화면 높이 5.5%를 허용한다. 단일 팔다리는 화면 높이 기준으로 정규화한 세그먼트 길이 합의 차이도 4.5% 이하여야 한다.

- 2D 관절각과 Segment 방향으로 각 부위 오차를 구하고 가시성·신뢰도·허용치를 적용한다.
- 분석에 필요한 데이터를 확보하기 어렵다면 인물 미검출, 미리보기 밖 관절, 낮은 관절 신뢰도, 관절 기하 문제를 구분해 화면에 조정 방법을 표시한다.
- 화면상 인물 중심 및 크기와 독립적으로 자세를 비교한다.
- 각도는 원본 프레임의 픽셀 공간에서 계산한다. 등록과 실시간 분석은 투영 길이의 공통 하한(2px와 짧은 변의 0.5% 중 큰 값)을 적용한다. 필수 방향 계산에 실패한 프레임은 분석 불가로 처리한다. 자동 촬영 안정성에는 비교 세그먼트의 방향 변화 18° 한도를 추가한다. 가이드의 좌우 반전은 영상과 화면 기준 안내에 반영한다.
- Body-centric 3D 비교는 MediaPipe world landmarks를 해부학적 신체 좌표계로 변환해 상대 방향을 해석한다. 단안 깊이값은 절대 거리나 발 앞뒤의 확정 근거로 사용하지 않는다.
- 3D는 **실시간 보조 안내와 참고 진단**에 사용한다. World Landmark에서 팔꿈치·무릎·고관절 각도와 부호 있는 오차(초기 18°), 몸통 좌표계에서 부위별 세그먼트 방향 오차(24°)를 계산한다. 안정적인 몸통 길이가 있으면 골반 중심을 기준으로 정규화한 카메라 Z 오차도 보존한다. 값이 클수록 카메라에서 먼 방향으로 추정한다. 레퍼런스에서 기하를 만족한 항목을 목표로 고정하며 관절각, 세그먼트 방향, 상대 깊이별로 비교 수·분석 불가·범위 제외를 보존한다. 각도 불일치는 일부만 비교된 경우에도 보존하고, 상대 깊이는 비교 범위와 오차만 기록한다. Review는 참고 각도 판정, 유형별 비교 개수와 주요 편차를 제공한다. 실시간 후보는 2D 및 활성 비교 일치, 유효한 몸통 축, 몸통 회전 차이 12° 이하, 부위와 기준점의 가시성·존재 신뢰도 0.65 이상을 요구한다. 골반 기준 깊이 오차 0.22 몸통 길이와 인접 세그먼트 Z 오차 0.10 몸통 길이의 부호가 일치해야 하며, 해당 3D 관절각 또는 Body-local 방향도 오차를 뒷받침해야 한다. 이 수치는 모바일 실측 전에 적용한 초기 보수적 기준이다.
- 몸통 회전은 World Landmark의 어깨·골반, 상체 기울기는 어깨 중심과 골반 중심, 어깨 기울기는 양쪽 어깨를 사용한다. 18°·7°·8°를 초기 기준으로 적용한다. 각 축의 목표값·현재값·부호 있는 오차·허용치·근거·상태를 제공하고 일부 축만 독립적으로 비교할 수 있다. 보조 신호의 조건부 필수 판정은 여러 기기의 오차·자동 촬영 취소율 검증 이후 별도 정책으로 검토한다.

### 8.2 Composition Matching

- 레퍼런스 프레임과 현재 영상 프레임의 표시 비율 및 Crop을 정렬한다.
- Body와 Hybrid는 신체 구도를 사용한다. 구도 판정에 적용하는 기존 경계 규칙은 유지한다. 거리 안내는 포즈가 맞고 회전 차이가 확인되지 않을 때, 상자 너비·높이와 비교 가능한 어깨·골반·몸통 또는 팔다리 길이가 일관된 규모 변화를 보일 때만 구체화한다. 단일 팔다리는 두 세그먼트 길이, Face-only는 방향이 맞을 때 눈 사이 거리와 얼굴 너비·높이를 비교한다. 거리 근거가 부족하면 프레이밍 또는 자세를 안내한다.
- 포즈 전용 모드는 Composition 조건을 촬영 필수 판정에 사용하지 않는다.
- 목표 사진은 3:4 가이드 프레임에 전체가 보이도록 맞추고, 카메라 영상과 현재 랜드마크에는 같은 중앙 크롭을 적용한다. 포즈 모드의 목표 스켈레톤은 검출된 인물의 위치와 크기에 맞춰 이동한다.

### 8.3 Match Policy와 Orientation Quality

- `MatchPolicy`가 각 부위의 허용 오차, 가시성, **hard-match** 조건과 Review의 `일치/대체로 일치/보정 필요/분석 불가` 기준을 중앙 관리한다.
- 촬영 중 `hardMatched` 여부를 스냅샷에 기록해 Review에서도 동일한 의미의 `일치`를 사용한다.
- 얼굴의 Yaw와 Pitch는 롤을 제거한 픽셀 공간의 비율이며 Roll은 눈 기준선의 각도다. 일치/자동 촬영 허용값은 Yaw 0.085/0.095, Pitch 0.10/0.11, Roll 13°/15°다. 얼굴 움직임 안정성은 별도의 기존 한도인 Yaw 0.030, Pitch 0.0375, Roll 4.25°를 사용한다. 비교할 축마다 목표·현재·부호 있는 오차·허용값·상태를 계산한다.
- 레퍼런스에서 확보한 축이 현재 화면/JPEG 안에서 읽혀야 필수 조건을 통과한다. Hybrid에서는 얼굴과 Pose의 피사체 대응도 확인한다. 전신 프레임에서는 단일 피사체 Pose를 기준으로 작은 얼굴의 재검출 영역을 정한다. 화면 미러는 좌우 안내와 오버레이에 적용한다.
- 얼굴 축과 눈 상태는 필요한 특징점을 독립적으로 검사한다. 치우친 코·압축된 얼굴 폭·이탈한 이마/턱과 불안정한 눈 안쪽 경계는 해당 측정에서만 제외한다. 얼굴 기하 초기값은 프레임 최소 64px, 얼굴 너비·높이 28px·32px, 두 눈 바깥 끝 간격 18px이다. 눈 비교는 간격 35px 이상 및 신뢰 가능한 눈 특징점을 사용한다. 양쪽 Blink 점수 각각 0.35 이하 또는 0.66 이상일 때 뜸 또는 감음을 채택한다. 가림 탐지는 MediaPipe 검출과 측정 가능한 특징점에 의존한다.

### 8.4 Guidance Engine과 One Cue

- `GuidanceEngine`은 분석 차단, 구도, 자세, 활성 얼굴·눈, 몸통·어깨, 3D 순으로 한 단계의 후보를 제공한다. 포즈 모드는 필수 부위의 프레이밍만 확인한다. 구도 모드는 촬영 대상의 화면 좌우 이동과 촬영자의 거리·카메라 각도 조정을 구분하고, 위치·크기 근거가 충분하면 구도 안내가 앞선다. 일반 프레이밍만 가능한 경우에는 현재 불일치의 원인이 될 수 있는 구체적인 자세·몸통·얼굴 보정이 앞설 수 있다. 미러는 화면 좌우 지시에만 적용한다.
- 자세 안내는 2D 매칭에서 계산한 부호 있는 각도와 정규화한 세그먼트 방향을 재사용한다. 팔꿈치·무릎의 굽힘·폄이 관련 세그먼트 이동에 우선한다. 방향 신뢰도가 낮으면 일반 보정 안내를 사용한다. 몸통과 3D는 필수 보정이 끝난 뒤의 보조 안내다. 유효 축마다 허용 오차로 정규화한 오차를 비교하여 방향 행동 한 가지를 제안한다. 같은 눈 문제를 700ms 이상 관측하면 눈 보정을 안내하고 새 카운트다운을 막거나 진행 중인 카운트다운을 취소한다. 현재 윙크에는 목표가 요구하는 양쪽 눈 상태를 안내한다.
- 화면 One Cue는 일반 480ms, 정반대 방향 900ms, 검출 차단 200ms, 연속 인물 미검출 1,100ms의 지속 조건을 사용한다. 비슷한 유효 후보는 현재 안내를 유지하고 우선순위 전환에 최소 1,400ms를 적용한다. 사용자 출력에는 현재 유효한 행동만 표시한다. 해제된 보정 행동의 음성도 중단한다. 깊이 안내는 초기 안정화와 활성 보정 중의 연속 관측을 구분한다. 관측이 끊기면 다시 안정화한다. 추론 중단이나 500ms 이상 프레임 공백은 안내를 초기화한다.
- 음성은 일반 2,200ms 간격과 동일 안내 6,500ms 반복 기준으로 제어하며 재생 완료 시 최신 유효 안내 하나만 확인한다. 촬영 예고·취소 및 검출 차단은 일반 음성을 중단할 수 있다. 촬영 안내는 기존 Auto Shoot의 안정성 및 카운트다운에 반응하며 촬영 판정이나 타이밍을 결정하지 않는다. 안내 비활성화, 촬영, 탭 숨김 및 Camera 이탈 시 음성과 타이머를 정리한다.
- `GuidanceAction`은 행동 주체, 종류, 방향, 해부학적 대상, 보조 여부, 근거 및 문구를 함께 전달한다. `OneCueController`가 선택한 행동은 SVG·텍스트·음성에 동일하게 전달된다. 목표 Skeleton·얼굴 축·Composition Frame은 유지하고, 활성 SVG는 최신 3:4 좌표를 화면 좌표로 한 번 반전해 표시한다. 화면 반전은 카메라 Z의 보정 부호에 영향을 주지 않는다. SVG는 Canvas 셔터·JPEG 경로와 분리한다.

- One Cue는 같은 행동의 의미와 음성 식별자를 유지하며, 최신 Pose 또는 Face 추론 시각이 담긴 관측으로 화면 값을 갱신한다. 정량 오차는 항목별 허용치로 나누고 최대 16개를 보관한다. 초기 진행 설정은 1,200ms 관측창, 최소 600ms와 고유 관측 4개, 추세 변화량 0.18이며 목표 근접 상태는 1.22에서 진입하고 1.32에서 해제한다. 짧은 노이즈는 구간 양끝의 중앙값으로 억제한다. 2,600ms의 정체 또는 지속적인 오차 증가 이후에는 관련 후보만 최소 3,500ms 간격으로 최대 두 번 선택한다. 동일한 문제가 유지되는 동안 최근에 시도한 행동으로 반복 전환하지 않는다. 이 값은 안내의 초기 설정값이다.
- 얼굴 보정 SVG는 선택된 축만 능동적으로 강조한다. Yaw와 Pitch의 현재 실선과 목표 점선은 같은 얼굴 위치·크기를 쓰고 현재 Roll에 맞춰 정렬된다. 비율 기반 추정값을 제한된 곡선 변위로 변환한다. Roll에서는 눈 기준선 방향을 같은 눈 중심과 길이로 비교한다. 시각 표현에는 비교 각도나 이동 거리를 표시하지 않는다. 보정 추세는 화면 표시를 바꾸고, 같은 행동의 음성 반복이나 촬영 판정에 관여하지 않는다. 검출 손실, 관측 만료, 설정·카메라·미러·크기 변경, 일시정지, 카운트다운과 촬영에서는 진행 상태를 초기화한다.

- `readPoseComparison`은 부위별로 유효한 관절각과 세그먼트 결과를 반환한다. 누락된 필수 부위는 종합 판정에서 분석 불가로 유지한다. `PoseSkeleton`은 부위 측정만 읽고 관절각은 점, 세그먼트 방향은 선에 대응한다. 범위 밖은 생략하며, 비교 불가는 중립색 점선, 비교하지 않는 연결은 가는 중립색 선으로 표시한다.
- 선택된 시각 행동에는 부호 있는 2D 관절 회전 또는 원본 픽셀 공간의 목표 단위 벡터를 전달한다. SVG는 사용자의 현재 관절 위치와 세그먼트 길이로 국소 목표를 계산한다. 방향 생성은 측정 신뢰도 0.50 이상을 사용하고 위치 표시는 매칭의 부위별 가시성 기준을 재사용한다. 회전 면이 모호하거나 일부 위치만 유효하면 강조 표시로 낮춘다. 표시 각도는 영상에 투영된 2D 값이다.
- 서로 다른 우선순위의 대체 후보에는 관련 주 행동의 식별자를 전달한다. One Cue는 기존 정체 조건과 전환 횟수를 사용하고, 대체 행동으로 개선되지 않으면 현재 주 후보를 다시 선택한다. 필수 실패 시 보조 행동을 해제한다.
- 부위별 신뢰도와 상대 Z 근거가 일치하면 현재 몸통 기저로 변환한 3D 단위 벡터를 전달한다. SVG는 실제 현재 팔다리 선을 기준으로 개념적 방향을 그리고, 방향 근거가 부족하면 앞뒤 기호를 사용한다. 깊이 시작은 기존 650ms와 0.075 몸통 길이 변동 제한을 사용한다. 활성 상태는 연속 관측 간 변화에 같은 폭을 적용하며 방향, 신뢰도, 필수 조건이 무효화되면 종료한다. 얼굴 Yaw·Pitch는 방향이 있는 눈축에 곡선과 화살표를 정렬하고, 반전된 눈의 순서를 조정해 좌표계를 유지한다.

### 8.5 수동 촬영과 Auto Shoot

- 수동 촬영은 사용자의 입력으로 가능하다.
- Auto Shoot는 모드별 required-match, 신뢰도 및 인물 움직임, 유지 시간·카운트다운을 확인한다. Body는 기존 신체 판정, Hybrid는 신체 및 활성 얼굴 방향, Face-only는 얼굴 방향을 확인한다. 구도 모드에서는 해당 유형의 구도를 추가한다. 몸통 및 3D는 보조 결과다.
- Reference 변경·Library 복귀, 가이드 일시정지, 탭 숨김, Review 진입, 촬영 중복 등의 경우 대기 중인 자동 촬영을 취소한다.
- Auto Shoot의 수치(유지 시간·간격·속도)는 중앙 설정/정책으로 다루고 실기기에서 보정한다.
- 자동 촬영은 카메라 진입과 재촬영으로 시작하는 새 촬영 시도에서 기본으로 켜진다. 카메라 조작 중 자동 촬영 설정은 상단 버튼에서 제어한다. 촬영 모드·얼굴 비교·카메라 방향을 바꾸면 진행을 초기화하고 새 분석으로 확인한다. 시각 가이드를 일시 정지한 동안에는 자동 촬영도 대기하며 재개 시 처음부터 확인한다. 미러는 미리보기와 화면 기준 안내에 적용한다. 모드별 필수 조건이 자동 촬영 허용 범위 안에서 1초 동안 유지되면 2초 카운트다운을 시작한다. 진행은 서로 다른 최신 프레임으로 확인한다. 두 모드에서 신체 관절의 중앙 이동량이나 얼굴의 눈 중심 이동량을 분리한다. 공통 이동은 인물 또는 얼굴 크기 대비 포즈 모드에서 8%, 포즈·구도 모드에서 6%까지 허용한다. 남은 움직임을 구간 시작과 직전 프레임에 비교한다. 포즈·구도 모드는 보정 전 원본 좌표로 별도 구도 판정을 적용한다.
- 작은 움직임이나 측정 오차가 각 촬영 허용 한도의 1.2배 이내면 최대 250ms 동안 진행을 멈춘다. 촬영 가능 상태로 돌아온 뒤 유예 시간을 빼고 이어서 센다. 필수 부위 소실, 복수 인물, 500ms 이상 프레임 공백 및 스트림 종료는 유예 없이 취소한다. 유예 기준은 초기 설정이며 실기기에서 조정한다.
- Face-only 안정성의 초기 상한은 얼굴 영역 대각선 대비 중심·특징점 이동 4%, 눈 간격 변화 5%, 각 축 허용 오차 대비 방향 변화 50%다. Hybrid는 신체 이동과 활성 얼굴 축의 변화량을 검사한다. 얼굴을 다시 관측하기 전에도 신체의 작은 이탈은 진행 시간에서 제외한다.
- 카운트다운 뒤 최대 800ms 동안 고정한 원본 후보에서 자동 촬영 허용값, 움직임, 활성 눈 목표와 피사체를 재검증한다. 일치 후보는 즉시 저장한다. 첫 유효한 허용 후보부터 400ms 동안 일치 후보를 우선하며, 이후도 최신 프레임이 모든 촬영 조건을 충족할 때만 저장한다. 허용 기준으로 저장한 경우 MatchSnapshot의 선택 필드 `captureMatch`에 `acceptable`을 기록한다. Review의 ‘대체로 일치’ 표시는 이 값을 읽고 부위별 판정은 실제 저장된 프레임의 일치 결과를 사용한다.

## 9. Reference 검증 및 데이터 관리

### 9.1 레퍼런스 선택과 등록

```mermaid
flowchart TD
    B["공개 레퍼런스"] --> R["Reference Resolver"]
    S["저장된 레퍼런스"] --> R
    M["내 사진"] --> R
    R --> A{"원본 존재·현재 접근 권한"}
    A -->|실패| E["Library 유지 / 오류 안내"]
    A -->|성공| V["공통 이미지 분석·검증"]
    V --> P["Pose 및 Face Landmarker"]
    P --> T{"피사체 수·대응 / 신체·얼굴 유효성"}
    T -->|실패| E
    T -->|Body / Hybrid / Face-only| D["ReferenceData / ReferenceSelection"]
    D --> C["Capture Session → Camera"]
```

- `ReferenceResolver`는 출처별 이미지 및 안정적인 식별자를 취득하고 접근 권한을 확인한다. `PublicReferenceRepository`는 기본 제공·공개 항목을, `SavedReferenceRepository`는 등록·저장·이용 관계를 합친 목록을 제공한다. `PhotoRepository`는 본인 촬영 사진을 제공한다.
- 등록 절차: 파일 형식·크기·해상도 검사 → JPEG 정규화 → 두 이미지 분석기로 인물·얼굴 수 검사 → 피사체 대응 및 신체·얼굴 기하 검증 → 비교 범위 확정 → 공통 ReferenceData 생성 → 회원 계정 또는 비회원 기기에 저장. 검증·저장 실패는 이유와 재시도를 제공한다.
- 기본 레퍼런스는 선택 시 이미지 모드로 분석한다. SDK와 일치하는 WASM은 같은 출처의 `/mediapipe/`에서 제공하고 이미지·모델은 정적 자산으로 제공한다. Reference ID와 분석 버전으로 캐시하고 모델·스키마 버전이 바뀌면 재분석 또는 무효화한다. 기본 제공 사진과 모델은 프로토타입 자산을 재사용할 수 있다.

촬영 중 포즈, 구도, 스켈레톤, 안내와 자동 촬영은 레퍼런스에서 확정한 범위를 공유한다. 각도는 원본의 픽셀 종횡비로 계산하고 비교 관절의 프레임 포함 여부는 미리보기와 JPEG에 공통인 3:4 크롭으로 확인한다. 구도는 양쪽 영상에서 동일 관절을 사용한다. 셔터 프레임의 필수 관절을 읽을 수 없으면 자동 촬영을 취소한다. 몸통 방향과 3D는 입력 조건을 충족할 때 보조로 계산한다.

```mermaid
classDiagram
    ReferenceSelection --> ReferenceData : selects
    ReferenceSelection --> FaceComparisonSettings : configures
    ReferenceData --> ReferenceScope : body coverage
    ReferenceData --> FaceSample : direction, eyes, region
    FrameAnalysis --> FaceSample : live / frozen sample
    MatchSnapshot --> FaceComparisonSettings : frozen settings
    MatchSnapshot --> FaceAxisComparison : target, current, error, status
    CaptureResult --> MatchSnapshot : Review result
```

- `ReferenceData.kind`가 비교 유형을 결정한다. 기존 저장 데이터에는 종류가 없을 수 있어 신체 경로를 사용한다. `ReferenceScope`는 신체의 full/partial/single-limb 범위를 나타낸다. 얼굴 방향·눈 목표와 최소 가이드 좌표만 로컬 분석 캐시에 남긴다.
- 신체 추론은 약 100ms, 활성 얼굴 추론은 약 180ms 간격을 목표로 한다. Face-only는 약 400ms마다 추가 인물 여부를 Pose로 확인하며 셔터 후보에서는 다시 확인한다. 얼굴 관측은 추론 시각 기준 250ms까지만 재사용하며 카운트다운은 새로운 얼굴 관측에서 진행한다. 이 값은 초기값이며 실기기 측정이 필요하다.

### 9.2 영속화 및 접근 경계

- Supabase Auth는 계정과 소유권을 식별하고, PostgreSQL은 이미지 메타데이터와 Reference·저장/이용 관계를 관리한다. `capture-photos` 및 `personal-references`는 각각 촬영·등록 JPEG를 저장하는 비공개 버킷이다. 사진첩은 인증된 다운로드를 사용하고 촬영 판정은 Review 세션에 유지한다.
- 비회원의 등록 이미지·관계·분석 캐시는 IndexedDB에 보관한다. 회원의 직접 등록은 계정에 자동 저장하고 계정 이미지 분석은 열어 본 기기에서 수행한다. 인증 변경 시 이전 계정의 비동기 요청과 Blob·캐시를 격리한다.
- `ReferencePublication`은 명시적 게시·철회에 대한 소유권 및 공개 권한 확인을 담당한다. 공개 조회는 서버/DB에서 현재 상태와 불변 원본 식별자를 검증하며, 원본 버킷 전체 공개나 영구 접근 URL을 사용하지 않는다. 저장·이용은 원본 복제가 아닌 관계로 관리한다. 철회·삭제·실패·동시성 및 RLS 세부 정책은 [DATABASE.md](DATABASE.md)를 따른다.
- 실시간 카메라 스트림은 명시적인 저장·전송을 제외하면 클라우드에 올리지 않는다.

## 10. 촬영 후 진단(Post-Capture Diagnosis)

- `CaptureController`는 셔터를 누를 때 영상 프레임을 복사한다. 같은 원본 프레임을 추론해 `MatchSnapshot`을 고정하고, 미리보기와 같은 3:4 중앙 크롭으로 JPEG를 만들고 원본 카메라 영상의 좌우 방향을 유지한다. 미러 설정은 영상 미리보기와 가이드에 적용하며, Review와 기기 다운로드·계정 저장은 같은 JPEG를 사용한다. 추론기가 준비되지 않았거나 필수 관절을 읽을 수 없으면 사진을 남기고 해당 판정을 분석 불가로 기록한다. Review로 이동해도 촬영 Blob과 Reference 컨텍스트는 촬영 세션에 유지한다.
- `PostCaptureDiagnosis`는 스냅샷의 부호 있는 2D·몸통·얼굴 오차, 프레이밍, 눈 상태와 선명도를 평가한다. 누락된 필수 분석을 먼저 확인하고, 그 외 필수 보정은 허용 오차로 정규화해 한 가지를 선택한다. 실시간 안내의 방향 및 문구를 재사용하고 3D는 참고 항목으로 표시한다.
- 눈 상태는 충분히 크게 보이는 피사체에 한해 [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker?tab=Web)로 촬영 원본 한 프레임을 검사한다. 모델이 준비되지 않거나 얼굴·눈 신호가 불확실하면 분석 불가로 표시한다. 스냅샷에는 유형·비교 설정·축별 측정·눈 목표와 판정을 남긴다. 눈을 감는 목표와 일치하면 품질 실패로 안내하지 않는다.
- 선명도는 실제 촬영 이미지의 인물 영역에서 명암 경계 변화를 측정한 추정치다. 영역이 작거나 대비가 부족하면 판정을 보류한다.
- 출력은 일치, 대체로 일치, 보정 필요, 분석 불가, 비교 제외, 비교 해제와 주된 재촬영 권고를 포함한다.
- **실시간 hard-match**와 **Review의 참고 점수**를 동일한 계산으로 오해하지 않는다.
- 촬영 사진의 기기 다운로드는 클라이언트에서, 개인 사진첩 저장과 레퍼런스 공개는 별도의 인증·저장·공개 정책을 통해 처리한다.

## 11. 좌표계·성능·안정성

- Reference와 Live Pose는 미러링·표시 크롭 전 원본 프레임의 왼쪽 위를 원점으로 사용한다. x/y는 각각 원본 너비·높이로 정규화한다. 인물 경계와 여백은 같은 기준으로 CompositionData에 기록한다.
- 가이드 프레임에 맞춘 크롭과 미리보기 좌우 반전은 표시 단계에서 적용한다. 랜드마크 인덱스의 해부학적 좌우 의미를 유지한다.
- 영상이 실제로 바뀐 경우에만 재추론하는 등 불필요한 반복 계산을 제한한다.
- 실시간 2D 가이드의 기준 분석 주기는 카메라가 준비된 뒤 최대 초당 10프레임이다. 탭을 숨기면 루프를 일시 정지하고, 카메라를 떠나면 추론기와 프레임 콜백을 해제한다.
- Pose는 최대 두 인물을 검사한다. Face-only의 보조 신체 검사는 400ms 간격이다. 얼굴은 180ms마다 관측하고 유효 시간은 250ms, 프레임 공백 기준은 500ms로 유지한다. 포즈·얼굴 관측의 출처 시각과 기하를 구분하며 셔터 고정 분석은 실시간 관측으로 재사용하지 않는다. 얼굴 모델은 오류 시 350ms 간격 재초기화를 최대 두 번 요청하고, 지속 오류는 사용자 재시도로 복구한다. 모바일 FPS·발열·배터리 영향은 기기에서 검증한다.
- `detectForVideo`와 같은 동기 처리로 메인 스레드가 길게 차단되는지 검증하고, 필요 시 추론 분리 또는 작업 스케줄을 개선한다.
- `visibilitychange`, 카메라 권한 거부, Library/Review 이동, 장치 교체와 미완료 비동기 카메라 요청을 안전하게 처리한다.
- 브라우저 API는 Client Component 및 클라이언트 전용 모듈에서만 호출한다.

## 12. 문서·코드 변경 관리

- 공통 타입, Match Policy, 상태 전이, RLS/Storage 경계를 변경하는 PR은 관련 문서를 함께 업데이트한다.
- 프로토타입의 **순수 계산 로직과 회귀 테스트 케이스**는 재사용하되, `app.js`의 직접 DOM 접근/전역 상태/이벤트 바인딩은 React 컴포넌트·훅으로 재구성한다.
- `PROTOTYPE_INTEGRATION.md`는 원본과 이식 방향을 연결하는 개발 참고 문서이고, 본 문서는 **최종 설계 기준**이다.
- GitHub Issues/Projects가 작업 상태의 기준이며, 이 문서에 개발 단계나 담당자 현황을 중복 기재하지 않는다.

## 관련 문서

- [제품 요구사항](PROJECT.md)
- [DB 및 접근 정책](DATABASE.md)
- [프로토타입 구조·이식 가이드](PROTOTYPE_INTEGRATION.md)
- [공통 개발·협업 규칙](../AGENTS.md)
- [전체 테스트 계획](TEST_PLAN.md)
- [개발 환경 및 실행 안내](../README.md)

부분 신체와 전신의 구도 비교는 Reference에서 고정한 주요 관절을 기준으로 한다. 전신에서는 신뢰할 수 있는 머리 위쪽과 발 아래쪽의 경계점도 채택하고 머리·발 잘림 안전 게이트를 별도로 유지한다.
