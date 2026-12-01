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

HCI/PD/DM은 물리적 서버 구분이 아니라 책임 구분이다. PD 중 인체 추론과 촬영은 브라우저에서 수행하고, 인증·공개 상태 및 소유권 검증은 서버/DB 권한 경계에서 수행한다.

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

위 디렉터리는 목표 설계이며 신규 파일명은 책임을 설명하는 예시다. 구현된 파일 목록은 실제 저장소를 기준으로 한다. 빈 디렉터리는 `.gitkeep`으로 추적한다. 기능 모듈과 공통 타입의 빈 파일은 구현 위치를 확보하기 위한 스캐폴드이며, 파일 존재가 기능 완성을 의미하지 않는다.


**라우팅과 상태의 소유권**

- `/`는 공개 레퍼런스·저장된 레퍼런스·내 사진의 Reference Library다. Reference 미리보기·선택 자체가 카메라 접근을 요구하지 않는다.
- 사용자가 Reference를 선택하면 `ReferenceSelection`을 검증/활성화하고 `/camera`로 이동한다. 카메라 권한은 **CameraView가 진입한 뒤** 요청한다. 분석·검증 실패 시에는 이동하지 않는다.
- `/camera`는 공통 촬영 세션의 `ready` 상태와 검증된 `ReferenceSelection`을 사용한다. 선택이 없으면 `/`로 돌아간다.
- Library와 Camera는 메모리의 React Context로 세션을 공유한다. Library 복귀 시 활성 선택을 초기화하고, Camera 이탈 시 연결된 스트림과 뒤늦게 반환되는 스트림의 트랙을 종료한다.
- `/review`는 세션의 `CaptureResult`와 해당 Reference에 의존한다. 화면 전환 중 Blob/메타데이터를 유지하고, 새로고침으로 세션이 소실되었을 경우 Library로 안전하게 복귀한다.
- `features/session/capture-session.ts`는 활성 Reference·촬영 모드·촬영 결과를 라우트 사이에서 일시 유지하는 책임을 갖는다. 선택 정보는 React Context 또는 세션 저장소로 전달한다. **IndexedDB에 보관한 Reference 목록·미리보기 캐시가 곧 활성 선택을 뜻하지는 않는다.**
- 내 사진 탭은 기존 Gallery의 조회·저장·삭제·인증 UI 및 Repository를 재사용한다. Gallery 자체는 촬영 세션과 독립적이다. 기존 `/gallery` 경로는 내 사진 탭으로 연결하는 호환 경로를 권장한다.
- 기존 `/share/[token]`, `/api/share/[token]` 및 토큰 발급·철회 기능은 최종 설계에서 제거한다. 공개 이미지 접근은 현재 공개 상태에 근거하고 과거 공유 토큰을 권한으로 사용하지 않는다.
- `/login`은 Supabase Auth의 이메일·비밀번호 로그인과 현재 브라우저의 로그아웃을 제공한다. 브라우저 세션은 계정 표시와 사진첩 진입 안내에 사용한다. 비공개 사진 접근 권한은 Supabase RLS와 Storage 정책에서 검증한다.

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

### 6.1 촬영 성공과 이용 이력

```mermaid
sequenceDiagram
    participant C as Capture Controller
    participant S as Capture Session
    participant R as Review
    participant H as Reference Usage Manager
    participant P as Persistence Repository
    C->>S: CaptureResult + attemptId
    alt 현재 ready 시도와 Reference·모드 일치, 최초 결과 수락
        S->>R: review 상태 및 확정 결과
        S-->>H: 촬영 성공 이벤트 (Reference ID, 성공 시각, 시도 식별)
        H->>P: 사용자 범위 고정, 저장/이용 관계 upsert
        P-->>H: 저장 성공 또는 실패
    else 실패·취소·중복·이전 시도
        Note over S,H: 이력 기록하지 않음
    end
```

