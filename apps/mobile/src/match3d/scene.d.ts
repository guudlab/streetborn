// Types for scene.js (plain JS so it stays in step with the prototype it was ported from).
import type { AnimationClip, Group, Object3D } from 'three';

import type { SfxId } from '../audio/audio.ts';
import type { Tint } from '../ui/Model3D.tsx';

export interface Gltf { scene: Group; animations: AnimationClip[] }

export type ScenePhase =
  | 'menu' | 'intro' | 'aim' | 'runup' | 'kick' | 'flight' | 'resolved' | 'celebrate' | 'replay' | 'done'
  | 'pass-intro' | 'pass' | 'passing' | 'defend-intro' | 'defend' | 'tackle' | 'drill';

export type ShotGrade = 'perfect' | 'good' | 'over' | 'weak';
/** `wrong`: the slide went the other way from the forward. */
export type DefenseGrade = 'perfect' | 'timed' | 'early' | 'late' | 'wrong';

export type SceneResult =
  | { kind: 'goal' | 'save' | 'post' | 'miss'; by: 'us' | 'mate' | 'them'; q: ShotGrade; central: boolean; perfect: boolean }
  | { kind: 'stopped'; by: 'us' }
  | { kind: 'lost'; by: 'us'; marked: boolean };

/**
 * The player's answer to a moment, read by the scene: a stroke, or a button of the screen
 * (act()). It is reported once per moment, at the instant it is read, and our player starts
 * on it at once; the screen asks the engine and answers with shoot(), passTo() or tackle().
 * A shot comes in engine units: aim −1000..1000, lift 0..1000 and power 0..1000 (where the
 * gauge over the goal stood when the finger let go: 600..900 is the white), with the bow of
 * the stroke as the curl of the flight; `late` when the time ran out before the player let
 * go; `assisted` for the assisted shot's button. A side is a pass or a slide, with the gauge
 * at that instant (0..1000); `late`: a pass held so long that the scene played it itself.
 */
export type SceneSwipe =
  | { kind: 'shot'; aim: number; lift: number; power: number; curl: number; late: boolean; assisted?: boolean; /** Drills: ms on the drill clock when the stroke was read. */ t?: number }
  | { kind: 'side'; side: 'left' | 'right'; timing: number; late?: boolean }
  /** Işık avı: a tap on lamp `pod`, at `t` ms on the drill clock. */
  | { kind: 'pod'; pod: number; t: number };

/** A target of hedef şut, in goal units (see HedefTarget in packages/economy); `period`: ms of one swing. */
export interface SceneTarget { x: number; y: number; r: number; gold: boolean; amp: number; phase: number; period: number }

/**
 * A drill ball or run on the training pitch. With `targets` it is hedef şut: nobody in goal,
 * rings to hit, and consecutive balls open without a cut. `now`: the drill clock (ms since the
 * round began) as this moment starts. `fire`: the combo is on, the ball leaves a gold trail.
 * `speed`: the forward's speed in a defense run, m/s.
 */
export interface SceneDrill { targets?: SceneTarget[]; now?: number; fire?: boolean; speed?: number }

/**
 * The prop drills of the training pitch (duvar pası, ışık avı, dur kalk). The drill component
 * keeps the rules and the clock; the scene gets the script with `setup`, starts its own clock
 * at `go` (`epoch`: Date.now() when the round began) and is then told what the player did.
 */
export type PropDrillCmd =
  | { op: 'setup'; type: 'pas'; beats: { t: number; s: 0 | 1 }[] }
  | { op: 'setup'; type: 'isik' }
  /** Dur kalk: the signal's script (ms) and the pace of a hold: m/s as it begins and at full pace, ms to get there. */
  | { op: 'setup'; type: 'dur'; phases: { green: number; amber: number; red: number; end: number }[]; v0: number; vmax: number; ramp: number }
  | { op: 'go'; epoch: number }
  /** Duvar pası: the pass was on the beat. */
  | { op: 'kick'; s: 0 | 1; perfect: boolean }
  /** Işık avı: the lamp that is on from `on` for `life` ms (pod −1: none), with a red one beside it (`decoy`, or −1). */
  | { op: 'light'; pod: number; gold: boolean; decoy: number; on: number; life: number }
  /** Işık avı: the right lamp was tapped; a wrong one locks the lamps for `ms`. */
  | { op: 'hit'; pod: number; fast: boolean; gold: boolean }
  | { op: 'wrong'; ms: number }
  /** Dur kalk: the finger went down at `t` (drill clock) or came up; he was caught and slides `back` metres. */
  | { op: 'hold'; on: boolean; t: number }
  | { op: 'caught'; back: number }
  | { op: 'end'; won: boolean };

export interface SceneMoment {
  /** A penalty is a shot from the spot with nobody but the keeper. */
  kind: 'shot' | 'freekick' | 'pass' | 'defense' | 'penalty';
  attackSide?: 'left' | 'right';
  openSide?: 'left' | 'right';
  /** Shots and free kicks (engine 5): the lane the commentary named; otherwise the spots take turns. */
  spot?: 'left' | 'center' | 'right';
  /** Defense only: what happens if the player never slides. */
  skip?: 'stopped' | 'conceded' | 'survived';
  /** Swipe controls for this moment: the scene reads the stroke and draws the timing gauge itself. Left out: tap to aim, the screen's buttons do the rest (act()). */
  swipe?: boolean;
  /** A drill on the training pitch: quick, no crowd, no celebration. */
  drill?: SceneDrill;
}

