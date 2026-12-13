import type { Tint } from '../ui/kitTint.ts';
import type { MatchEnv, MatchScene } from './scene.d.ts';

// The message protocol between the app (React Native) and the 3D match running in a
// WebView on iOS and Android. The scene itself (scene.js) is the same code the browser
// runs; the WebView bundle (webview/entry.js) hosts it and relays calls and events.
// Every message takes a frame or more to cross, so nothing is read back from the scene:
// it reads the player's answer itself and reports it (`swipe`), with its aim and timing
// as they were at that instant.

/** What the WebView needs to build the match. Models travel separately, as `model` chunks. */
export interface MatchConfig {
  /** Model keys, as the screen names them (hero, keeper, mate0, opp0…). */
  keys: string[];
  tint: Tint;
  board: string;
  kit?: string;
  away?: string;
  /** The training pitch (drills): no crowd. */
  training?: boolean;
  /** Px of the screen's own rows over the canvas (MatchEnv.hud). */
  hud?: { top: number; bottom: number };
  /** The app plays the haptics (`buzz` events); otherwise the page vibrates itself, where it can. Set by the bridge. */
  buzz?: boolean;
}

export type ToWebView =
  | { t: 'model'; key: string; i: number; n: number; d: string }
  | { t: 'go'; cfg: MatchConfig }
  | { t: 'call'; fn: 'start' | 'act' | 'shoot' | 'tackle' | 'passTo' | 'drill' | 'setPaused' | 'setCharging' | 'dispose'; args: unknown[] };

export type FromWebView =
  | { t: 'hello' }
  | { t: 'progress'; p: number }
  | { t: 'ready' }
  /** The page could not build the match. Only before `ready`: afterwards the scene reports `failed` itself. */
  | { t: 'error'; message: string }
  /** Something went wrong that the match carried on from (MatchEnv.log, or a script error after `ready`). */
  | { t: 'log'; message: string }
  /** A callback of `MatchEnv.on`, `MatchEnv.sfx` or `MatchEnv.buzz`. */
  | { t: 'ev'; name: 'phase' | 'aimed' | 'ring' | 'swipe' | 'grade' | 'result' | 'skipped' | 'done' | 'failed' | 'sfx' | 'buzz'; a: unknown[] };

/** The app side of the bridge: a MatchScene whose calls travel to the WebView. */
export interface SceneBridge {
  /** Sends the models and builds the match. Resolves with the scene once it is drawing. */
  start(cfg: MatchConfig, files: [string, number][], on: (p: number) => void, env: Pick<MatchEnv, 'on' | 'sfx' | 'buzz'>): Promise<MatchScene>;
  dispose(): void;
}