- 수동·자동 촬영 공통으로 정상 JPEG 생성 및 세션 결과 수락(ready → review)이 성공 기준이다. 매칭 등급과 별개이며 Review 저장/다운로드/재촬영 버튼이나 컴포넌트 마운트 횟수에 의존하지 않는다.
- 순수 세션 reducer 안에서 DB/IndexedDB 작업을 실행하지 않는다. 성공 전이에 대응하는 단일 효과 경계에서 이력 기록을 요청한다. 중복 이벤트에도 동일 Reference 관계가 한 번만 표시되도록 멱등 처리한다.
- 인증 범위는 작업 시작 시 확정하고 늦게 반환된 작업을 다른 계정으로 귀속하지 않는다. 접근 불가능한 공개 Reference에 대한 신규 관계는 거부한다.
- 실패한 이력 기록은 촬영 결과 자체를 무효화하지 않는다. 구체적 재시도/오프라인 큐 및 진행 중 공개 철회 정책은 PROJECT.md 10절의 별도 승인 대상이다.

## 7. 공통 데이터 계약

| 계약 | 핵심 필드/책임 |
|---|---|
| `Landmark` | x/y, 선택적 z·visibility·presence, 해부학적 좌우 의미 |
| `PoseData` | 원본 프레임 픽셀 크기, 이미지 랜드마크, 선택적 world landmarks |
| `ReferenceData` | Reference ID, PoseData, CompositionData, 분석 버전 |
| `ReferenceSelection` | 사용자가 명시적으로 선택한 검증된 Reference 데이터, 촬영 모드, 선택 시각 |
| `CompositionData` | 인물 Bounding Box·중심·크기·프레임 기준·여백 |
| `PoseMatchResult` | 관절·Segment별 2D 오차, 검출 가능 여부, hard-match 판정, 3D 보조 비교 |
| `CompositionMatchResult` | 경계·중심·크기별 오차, 허용치 및 판정 |
| `OrientationResult` | 몸통·머리 방향, 얼굴/눈 신뢰도, 촬영 품질 게이트 |
| `MatchSnapshot` | 촬영 시각·Reference ID·모드·전체 판정·Pose와 선택적 Composition/Orientation 판정. 분석 불가와 불일치를 구분 |
| `GuidanceAction` | actor, phase, cueKey, text, priority, 심각도 및 안정화 상태 |
| `CaptureResult` | 촬영 Blob과 MatchSnapshot. Review 진단은 이후 스냅샷에서 계산 |
| `ReferenceCatalogEntry` (신규 논리 계약) | 안정적인 Reference ID, 이미지 식별자/기본 제공 키, 표시 정보, 출처 및 공개 상태. 접근 가능한 목록만 반환 |
| `ImageAsset` (신규 논리 계약) | 원본의 안정적인 식별자, 소유자, 저장 위치, 촬영/등록 출처 |
| `SavedReferenceRelation` (신규 논리 계약) | 사용자 범위 + Reference ID, 직접 저장 시각, 마지막 이용 시각 |
| `ReferenceUsageEvent` (신규 논리 계약) | 확정된 촬영 시도 식별자, Reference ID, 성공 시각, 사용자 범위 |

타입 구현은 `src/types/`가 최종 기준이다. Pose/Landmark/Composition 데이터는 `pose.ts`, Reference 계약은 `reference.ts`, 비교 결과와 안내는 `matching.ts`, 촬영 모드와 결과는 `capture.ts`에 둔다. 기존 `pose.ts`의 비교·촬영 타입 import는 호환성을 위해 재내보내기로 유지한다. 실시간 일치 판정에 0~100 점수를 강제하지 않는다. **진단용 품질 점수**는 `PostCaptureDiagnosis`의 별도 출력으로 둘 수 있다.

신규 논리 계약의 명칭·필드는 물리적 타입 구현 예시이며 기존 `ReferenceData`, `ReferenceSelection`, `MatchSnapshot`, `CaptureResult`의 의미를 유지한다. 공개 카탈로그 ID와 기존 기본 제공/기기/계정 식별자는 안정적으로 연결하되 권한 상태를 분석 캐시로 대체하지 않는다.

촬영 세션의 순수 상태 전이는 `idle → ready → review`다. 선택과 재촬영은 새 촬영 시도 ID를 발급한다. 촬영이 시작될 때의 시도 ID와 현재 Reference ID·모드가 맞는 결과만 받아 판정 데이터를 복사한다. 재촬영은 선택과 모드를 유지하고, 완료 또는 Reference 변경은 이전 결과를 폐기한다. 선택·촬영 시각은 Unix epoch 밀리초다.