export interface MatchEnv {
  host: HTMLElement;
  G: {
    hero: Gltf; keeper: Gltf; rival: Gltf; ball: Gltf; mates: Gltf[];
    /** More of their players (lime-kit models the scene dresses in graphite). */
    opps?: Gltf[];
    /** the fan models (fan1-4.glb): the terraces and the fans by the fences */
    fans?: Gltf[];
    /** the stand module (stand.glb) and floodlight tower (floodlight.glb) */
    stand?: Gltf;
    floodlight?: Gltf;
    'anim-street-idle': Gltf; 'anim-kick': Gltf; 'anim-cheer': Gltf; 'anim-run': Gltf; 'anim-slide': Gltf; 'anim-leap': Gltf;
  };
  /** Recolours a model's kit: our colours when `tint` is left out. */
  tint(root: Object3D, tint?: Tint): void;
  /** Text on the advertising boards and our banner. */
  board: string;
  /** Our kit colour (#rrggbb), for the crowd and the banners. */
  kit?: string;
  /** Their name, for their banner. */
  away?: string;
  /** The training pitch: no terraces, no crowd. */
  training?: boolean;
  /** Px of the screen's own rows over the top and the bottom of the canvas: the scene keeps its timing gauge clear of them. */
  hud?: { top: number; bottom: number };
  on: {
    phase(p: ScenePhase): void;
    /** The player touched the goal for the first time in this moment. */
    aimed(): void;
    /** Tap controls only: the defense or pass ring for the screen's buttons, 0..1. */
    ring(p: number): void;
    /** The player's answer, once per moment. The screen asks the engine, then calls shoot, passTo or tackle. */
    swipe(s: SceneSwipe): void;
    grade(q: ShotGrade | DefenseGrade): void;
    result(r: SceneResult): void;
    /** A defense moment ran out without a slide. */
    skipped(): void;
    /** The moment has been acted out: exactly once for every start(). */
    done(): void;
    /** The scene cannot draw any more (the WebGL context is gone for good, or every frame fails). Nothing else follows. */
    failed(why: string): void;
  };
  sfx(id: SfxId, gain?: number): void;
  /** A touch the hand should feel, ms (or a pattern). Left out: the browser's own vibration, where it has one. */
  buzz?(ms: number | number[]): void;
  /** Something went wrong that the scene carried on from. Left out: console.warn. */
  log?(message: string): void;
}

export interface MatchScene {
  start(m: SceneMoment): void;
  phase(): ScenePhase;
  /** The aim in engine units. */
  aim(): { aim: number; lift: number };
  setCharging(v: boolean): void;
  /**
   * A button of the screen (tap controls, the keyboard): the same answer as a stroke, read by
   * the scene at the instant it arrives and reported through `on.swipe`. A shot goes where the
   * reticle is, with `power` 0..1000 (left out: where the gauge is).
   */
  act(a: { kind: 'shot'; power?: number; assisted?: boolean } | { kind: 'side'; side: 'left' | 'right' }): void;
  shoot(s: { power: number; outcome: 'goal' | 'saved' | 'wide' | 'over'; x: number; y: number; perfect: boolean; assisted: boolean; curl?: number; /** Drills: what the ball did, for the target that bursts and the slow motion. */ drill?: { hit: number | null; gold: boolean; combo: number; near: boolean } }): void;
  /** Timing of the defense or pass ring right now, 0..1000. */
  timing(): number;
  /** The engine's verdicts on the answer the scene reported. Each is taken once per moment; a late or repeated one is ignored. */
  tackle(side: 1 | -1, timing: number, outcome: 'stopped' | 'conceded' | 'survived'): void;
  passTo(side: 'left' | 'right', outcome: 'assist' | 'lost'): void;
  /** Training pitch only: the prop drills. */
  drill(c: PropDrillCmd): void;
  setPaused(p: boolean): void;
  /** Resolves once every shader is compiled and the scene is drawing. */
  ready: Promise<void>;
  /** Test hook: steps the game clock and draws once. */
  sim(sec: number): void;
  /** Test hook: where the ball and the drill's targets are on the screen, px. */
  drillPx(): { k: number; ball: { x: number; y: number }; targets: { x: number; y: number; gold: boolean }[] };
  /** Test hook: where a prop drill is. */
  propState(): { type: string; started: boolean; now: number; i: number; hits: number; v: number; tread: number; over: string | null } | null;
  /** Test hook: where the lamps of ışık avı are on the screen, px. */
  podPx(): { x: number; y: number }[];
  /** Test hook: what the last frame drew. */
  stats(): { calls: number; triangles: number; programs: number; textures: number; geometries: number };
  dispose(): void;
}

export function createMatch(env: MatchEnv): MatchScene;
