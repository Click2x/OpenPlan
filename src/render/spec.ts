// What a headless snapshot is asked to draw. Plain data, shared by node/snapshot and the snapshot bundle.
export type CameraSpec =
  | { kind: 'orbit' }
  | { kind: 'top' }
  /** Eye level at a world plan position (inches). yaw degrees: 0 faces plan north, positive turns left. */
  | { kind: 'eye'; x: number; y: number; yaw: number; pitch?: number; eye?: number; fov?: number };
export interface SnapshotSpec { home: unknown; camera: CameraSpec; width: number; height: number; fitColors?: boolean }