## 8. 실시간 분석 및 Guidance 파이프라인

Reference 선택·검증이 성공한 뒤에만 실시간 카메라 파이프라인을 구동한다. Library의 정적 Reference 분석은 카메라 스트림 없이 수행한다.

```mermaid
flowchart TB
    REF["Reference Image"] --> RV["Reference Validator / Pose + Composition 데이터"]
    CAM["Camera Frame"] --> POSE["Pose + 선택적 Face Landmarker"]
    RV --> NORMALIZE["좌표계·Mirror·가시성 정규화"]
    POSE --> NORMALIZE
    NORMALIZE --> PM["2D Joint Angle + Segment PoseMatcher"]
    NORMALIZE --> CM["CompositionMatcher"]
    NORMALIZE --> A3["Body-centric 3D Comparator: 보조"]
    NORMALIZE --> ORI["Orientation Quality"]
    PM --> POLICY["Match Policy / 모드별 조건 판정"]
    CM --> POLICY
    ORI --> POLICY
    A3 -. "보조 Guidance 신호" .-> GEN["Guidance Engine"]
    POLICY --> GEN
    GEN --> ONE["One Cue Controller"]
    ONE --> OUTPUT["Voice + Canvas"]
    POLICY --> CAP["Capture Controller: 유지·움직임·카운트다운"]
    ONE --> CAP
    CAP --> REVIEW["Review / Post-Capture Diagnosis"]
```

### 8.1 Pose Matching

- 2D 관절각과 Segment 방향으로 각 부위 오차를 구하고 가시성·신뢰도·허용치를 적용한다.
- 분석에 필요한 데이터를 확보하기 어렵다면 인물 미검출, 미리보기 밖 관절, 낮은 관절 신뢰도, 관절 기하 문제를 구분해 화면에 조정 방법을 표시한다.
- 화면상 인물 중심 및 크기와 독립적으로 자세를 비교한다.
- 각도는 원본 프레임 비율을 반영한 픽셀 공간에서 계산한다. 가이드의 좌우 반전은 영상과 오버레이에만 적용한다.
- Body-centric 3D 비교는 MediaPipe world landmarks를 해부학적 신체 좌표계로 변환해 상대 방향을 해석한다. 단안 깊이값은 절대 거리나 발 앞뒤의 확정 근거로 사용하지 않는다.
- 3D 신호는 **보조 판정·Guidance 후보**이며, 검증 가능한 2D hard-match를 단독으로 실패 처리하지 않는다.
- 촬영 결과에는 어깨·골반으로 정의한 신체 좌표계에서 팔다리 방향을 비교한 보조 결과를 기록한다. 몸통 방향은 월드 랜드마크, 고개 방향은 신뢰 가능한 코·귀 좌표를 사용한다. 실시간 화면의 방향 안내는 2D 매칭 및 자동 촬영 조건과 독립적이다.

### 8.2 Composition Matching

- 레퍼런스 프레임과 현재 영상 프레임의 표시 비율 및 Crop을 정렬한다.
- 인물의 좌·우·상·하 경계, 중심, 크기 및 프레이밍 오차를 측정한다.
- 포즈 전용 모드는 Composition 조건을 촬영 필수 판정에 사용하지 않는다.
- 목표 사진은 3:4 가이드 프레임에 전체가 보이도록 맞추고, 카메라 영상과 현재 랜드마크에는 같은 중앙 크롭을 적용한다. 포즈 모드의 목표 스켈레톤은 검출된 인물의 위치와 크기에 맞춰 이동한다.

### 8.3 Match Policy와 Orientation Quality

- `MatchPolicy`가 각 부위의 허용 오차, 가시성, **hard-match** 조건과 Review의 `일치/대체로 일치/보정 필요/분석 불가` 기준을 중앙 관리한다.
- 촬영 중 `hardMatched` 여부를 스냅샷에 기록해 Review에서도 동일한 의미의 `일치`를 사용한다.
- 방향 보정은 신뢰 가능한 몸통·얼굴 방향을 참고하며, 얼굴 모델이 없거나 신뢰도가 낮으면 Pose 기반 보조 판단으로 대체하거나 해당 항목을 보류한다.
- 신뢰할 수 없는 얼굴/눈 정보만으로 자동 촬영을 무조건 실패시키지 않는다.

