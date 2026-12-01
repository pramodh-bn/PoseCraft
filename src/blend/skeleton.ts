export type JointName =
  | 'pelvis' | 'spine' | 'neck' | 'head'
  | 'leftShoulder' | 'leftElbow' | 'leftWrist'
  | 'rightShoulder' | 'rightElbow' | 'rightWrist'
  | 'leftHip' | 'leftKnee' | 'leftAnkle' | 'leftHeel' | 'leftToe'
  | 'rightHip' | 'rightKnee' | 'rightAnkle' | 'rightHeel' | 'rightToe';

export interface Bone {
  parent: JointName;
  child: JointName;
}

export const ROOT_JOINT: JointName = 'pelvis';

/** Rooted at the pelvis; every bone is listed after the bone that produces its parent. */
export const SKELETON_BONES: readonly Bone[] = [
  { parent: 'pelvis', child: 'spine' },
  { parent: 'spine', child: 'neck' },
  { parent: 'neck', child: 'head' },
  { parent: 'neck', child: 'leftShoulder' },
  { parent: 'leftShoulder', child: 'leftElbow' },
  { parent: 'leftElbow', child: 'leftWrist' },
  { parent: 'neck', child: 'rightShoulder' },
  { parent: 'rightShoulder', child: 'rightElbow' },
  { parent: 'rightElbow', child: 'rightWrist' },
  { parent: 'pelvis', child: 'leftHip' },
  { parent: 'leftHip', child: 'leftKnee' },
  { parent: 'leftKnee', child: 'leftAnkle' },
  { parent: 'leftAnkle', child: 'leftHeel' },
  { parent: 'leftAnkle', child: 'leftToe' },
  { parent: 'pelvis', child: 'rightHip' },
  { parent: 'rightHip', child: 'rightKnee' },
  { parent: 'rightKnee', child: 'rightAnkle' },
  { parent: 'rightAnkle', child: 'rightHeel' },
  { parent: 'rightAnkle', child: 'rightToe' },
];
