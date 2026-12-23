// What a headless snapshot is asked to draw. Plain data, shared by node/snapshot and the snapshot bundle.
// The camera is already resolved by core/views.ts, so the bundle only draws.
import type { ResolvedCamera } from '../core';
export interface SnapshotSpec { home: unknown; camera: ResolvedCamera; width: number; height: number; fitColors?: boolean; /** name and size chips over the furniture the camera sees */ labels?: boolean; /** asset id -> data: URI for product photos */ assets?: Record<string, string>;
  /** dimension lines on the floor (world plan coords), e.g. the room's tightest clearance */ measure?: { a: { x: number; y: number }; b: { x: number; y: number }; label: string; tone?: 'ok' | 'warn' | 'bad' }[] }