### 8.4 Guidance Engine과 One Cue

아래 화면 안내 정책과 음성 보류 설명은 기준 커밋의 기존 설계 기록이다. 최종 음성 안내 요구사항 FR-13은 유지하며, 이번 라이브러리 개정으로 변경하지 않는다.

- 화면 안내는 **분석을 막는 문제 → 구도 → 자세 → 몸통·고개 방향** 순서로 행동 후보를 고른다. 포즈 모드에는 구도 교정을 제안하지 않으며, 구도 모드의 좌우 문구는 미리보기 반전을 반영한다.
- `OneCueController`는 최우선 후보가 300ms 유지되면 표시한다. 분석을 막는 문제는 200ms를 적용한다. 여전히 적용 가능한 안내는 최소 900ms 유지하고, 해결된 문제의 안내는 바로 지운다.
- 카운트다운, 추론 중단, 카메라 이탈, 탭 숨김이나 500ms 이상의 프레임 공백은 문구를 초기화한다. 화면용 One Cue는 매칭과 자동 촬영 판정에 입력되지 않는다. 음성 안내는 보류한다.
- SVG 오버레이는 **Target Skeleton과 Composition Frame**을 그리고, 판정 상태는 텍스트로 표시한다. Canvas 2D는 촬영 이미지 생성에 사용한다.

### 8.5 수동 촬영과 Auto Shoot

- 수동 촬영은 사용자의 입력으로 가능하다.
- Auto Shoot는 모드별 required-match, Orientation gate, 인물 움직임, 유지 시간·카운트다운을 함께 확인한다.
- Reference 변경·Library 복귀, 가이드 일시정지, 탭 숨김, Review 진입, 촬영 중복 등의 경우 대기 중인 자동 촬영을 취소한다.
- Auto Shoot의 수치(유지 시간·간격·속도)는 중앙 설정/정책으로 다루고 실기기에서 보정한다.
- 현재 2D 자동 촬영은 촬영 시도마다 기본 꺼짐이다. 필수 관절이 미리보기 안에 보이고 모드별 판정이 일치하면 1초 동안 자세 유지를 확인한 뒤 2초를 센다. 관절 이동량은 인물 높이 대비 4%를 기준으로 구간 시작과 직전 프레임에 각각 비교한다. 프레임 공백이 500ms 이상이면 다시 시작하며, 셔터 순간 사진의 원본 프레임에서 조건을 재확인한다.

## 9. Reference 공급, 검증, 공개 및 영속 저장

### 9.1 공급 경계

```mermaid
flowchart TD
    B["공개 레퍼런스: 기본 제공 / 사용자 공개"] --> R["Reference Resolver"]
    S["저장된 레퍼런스: 등록 / 저장 / 이용"] --> R
    M["내 사진: 본인 촬영 결과"] --> R
    R --> A{"원본 존재·현재 접근 권한 확인"}
    A -->|실패| E["Library 유지 / 오류 안내 / 관계 정리"]
    A -->|성공| V["공통 이미지 취득 · Reference 분석·검증"]
    V --> D["ReferenceData / ReferenceSelection"]
    D --> C["기존 Capture Session → Camera"]
```

- `ReferenceResolver`는 출처별 Repository에서 이미지와 안정적인 식별자를 취득하고 현재 접근 권한을 확인한다. 유효한 캐시는 분석 비용만 줄이며 공개 접근 정책을 우회하지 않는다.
- `PublicReferenceRepository`는 기본 제공 및 현재 공개 상태인 사용자 사진 목록을 페이지 단위로 조회한다. `SavedReferenceRepository`는 직접 등록 항목과 저장·이용 관계를 합쳐 현재 접근 가능한 항목만 표시한다. `PhotoRepository` 및 기존 Gallery 컴포넌트는 내 사진의 기반이다.
- `ReferencePublication`은 소유자·공개 권한 확인, 게시·철회 규칙을 담당한다. DB/서버는 클라이언트에서 전달한 소유자 ID나 공개 상태를 신뢰하지 않는다.
- 계정 기반 데이터와 비회원 기기 데이터의 범위는 분리한다. 로그인 변경 시 이전 계정의 요청/Blob/캐시를 폐기한다. 비회원 데이터를 계정에 자동 이전하는 정책은 미확정이다.

