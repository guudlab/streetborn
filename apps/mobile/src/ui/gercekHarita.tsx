import type { HaritaMahalle } from '../net/api.ts';
import type { MapSelf } from './cevre.tsx';

// Web: there is no map service here (a web map needs a paid key), so the drawn map stays.
// iOS and Android use gercekHarita.native.tsx.
export const REAL_MAP = false;

export interface RealMapProps {
  self: MapSelf;
  /** Our mahalle's cell. */
  center: { lat: number; lng: number };
  /** The near list the screen already loaded (bots included); the map adds what comes into view. */
  list: HaritaMahalle[];
  selected?: string | null;
  onPick(m: HaritaMahalle): void;
}

export function RealMap(_props: RealMapProps): null {
  return null;
}
