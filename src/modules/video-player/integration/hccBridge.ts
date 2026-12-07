import { getSettings } from '../settings';
import type { Role } from '../settings';

/**
 * Integration seam for the Hariom/HCC app. Standalone mode uses local settings (no HCC account).
 * When mounted in the Hariom App call `setHccBridge({...})` with real auth/role and Study Hub / Smart Quiz hooks.
 * NOTE: Study Hub and Smart Quiz are NOT connected in this build; only this adapter and a JSON export exist.
 */
export interface HccBridge {
  getRole(): Role;
  getUser(): { id: string; name: string } | null;
  /** Called when a student completes a lecture (hook for Study Hub progress). */
  onLectureCompleted?(mediaKey: string): void;
  /** Called with quizzes in `hcc-quiz-v1` format so Smart Quiz can import them. */
  exportQuizzes?(payload: unknown): void;
}

const standalone: HccBridge = { getRole: () => getSettings().admin.role, getUser: () => null };
let bridge: HccBridge = standalone;
export const setHccBridge = (b: HccBridge) => { bridge = b; };
export const getHccBridge = () => bridge;
export const currentRole = (): Role => bridge.getRole();