### 9.2 Reference 등록

1. 이미지 파일 형식·크기·해상도 유효성 확인 후 JPEG 정규화.
2. 정규화된 이미지에서 정적 `Pose Landmarker`로 인물 수와 Landmark/World Landmark 추출.
3. 한 명의 주 피사체, 전신 관절 가시성, 인물 크기, 크롭, 비정상적인 관절 기하 검증.
4. 공통 `ReferenceData`와 2D/3D 보조 분석 데이터를 생성.
5. 비회원은 Local Reference Repository(IndexedDB), 회원은 계정 Reference Repository(Supabase)에 자동 저장한다. 저장 완료 후 저장된 레퍼런스 목록을 갱신한다. 실패는 성공으로 표시하지 않고 재시도 가능하게 한다.

Reference의 **저장 위치**는 분석 엔진의 인터페이스를 바꾸지 않는다. 모델·분석 스키마 버전이 변경되면 캐시를 재분석하거나 안전하게 무효화한다.

기본 레퍼런스는 선택 시 Pose Landmarker의 이미지 모드로 검사한다. SDK와 일치하는 WASM은 같은 출처의 `/mediapipe/` 경로에서 제공하고, 이미지와 모델은 정적 자산으로 제공한다. 분석 결과는 Reference ID와 분석 버전으로 현재 탭의 메모리에 캐시한다. 전신 연습 사진과 모델은 기존 프로토타입 자산을 사용한다.

직접 등록 이미지는 저장된 레퍼런스의 소유 항목이다. 기기 보관은 JPEG와 버전이 붙은 분석 결과를 IndexedDB에 기록한다. 회원은 비공개 `personal-references` 버킷에 JPEG를 자동 저장하고 계정 메타데이터를 연결한다. 자동 저장은 공개가 아니다. 계정 사진의 분석은 열어 본 기기에서 실행한다.

### 9.3 클라우드 영역 및 공개 접근

- Supabase Auth: 로그인과 소유권 식별.
- 개인 촬영 사진첩은 비공개 `capture-photos` 버킷을 사용한다. 파일은 사용자별 경로에 JPEG로 저장하고 업로드·조회·삭제에는 Storage RLS를 적용한다. 사진첩은 인증된 다운로드를 사용해 화면에 필요한 Blob만 유지한다. 촬영 판정은 Review 세션에 일시적으로 유지한다.
- PostgreSQL: 이미지 원본 식별·소유권, Reference 식별자·공개 상태 및 사용자별 저장·이용 관계. 실제 스키마와 권한 설계는 [`DATABASE.md`](DATABASE.md)를 기준으로 한다.
- 공개 카탈로그에는 기본 제공 및 소유자가 게시한 유효한 Reference만 노출한다. 사용자 원본 버킷을 public으로 전환하거나 직접 객체 목록을 공개하지 않는다.
- 권장 구현은 Next.js의 공개 이미지 제공 경계가 Reference ID로 현재 공개 상태와 원본 객체 ID를 확인하고, 비공개 Storage에서 해당 이미지 한 장만 반환하는 방식이다. 썸네일/원본 모두 동일한 접근 정책을 적용하고 캐시가 철회를 우회하지 않도록 한다. API 경로는 구현 시 확정한다.
- 게시 및 철회는 인증된 소유자만 가능하다. 원본의 객체 ID를 기준으로 검증하여 같은 경로의 재업로드가 이전 권한을 되살리지 않도록 한다. 철회 후 다른 사용자의 신규 목록·이미지 접근·선택·저장 관계 생성은 차단하며 소유자 원본은 유지한다. 원본 삭제 시 공개 및 저장 관계를 정리한다.
- 회원 업로드와 이력 기록의 객체/메타데이터 일관성은 중복 요청, 실패, 계정 변경을 고려하여 처리한다. 물리적 스키마·복구 전략은 DB 설계를 검토한 뒤 확정한다.
- 기존 URL 토큰 공유 기능을 대체한다. 신규 공개 카탈로그는 기존 토큰과 독립적이며 기존 공유 사진은 자동 공개하지 않는다. 전환 시 신규 링크 발급 및 기존 토큰 접근을 모두 중단한다.
- 실시간 카메라 스트림은 명시적 저장·전송을 제외하면 클라우드에 올리지 않는다.

