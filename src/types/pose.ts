export interface Landmark {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
  readonly visibility?: number;
  readonly presence?: number;
}

export interface PoseData {
  /** 미러 및 표시 크롭을 적용하기 전 원본 프레임의 픽셀 크기. */
  readonly frame: { readonly width: number; readonly height: number };
  /** 프레임 왼쪽 위 원점의 정규화 좌표. 인덱스는 해부학적 좌우를 유지한다. */
  readonly landmarks: readonly Landmark[];
  /** 이미지 좌표와 독립적인 모델의 공간 좌표(m). */
  readonly worldLandmarks?: readonly Landmark[];
}

/** Face geometry measured in the unmirrored image. Offsets are ratios. */
export interface FaceDirection {
  readonly yawProxy: number;
  readonly pitchProxy: number;
  readonly rollDegrees: number;
}

export interface CompositionData {
  readonly centerX: number;
  readonly centerY: number;
  readonly width: number;
  readonly height: number;
  readonly bounds: FrameSides;
  readonly margins: FrameSides;
}

/** 원본 프레임의 가로·세로에 상대적인 경계 좌표 또는 가장자리 여백. */
interface FrameSides {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

// 기존 import 경로와의 호환성을 유지합니다. 새 코드는 역할별 모듈을 사용합니다.
export type { CaptureMode } from "./capture";
export type {
  PoseMatchResult,
  CompositionMatchResult,
  MatchResult,
  GuidanceCue,
} from "./matching";