### 9.4 이용 관계와 캐시

- 회원은 직접 저장 시각과 마지막 이용 시각을 사용자·Reference별 관계로 계정에 유지한다. 비회원은 동일한 논리 관계를 IndexedDB에 유지한다. 하나의 Reference가 등록·저장·이용 경로로 중복 노출되지 않도록 병합한다.
- 타인의 공개 사진을 저장하는 것은 관계 저장이며 원본 파일 복제나 재게시 권한 부여가 아니다. 공개 철회 시 다른 사용자의 클라우드 관계를 제거하고 기기의 오래된 관계는 다음 권한 확인 때 정리한다.
- 공개 상태를 확인할 수 없는 원격 Reference는 신규 선택·제공하지 않는다. 일시적 네트워크 오류를 원본 삭제로 오인하여 관계를 영구 제거하지는 않는다.
- 실제 이미지 바이트의 영구 공개 캐시를 피하고 객체 URL을 수명에 맞게 해제한다. 이미 다운로드된 이미지 회수는 보장하지 않는다. 진행 중인 촬영 세션의 처리 정책은 PROJECT.md 10절에서 별도 확정한다.

## 10. 촬영 후 진단(Post-Capture Diagnosis)

- `CaptureController`는 셔터를 누를 때 영상 프레임을 복사한다. 같은 원본 프레임을 추론해 `MatchSnapshot`을 고정하고, 미리보기와 같은 3:4 중앙 크롭과 좌우 방향으로 JPEG를 만든다. 추론기가 준비되지 않았거나 필수 관절을 읽을 수 없으면 사진을 남기고 해당 판정을 분석 불가로 기록한다. Review로 이동해도 촬영 Blob과 Reference 컨텍스트는 촬영 세션에 유지한다.
- `PostCaptureDiagnosis`는 포즈 오차, 프레이밍, 몸통·얼굴 방향, 눈 상태 및 추정 선명도를 평가한다.
- 눈 상태는 충분히 크게 보이는 피사체에 한해 [MediaPipe Face Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker?tab=Web)로 촬영 원본 한 프레임을 검사한다. 모델이 준비되지 않거나 얼굴·눈 신호가 불확실하면 분석 불가로 표시한다. 결과 스냅샷에는 판정만 남긴다.
- 선명도는 실제 촬영 이미지의 인물 영역에서 명암 경계 변화를 측정한 추정치다. 영역이 작거나 대비가 부족하면 판정을 보류한다.
- 출력: `일치/대체로 일치/보정 필요/분석 불가`, 주된 수정 항목, 재촬영 권고, 선택적 진단용 품질 점수.
- **실시간 hard-match**와 **Review의 참고 점수**를 동일한 계산으로 오해하지 않는다.
- 촬영 사진의 기기 다운로드는 클라이언트에서, 개인 사진첩 저장과 레퍼런스 공개는 별도의 인증·저장·공개 정책을 통해 처리한다.

## 11. 좌표계·성능·안정성

- Reference와 Live Pose는 미러링·표시 크롭 전 원본 프레임의 왼쪽 위를 원점으로 사용한다. x/y는 각각 원본 너비·높이로 정규화한다. 인물 경계와 여백은 같은 기준으로 CompositionData에 기록한다.
- 가이드 프레임에 맞춘 크롭과 미리보기 좌우 반전은 표시 단계에서 적용한다. 랜드마크 인덱스의 해부학적 좌우 의미를 유지한다.
- 영상이 실제로 바뀐 경우에만 재추론하는 등 불필요한 반복 계산을 제한한다.
- 실시간 2D 가이드는 카메라가 준비된 뒤 최대 초당 10프레임을 분석한다. 탭을 숨기면 루프를 일시 정지하고, 카메라를 떠나면 추론기와 프레임 콜백을 해제한다.
- Pose/Face 추론의 실행 주기와 해상도를 분리하고 모바일 FPS·발열·배터리 영향을 실측한다.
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
- [개발 환경 및 실행 안내](../README.md)
