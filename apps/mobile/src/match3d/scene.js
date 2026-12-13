// The 3D mahalle match (web): a halısaha at night, our player, the keeper, the rival
// forward, teammates and fans. Ported from the 3D match prototype (artifact
// MNaf1ynwKFD8nP1UrC9aon, v6); the animation code is kept as close to it as possible so
// fixes made there carry over.
//
// The scene never decides anything. Every outcome comes from the match engine through
// the screen (app/mac.tsx → match3d/Match3D.tsx): the screen sends the player's input
// to the engine, then tells the scene what happened, and the scene acts it out.
// Randomness here is only cosmetic (curl, which way a beaten keeper guesses, confetti).
//
// One moment at a time (api.start). The scene reads the player's answer itself and reports
// it (on.swipe); the screen asks the engine and answers with the verdict (shoot, passTo,
// tackle). Our player acts on the answer at once and holds where the outcome has to show
// until the verdict is in: on a phone that question crosses the WebView bridge twice. Every
// moment ends with exactly one on.done, whatever happens on the way.
//
// Needs a DOM: textures are drawn on <canvas>. On a phone it runs inside a WebView
// (webview/entry.js), so nothing here may import React Native.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { tuckArms, rigInfo, retarget, mirror, subclip, rotateWorld, aimBone, lockYaw, PoseGuard, cleanSkin, GroundClamp, FootLock, rigFor } from './rig.js';
import { Keeper } from './keeper.js';
import { buildStands } from './stands.js';

// ---------------------------------------------------------------- constants
const GOAL_Z = 7.5;          // the goal we attack (and defend); the first shot spot is at z = 0
const GOAL2_Z = -18;         // far goal, scenery
const GW = 5, GH = 2.2, GD = 1.6;
const BALL_R = 0.11;
const KICK_CONTACT = 0.52, KICK_FROM = 0.16, KICK_SPEED = 1.3;
const KICK_PLANT = 0.3, KICK_STEP = 0.8;   // the clip's plant foot lands at 0.3; the last stride plays at 0.8
const SLIDE_CONTACT = 0.45;  // the slide foot reaches the ball here (clip seconds)
// the part of Victory_Cheer with both arms up, pumping. After it the clip turns away to the
// crowd, which with the facing locked folds an arm round the head, and then holds a pose
const CHEER_FROM = 0.3, CHEER_TO = 2.05;
const GETUP_FROM = 0.9;      // the slide clip lies still on its side here; the rest of it is the get-up
const DEF_Z = -3.6, ATT_START = 9;    // defender spot; how far off the forward is when the whistle goes
const PASS_PERIOD = 1.6;     // seconds for the pass ring 0 → 1 → 0
// where the shots are taken from (x, z), in turn unless the engine names the lane; free kicks
// are further out, past a wall. Looking at the goal, screen left is +x.
const SHOT_SPOTS = [[0, 0], [-3.1, -1.2], [2.7, -0.8]];
const FREEKICK_SPOTS = [[-2.2, -10.5], [2.4, -11]];
// Swipe controls. K: how far the stroke carries from the ball; MIN / SIDE: the shortest stroke
// (px) that is a shot / a slide; RUN: metres our player runs while the shot is drawn; DOLLY:
// metres the camera closes in with him; LOW: the height (m) a short flick is struck at.
// (The power of a shot is the moment the finger lets go, against the gauge over the goal. It
// used to be the finger's speed, which nobody can see and no two phones report alike.)
const SWIPE = { K: 1.15, MIN: 26, SIDE: 28, RUN: 3.3, DOLLY: 0.9, LOW: 0.3 };
const SHOT_LANE = { center: [0, 0], right: [-3.1, -1.2], left: [2.7, -0.8] };
const FREEKICK_LANE = { center: [0.3, -11.2], right: [-2.2, -10.5], left: [2.4, -11] };
const PENALTY_SPOT = [0, 0.5];   // straight on, nobody but the keeper
const WALL_GAP = 5.5, WALL_H = 2.05;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const V2 = (x = 0, y = 0) => new THREE.Vector2(x, y);
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp;
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));   // −π..π, so turns take the short way
const smooth = (a, b, t) => { const u = clamp((t - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
const tri = (t, period) => { const ph = (t / period) % 1; return ph < 0.5 ? ph * 2 : 2 - ph * 2; };
// cubic Hermite: from p0 to p1 with end velocities m0, m1 (already scaled by the span's duration)
const hermite = (out, p0, m0, p1, m1, u) => { const u2 = u * u, u3 = u2 * u;
  return out.set(0, 0, 0).addScaledVector(p0, 2 * u3 - 3 * u2 + 1).addScaledVector(m0, u3 - 2 * u2 + u).addScaledVector(p1, 3 * u2 - 2 * u3).addScaledVector(m1, u3 - u2); };
// a striker's last stride into the ball: from his run (at p0, velocity v0) to the kick spot p1.
// He slows to a walk by the time the clip's plant foot lands (tA), the planted boot takes the
// rest, and he is still by the strike (T). The kick clip itself is an in-place kick
const STRIDE_A = (KICK_PLANT - KICK_FROM) / KICK_STEP, STRIDE_T = STRIDE_A + (KICK_CONTACT - KICK_PLANT) / KICK_SPEED, STRIDE_V = 1.2;
const strideLen = (sp) => (sp + STRIDE_V) / 2 * STRIDE_A + STRIDE_V * (STRIDE_T - STRIDE_A) / 2;
function lastStride(p0, v0, p1) {
  const d = p1.clone().sub(p0).setY(0).normalize(), pA = p1.clone().addScaledVector(d, -STRIDE_V * (STRIDE_T - STRIDE_A) / 2);
  return { tA: STRIDE_A, T: STRIDE_T, p0: p0.clone(), p1: p1.clone(), pA, m0: v0.clone().setY(0).multiplyScalar(STRIDE_A), mA: d.clone().multiplyScalar(STRIDE_V * STRIDE_A), mB: d.clone().multiplyScalar(STRIDE_V * (STRIDE_T - STRIDE_A)) };
}
function strideMove(model, anim, k, t) {
  strideAt(k, model.position, t); model.rotation.y = lerp(k.y0, k.y1, smooth(0, k.tA, t));
  if (anim.cur === anim.A.kick) anim.A.kick.timeScale = t < k.tA ? KICK_STEP : KICK_SPEED;
}
function strideAt(k, out, t) {
  if (t < k.tA) return hermite(out, k.p0, k.m0, k.pA, k.mA, t / k.tA);
  return hermite(out, k.pA, k.mB, k.p1, V(), Math.min(1, (t - k.tA) / (k.T - k.tA)));
}
const timingGrade = (p) => { const e = Math.abs(Math.round(p * 1000) - 750); return e <= 60 ? 'perfect' : e <= 150 ? 'good' : p > 0.75 ? 'over' : 'weak'; };

/**
 * Where the engine's shot went (goal units: x −1000..1000 is post to post seen from the
 * shooter, y 0..1000 ground to bar) as a point on the goal plane, and how it looks: a near
 * miss hits the woodwork. Screen left is world +x here (the camera looks down +z).
 */
function shotTarget(outcome, x, y) {
  const tx = -(x / 1000) * (GW / 2), ty = Math.max(0.12, (y / 1000) * GH);
  const inX = GW / 2 - BALL_R - 0.06, inY = GH - BALL_R - 0.06;
  if (outcome === 'goal' || outcome === 'saved') return { kind: outcome === 'goal' ? 'goal' : 'save', at: V2(clamp(tx, -inX, inX), Math.min(ty, inY)) };
  if (outcome === 'wide') {
    const s = Math.sign(tx) || 1;
    if (Math.abs(x) <= 1060 && ty < GH) return { kind: 'post', at: V2(s * (GW / 2 + 0.03), Math.min(ty, GH - 0.3)) };
    return { kind: 'miss', at: V2(s * clamp(Math.abs(tx), GW / 2 + BALL_R + 0.15, GW / 2 + 1.6), Math.min(ty, GH + 0.8)) };
  }
  if (y <= 1060 && Math.abs(tx) < GW / 2 - 0.2) return { kind: 'post', at: V2(tx, GH + 0.04) };
  return { kind: 'miss', at: V2(clamp(tx, -GW / 2 - 0.6, GW / 2 + 0.6), clamp(ty, GH + BALL_R + 0.2, GH + 1.6)) };
}

/**
 * Builds the scene into `host` (a DOM element) and starts drawing.
 * env: { host, G: parsed glTFs { hero, keeper, rival, ball, mates[], anim-* }, tint(root),
 *        board: text on the advertising boards, kit: our colour (#rrggbb), away?: their name,
 *        on: event handlers, sfx(id, gain) }
 */
export function createMatch(env) {
  const { host, G, on } = env;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const sfx = (id, gain) => env.sfx(id, gain);
  // haptics: the screen's own where it has them (a WebView on an iPhone cannot vibrate), the browser's otherwise
  const buzz = (ms) => { try { if (env.buzz) env.buzz(ms); else if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* not supported */ } };
  const size = () => ({ w: Math.max(1, host.clientWidth), h: Math.max(1, host.clientHeight) });

  // -------------------------------------------------------------- renderer
  // No MSAA on the canvas: the composer draws the scene into its own target, so it only
  // cost memory. Phones with 3x screens draw at 1.5x at most; the governor below goes lower
  // on a phone that cannot keep up.
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  const DPR_MAX = Math.min(window.devicePixelRatio || 1, 1.5);
  const QUALITY = [DPR_MAX, 1.25, 1, 0.85].filter((d, i, a) => d <= DPR_MAX && a.indexOf(d) === i);
  let quality = 0;
  renderer.setPixelRatio(QUALITY[0]);
  let { w: W, h: H } = size();
  renderer.setSize(W, H);
  renderer.info.autoReset = false;   // counted per frame (all passes), for the stats() test hook
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const canvas = renderer.domElement;
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none';
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x070a06, 30, 80);
  const camera = new THREE.PerspectiveCamera(48, W / H, 0.05, 200);
  // (again after the browser has taken the GL context away and given it back: the light it was baked into is gone with it)
  const bakeEnvironment = () => { const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.32; pm.dispose(); };
  bakeEnvironment();

  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(QUALITY[0]);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(V2(W / 2, H / 2), 0.42, 0.5, 0.96);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  function canvasTex(w, h, draw, srgb = true) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = renderer.capabilities.getMaxAnisotropy();
    return t;
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // scenery only

  // -------------------------------------------------------------- sky + lights
  scene.background = canvasTex(4, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#020304'); gr.addColorStop(0.55, '#0a0e12'); gr.addColorStop(0.8, '#151d10'); gr.addColorStop(1, '#1c2612');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  {
    const n = 260, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const a = rnd() * Math.PI * 2, e = 0.25 + rnd() * 1.1; pos.set([Math.sin(a) * 90, Math.sin(e) * 70 + 10, Math.cos(a) * 90], i * 3); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    scene.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xbfd0ff, size: 0.35, sizeAttenuation: true, transparent: true, opacity: 0.6, fog: false })));
  }
  scene.add(new THREE.HemisphereLight(0x9fb2d8, 0x1a2a0e, 0.5));
  const key = new THREE.DirectionalLight(0xf4ffe8, 2.4);
  key.position.set(-6, 14, -6); key.target.position.set(0, 0, -2);
  key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -11, right: 11, top: 17, bottom: -17, near: 1, far: 45 });
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xdfffb0, 1.0); rim.position.set(6, 6, 16); scene.add(rim);
  const rim2 = new THREE.DirectionalLight(0xcfe0ff, 0.7); rim2.position.set(4, 7, -24); scene.add(rim2);
  const goalGlow = new THREE.PointLight(0xe6ffc4, 18, 14, 1.6); goalGlow.position.set(0, 4, GOAL_Z + 1); scene.add(goalGlow);

  // -------------------------------------------------------------- pitch: stripes + lines, with a tiled grass detail on top
  const PW = 30, PL = 48, PZ0 = -21.5; // pitch covers z = -21.5 … 26.5
  const TX = 12;                       // touchlines
  const MID_Z = (GOAL_Z + GOAL2_Z) / 2;
  const pitchTex = canvasTex(1024, 1640, (g, w, h) => {
    const s = w / PW; const Z = (z) => h - (z - PZ0) * s; const X = (x) => (x + PW / 2) * s;
    for (let i = 0; i < 26; i++) { g.fillStyle = i % 2 ? '#235e27' : '#29692d'; const z0 = GOAL_Z + 0.25 - i * 2.4; g.fillRect(0, Z(z0), w, 2.4 * s + 1); }
    for (let i = 0; i < 12; i++) { g.fillStyle = i % 2 ? '#235e27' : '#29692d'; const z0 = GOAL_Z + 0.25 + (i + 1) * 2.4; g.fillRect(0, Z(z0), w, 2.4 * s + 1); }
    g.strokeStyle = 'rgba(245,250,240,0.9)'; g.lineWidth = 0.1 * s;
    g.strokeRect(X(-TX), Z(GOAL_Z), 2 * TX * s, (GOAL_Z - GOAL2_Z) * s);
    for (const [gz, dz] of [[GOAL_Z, -1], [GOAL2_Z, 1]]) {
      const top = dz < 0 ? Z(gz) : Z(gz + 6.5);
      g.strokeRect(X(-6.5), top, 13 * s, 6.5 * s);
      g.strokeRect(X(-3.6), dz < 0 ? Z(gz) : Z(gz + 2.4), 7.2 * s, 2.4 * s);
      g.beginPath(); g.arc(X(0), Z(gz + dz * 7.5), 0.16 * s, 0, Math.PI * 2); g.fillStyle = 'rgba(245,250,240,0.95)'; g.fill();
    }
    g.beginPath(); g.moveTo(X(-TX), Z(MID_Z)); g.lineTo(X(TX), Z(MID_Z)); g.stroke();
    g.beginPath(); g.arc(X(0), Z(MID_Z), 3.2 * s, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(X(0), Z(MID_Z), 0.16 * s, 0, Math.PI * 2); g.fill();
  });
  const grassTex = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#808080'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) { const x = rnd() * w, y = rnd() * h, l = 3 + rnd() * 7, v = 90 + rnd() * 110; g.strokeStyle = `rgb(${v},${v + 12},${v - 10})`; g.globalAlpha = 0.5; g.lineWidth = 1 + rnd(); g.beginPath(); g.moveTo(x, y); g.lineTo(x + (rnd() - 0.5) * 3, y - l); g.stroke(); }
    g.globalAlpha = 1;
  }, false);
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping; pitchTex.wrapT = THREE.RepeatWrapping;
  const pitchMat = new THREE.MeshStandardMaterial({ map: pitchTex, roughness: 0.95, metalness: 0 });
  pitchMat.onBeforeCompile = (sh) => {
    sh.uniforms.grassMap = { value: grassTex };
    sh.fragmentShader = 'uniform sampler2D grassMap;\n' + sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n  { vec3 gd = texture2D(grassMap, vMapUv * vec2(26.0, 42.0)).rgb; diffuseColor.rgb *= mix(vec3(1.0), gd * 1.7, 0.7) * 0.86; }');
  };
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(PW, PL), pitchMat);
  pitch.rotation.x = -Math.PI / 2; pitch.position.set(0, 0, PZ0 + PL / 2); pitch.receiveShadow = true; scene.add(pitch);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: 0x0f140c, roughness: 1 }));
  outer.rotation.x = -Math.PI / 2; outer.position.y = -0.01; scene.add(outer);

  // -------------------------------------------------------------- goals + nets
  const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.1, emissive: 0x222222 });
  const NET_A = 0.32;   // how faint the mesh is where nothing moves it
  const netMat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: NET_A });
  // The four panels of a net, each in its frame of bars (goal space: x across, y up, z from the
  // line into the goal): the knot at column 0, row 0, one step along the columns and one along
  // the rows, how many of each, and the way out of the goal.
  const NET_PANELS = [
    { o: [-GW / 2, GH, GD], u: [1, 0, 0], v: [0, -1, 0], nu: 44, nv: 20, du: GW / 44, dv: GH / 20, n: [0, 0, 1] },     // back
    { o: [GW / 2, GH, GD], u: [0, 0, -1], v: [0, -1, 0], nu: 14, nv: 20, du: GD / 14, dv: GH / 20, n: [1, 0, 0] },     // the side at +x
    { o: [-GW / 2, GH, GD], u: [0, 0, -1], v: [0, -1, 0], nu: 14, nv: 20, du: GD / 14, dv: GH / 20, n: [-1, 0, 0] },   // the side at -x
    { o: [-GW / 2, GH, GD], u: [1, 0, 0], v: [0, 0, -1], nu: 44, nv: 14, du: GW / 44, dv: GD / 14, n: [0, 1, 0] },     // roof
  ];
  let netKnots = 0; for (const p of NET_PANELS) { p.base = netKnots; netKnots += (p.nu + 1) * (p.nv + 1); }
  function netGeometry() {
    const at = new Float32Array(netKnots * 3), index = [];
    for (const p of NET_PANELS) {
      const w = p.nu + 1;
      for (let r = 0; r <= p.nv; r++) for (let c = 0; c <= p.nu; c++) {
        const i = p.base + r * w + c;
        for (let k = 0; k < 3; k++) at[i * 3 + k] = p.o[k] + p.u[k] * p.du * c + p.v[k] * p.dv * r;
        if (c < p.nu && r < p.nv) index.push(i, i + w, i + 1, i + w, i + w + 1, i + 1);
      }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(at, 3)); geo.setIndex(index);
    return geo;
  }
  // The net of the goal the match is played on is a cloth (the far goal's is scenery). Every
  // knot that is not on a bar is held three ways: by the tension of the mesh (so a blow runs
  // across the panel as a ripple and dies out), by a pull back to where it hangs, and by its
  // threads, which give only so far. Along its panel a knot moves easily, so round a ball that
  // has pushed the mesh out the knots are drawn in toward it: that is what shows from in
  // front, where the bulge itself points away from the camera. The ball is a sphere the mesh
  // cannot be inside of. Knots that are out of place or moving are drawn brighter, like a net
  // catching the floodlights.
  const NET_SPEED = 6.5, NET_HOME = 9, NET_DRAG = 3.4, NET_SLIDE = 0.3, NET_STRETCH = 1.06;   // m/s a ripple travels, how hard (1/s) a knot is pulled home, what it loses a second, how much less of both along the panel, how far a thread gives
  const NET = (() => {
    const geo = netGeometry(), posA = geo.attributes.position, pos = posA.array, rest = pos.slice();
    const vel = new Float32Array(netKnots * 3), was = new Float32Array(netKnots * 3), tint = new Float32Array(netKnots * 4).fill(1);
    for (let i = 0; i < netKnots; i++) tint[i * 4 + 3] = NET_A;
    const tintA = new THREE.BufferAttribute(tint, 4); geo.setAttribute('color', tintA);
    posA.setUsage(THREE.DynamicDrawUsage); tintA.setUsage(THREE.DynamicDrawUsage);
    geo.boundingSphere = new THREE.Sphere(V(0, GH / 2, GD / 2), 3.6);   // (the knots move: the sphere has room for it)
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, vertexColors: true }));
    const fixed = new Uint8Array(netKnots).fill(1), free = [];
    for (const p of NET_PANELS) {
      p.free = free.length; p.axis = p.n.findIndex((x) => x !== 0);
      for (let r = 1; r < p.nv; r++) for (let c = 1; c < p.nu; c++) { const i = p.base + r * (p.nu + 1) + c; fixed[i] = 0; free.push(i); }
      p.freeEnd = free.length;
    }
    const TENSION = (NET_SPEED / NET_PANELS[0].dv) ** 2, HOME = NET_HOME ** 2, RC = BALL_R + 0.015, STEP = 1 / 120, REACH = 10;
    const none = [0, 0, 0, 0], last = V(), at = [0, 0, 0, 0, 0, 0, 0, 0];
    let awake = false, still = 0;
    // the mesh is kept off the ball: `mode` says, panel by panel, whether the ball is in the goal (1: the mesh goes out before it) or against it from outside (-1)
    function cap(bx, by, bz, mode) {
      for (let f = 0; f < 4; f++) {
        const s = mode[f]; at[f * 2] = -1; if (!s) continue;
        const p = NET_PANELS[f], n = p.n, cx = bx - p.o[0], cy = by - p.o[1], cz = bz - p.o[2];
        if (s * (cx * n[0] + cy * n[1] + cz * n[2]) + RC < -0.2) continue;   // nowhere near this panel
        const ca = (cx * p.u[0] + cy * p.u[1] + cz * p.u[2]) / p.du, cb = (cx * p.v[0] + cy * p.v[1] + cz * p.v[2]) / p.dv;
        at[f * 2] = Math.round(ca); at[f * 2 + 1] = Math.round(cb);
        const c0 = Math.max(1, Math.floor(ca - 3)), c1 = Math.min(p.nu - 1, Math.ceil(ca + 3)), r0 = Math.max(1, Math.floor(cb - 3)), r1 = Math.min(p.nv - 1, Math.ceil(cb + 3));
        for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
          const a = (p.base + r * (p.nu + 1) + c) * 3, dx = pos[a] - bx, dy = pos[a + 1] - by, dz = pos[a + 2] - bz;
          const dn = (dx * n[0] + dy * n[1] + dz * n[2]) * s, t2 = dx * dx + dy * dy + dz * dz - dn * dn;
          if (t2 >= RC * RC) continue;
          const m = (Math.sqrt(RC * RC - t2) - dn) * s;
          if (m * s > 0) { pos[a] += n[0] * m; pos[a + 1] += n[1] * m; pos[a + 2] += n[2] * m; }
        }
      }
    }
    // the threads: no knot further from the next one of its row and of its column than a thread gives (a window of a panel, there or back)
    function threads(p, c0, c1, r0, r1, back) {
      const w = p.nu + 1, cols = c1 - c0 + 1, count = cols * (r1 - r0 + 1), mu = p.du * NET_STRETCH, mv = p.dv * NET_STRETCH;
      for (let q = 0; q < count; q++) {
        const m = back ? count - 1 - q : q, r = r0 + ((m / cols) | 0), c = c0 + (m % cols), i = p.base + r * w + c;
        for (let dir = 0; dir < 2; dir++) {
          if (dir ? r >= p.nv : c >= p.nu) continue;
          const j = dir ? i + w : i + 1, max = dir ? mv : mu, a = i * 3, b = j * 3;
          const dx = pos[b] - pos[a], dy = pos[b + 1] - pos[a + 1], dz = pos[b + 2] - pos[a + 2], d2 = dx * dx + dy * dy + dz * dz;
          if (d2 <= max * max) continue;
          const wi = 1 - fixed[i], wj = 1 - fixed[j], s = (1 - max / Math.sqrt(d2)) / (wi + wj);
          if (wi) { pos[a] += dx * s; pos[a + 1] += dy * s; pos[a + 2] += dz * s; }
          if (wj) { pos[b] -= dx * s; pos[b + 1] -= dy * s; pos[b + 2] -= dz * s; }
        }
      }
    }
    function tick(h, bx, by, bz, mode) {
      const drag = Math.exp(-NET_DRAG * h), F = free.length;
      for (const p of NET_PANELS) {
        const w = (p.nu + 1) * 3;
        for (let f = p.free; f < p.freeEnd; f++) {
          const a = free[f] * 3;
          for (let k = 0; k < 3; k++) {
            const i = a + k, u = pos[i] - rest[i], q = (k === p.axis ? 1 : NET_SLIDE) * h;
            const pull = pos[i - 3] - rest[i - 3] + pos[i + 3] - rest[i + 3] + pos[i - w] - rest[i - w] + pos[i + w] - rest[i + w] - 4 * u;
            vel[i] = (vel[i] + (pull * TENSION - u * HOME) * q) * drag;
          }
        }
      }
      for (let f = 0; f < F; f++) { const a = free[f] * 3; was[a] = pos[a]; was[a + 1] = pos[a + 1]; was[a + 2] = pos[a + 2]; pos[a] += vel[a] * h; pos[a + 1] += vel[a + 1] * h; pos[a + 2] += vel[a + 2] * h; }
      for (let pass = 0; pass < 2; pass++) { for (const p of NET_PANELS) threads(p, 0, p.nu, 0, p.nv, pass); cap(bx, by, bz, mode); }
      // round the ball the threads are worked through again and again: there the mesh is pulled hard, and a pull is slow to travel from thread to thread
      for (let pass = 0; pass < 6; pass++) {
        for (let f = 0; f < 4; f++) if (at[f * 2] >= 0) { const p = NET_PANELS[f]; threads(p, Math.max(0, at[f * 2] - REACH), Math.min(p.nu, at[f * 2] + REACH), Math.max(0, at[f * 2 + 1] - REACH), Math.min(p.nv, at[f * 2 + 1] + REACH), pass & 1); }
        cap(bx, by, bz, mode);
      }
      const ih = 1 / h;
      for (let f = 0; f < F; f++) { const a = free[f] * 3; vel[a] = (pos[a] - was[a]) * ih; vel[a + 1] = (pos[a + 1] - was[a + 1]) * ih; vel[a + 2] = (pos[a + 2] - was[a + 2]) * ih; }
    }
    function flat() {
      pos.set(rest); vel.fill(0); for (let i = 0; i < netKnots; i++) tint[i * 4 + 3] = NET_A;
      posA.needsUpdate = true; tintA.needsUpdate = true; awake = false; still = 0;
    }
    return {
      mesh,
      /** One frame: `ball` is where the ball is now (world), `mode` how it stands to each panel, `near` whether it is at the mesh. */
      update(dt, ball, mode, near) {
        const bx = ball.x, by = ball.y, bz = ball.z - GOAL_Z, moved = Math.abs(bx - last.x) + Math.abs(by - last.y) + Math.abs(bz - last.z) > 1e-5;
        if (near) awake = true;
        if (!near || moved) still = 0;
        if (!awake || dt < 1e-6) { last.set(bx, by, bz); return; }
        if (still < 40) {   // (a net that hangs still on a ball that lies still is left as it is; once the ball is gone it swings back)
          const n = Math.min(8, Math.ceil(dt / STEP)), h = Math.min(dt / n, STEP);
          for (let k = 1; k <= n; k++) { const t = k / n; tick(h, last.x + (bx - last.x) * t, last.y + (by - last.y) * t, last.z + (bz - last.z) * t, near ? mode : none); }
        }
        last.set(bx, by, bz);
        let far = 0, fast = 0;
        for (let f = 0; f < free.length; f++) {
          const i = free[f], a = i * 3, ux = pos[a] - rest[a], uy = pos[a + 1] - rest[a + 1], uz = pos[a + 2] - rest[a + 2];
          const u = Math.sqrt(ux * ux + uy * uy + uz * uz), v = Math.sqrt(vel[a] * vel[a] + vel[a + 1] * vel[a + 1] + vel[a + 2] * vel[a + 2]);
          if (u > far) far = u; if (v > fast) fast = v;
          tint[i * 4 + 3] = NET_A + (0.82 - NET_A) * Math.min(1, u * 1.3 + v * 0.1);
        }
        if (!near && far < 0.004 && fast < 0.04) { flat(); return; }
        still = fast < 0.03 ? still + 1 : 0;
        posA.needsUpdate = true; tintA.needsUpdate = true;
      },
      /** A blow the mesh takes at a point (world) of panel `f` without the ball going into it: `speed` m/s out of the goal. */
      kick(f, at, speed) {
        const p = NET_PANELS[f], n = p.n, x = at.x, y = at.y, z = at.z - GOAL_Z, v = clamp(speed, -14, 14) * 0.55;
        for (let i = p.free; i < p.freeEnd; i++) {
          const a = free[i] * 3, dx = rest[a] - x, dy = rest[a + 1] - y, dz = rest[a + 2] - z, dn = dx * n[0] + dy * n[1] + dz * n[2];
          const g = v * Math.exp(-(dx * dx + dy * dy + dz * dz - dn * dn) / 0.08);
          vel[a] += n[0] * g; vel[a + 1] += n[1] * g; vel[a + 2] += n[2] * g;
        }
        awake = true; still = 0;
      },
      /** Hangs straight again, at once (only where the picture is cut). */
      reset() { if (awake) flat(); },
    };
  })();
  function goalFrame(z, dir, net) { // dir = +1: net behind the line toward +z
    const g = new THREE.Group(); g.position.z = z; if (dir < 0) g.rotation.y = Math.PI; scene.add(g);
    const bar = (len, axis, x, y, zz, r = 0.06) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 16), white); if (axis === 'x') m.rotation.z = Math.PI / 2; if (axis === 'z') m.rotation.x = Math.PI / 2; m.position.set(x, y, zz); m.castShadow = true; g.add(m); };
    bar(GH, 'y', -GW / 2, GH / 2, 0); bar(GH, 'y', GW / 2, GH / 2, 0); bar(GW + 0.12, 'x', 0, GH, 0);
    bar(GD, 'z', -GW / 2, 0.03, GD / 2, 0.03); bar(GD, 'z', GW / 2, 0.03, GD / 2, 0.03);
    bar(GW, 'x', 0, 0.03, GD, 0.03); bar(GH, 'y', -GW / 2, GH / 2, GD, 0.03); bar(GH, 'y', GW / 2, GH / 2, GD, 0.03);
    bar(GW, 'x', 0, GH, GD, 0.03); bar(GD, 'z', -GW / 2, GH, GD / 2, 0.03); bar(GD, 'z', GW / 2, GH, GD / 2, 0.03);
    g.add(net);
  }
  goalFrame(GOAL_Z, 1, NET.mesh); goalFrame(GOAL2_Z, -1, new THREE.Mesh(netGeometry(), netMat));

  // The ball and the net. A ball is in the goal once it has come through the mouth, and from
  // then on the back, the sides and the roof hold it: each gives like a soft wall (a spring
  // that only pushes and soaks up nearly all of the blow), stiffer the nearer the bars it is
  // hit, and never further than the mesh can go. The back gives half a metre; the sides and
  // the roof hardly at all, because a ball in a bulge of theirs is drawn outside the post or
  // over the bar from in front, and that reads as a ball that went through. It grips: what
  // speed the ball had along the panel is gone with the blow, so it drops where it struck. A
  // ball that meets a panel from outside (the side netting, the roof) is kept out the same way.
  const NB = { in: false, on: [0, 0, 0, 0], v0: [0, 0, 0, 0], mode: [0, 0, 0, 0], near: false, touch: 0, inside: false };
  const NET_SOFT = 8.7, NET_SOAK = 1.5, NET_GRIP = 0.55, NET_RUB = 3;   // spring (1/s) and its damping; friction
  const NET_GIVE = [0.06, 0.9, 0.5], NET_GIVE_SIDE = [0.03, 0.3, 0.07];   // how far it gives: at a bar, more per metre from the bars, at most
  function netFree() { NB.in = false; for (let f = 0; f < 4; f++) NB.on[f] = NB.v0[f] = 0; }
  function netBall(pos, vel, h) {
    const hw = GW / 2;
    let x = pos.x, y = pos.y, z = pos.z - GOAL_Z;
    if (z < -0.5 || z > GD + 1.2 || Math.abs(x) > hw + 1.2 || y > GH + 1.2) { netFree(); return; }   // nowhere near the goal
    if (NB.in) { if (z < 0) NB.in = false; }
    else if (Math.abs(x) < hw && y < GH && z > 0 && z < GD && !(NB.on[0] || NB.on[1] || NB.on[2] || NB.on[3])) {
      // through the mouth; or, where one step was long enough to carry it through a panel, it is against that panel from outside
      const px = x - vel.x * h, py = y - vel.y * h, pz = z - vel.z * h, f = pz >= GD ? 0 : px >= hw ? 1 : px <= -hw ? 2 : py >= GH ? 3 : -1;
      if (f < 0) NB.in = true; else NB.on[f] = 1;
    }
    for (let f = 0; f < 4; f++) {
      x = pos.x; y = pos.y; z = pos.z - GOAL_Z;
      // how far out of the goal past this panel the ball is, and how far from the bars that hold the panel
      const n = f === 0 ? z - GD : f === 1 ? x - hw : f === 2 ? -x - hw : y - GH;
      const e = f === 0 ? Math.min(hw - Math.abs(x), y, GH - y) : f === 3 ? Math.min(hw - Math.abs(x), z, GD - z) : Math.min(z, GD - z, y, GH - y);
      let s = 1;
      if (!NB.in) {
        if (!NB.on[f] && e > 0 && n >= 0 && n < BALL_R) NB.on[f] = 1;
        if (!NB.on[f]) { if (e > 0 && n >= 0 && n < BALL_R + 0.04) NB.near = true; continue; }
        s = -1;
      }
      const d = s * n + BALL_R;   // how deep in the mesh
      if (s < 0 && (d <= -0.02 || e < -BALL_R)) { NB.on[f] = NB.v0[f] = 0; continue; }
      if (d > -0.04) NB.near = true;
      if (d <= 0) { NB.v0[f] = 0; continue; }
      const nx = f === 1 ? 1 : f === 2 ? -1 : 0, ny = f === 3 ? 1 : 0, nz = f === 0 ? 1 : 0;
      let vn = vel.x * nx + vel.y * ny + vel.z * nz;
      if (!NB.v0[f]) NB.v0[f] = Math.max(s * vn, 0.5);
      const give = f ? NET_GIVE_SIDE : NET_GIVE, lim = Math.min(give[2], give[0] + give[1] * Math.max(0, e));
      const k = clamp((0.3 * NB.v0[f]) / lim, NET_SOFT, 90);   // stiff enough to stop it inside what the mesh gives there
      // (the mesh pushes and never pulls: it takes speed off a ball going in and gives a little back, no more)
      const into = s * vn, blow = Math.max(0, into - (into - k * k * d * h) / (1 + 2 * NET_SOAK * k * h));
      let tx = vel.x - nx * vn, ty = vel.y - ny * vn, tz = vel.z - nz * vn;
      const along = Math.hypot(tx, ty, tz), grip = along > 1e-6 ? Math.max(0, 1 - (NET_GRIP * blow) / along) * Math.exp(-NET_RUB * h) : 0;
      vn -= s * blow; tx *= grip; ty *= grip; tz *= grip;
      if (d > lim) {   // as far as the mesh goes here
        const over = (d - lim) * s; pos.x -= nx * over; pos.y -= ny * over; pos.z -= nz * over;
        if (s * vn > 0) { if (s * vn > 1.5) NET.kick(f, pos, vn); vn *= -0.12; }
      }
      vel.set(tx + nx * vn, ty + ny * vn, tz + nz * vn);
      if (d > NB.touch) NB.touch = d;
      if (s > 0) NB.inside = true;
    }
  }
  function updateNet(dt) {
    for (let f = 0; f < 4; f++) NB.mode[f] = NB.in ? 1 : NB.on[f] ? -1 : 0;
    NET.update(dt, ballHolder.position, NB.mode, NB.near);
  }

  // -------------------------------------------------------------- mahalle surroundings
  const postMat = new THREE.MeshStandardMaterial({ color: 0x1b1f18, roughness: 0.6, metalness: 0.5 });
  {
    const fenceMat = new THREE.MeshBasicMaterial({ color: 0x9fbf6a, wireframe: true, transparent: true, opacity: 0.06 });
    const fence = (w, h, x, z, ry) => {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h, Math.round(w * 3), Math.round(h * 3)), fenceMat);
      f.position.set(x, h / 2, z); f.rotation.y = ry; scene.add(f);
      for (let i = 0; i <= w / 4; i++) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, h, 8), postMat); const t = -w / 2 + i * 4; p.position.set(x + Math.cos(ry) * t, h / 2, z - Math.sin(ry) * t); scene.add(p); }
    };
    fence(30, 6, 0, GOAL_Z + 4.5, 0); fence(30, 6, 0, GOAL2_Z - 3, 0); fence(44, 4, -15, -4, Math.PI / 2); fence(44, 4, 15, -4, -Math.PI / 2);
    const label = `STREETBORN  ·  ${env.board}`;
    const board = canvasTex(1024, 64, (g, w, h) => { g.fillStyle = '#0d0d0d'; g.fillRect(0, 0, w, h); g.fillStyle = '#7d9a35'; g.font = '800 italic 34px Inter, sans-serif'; g.textBaseline = 'middle'; const step = Math.max(520, g.measureText(label).width + 80); for (let i = 0; i < 4; i++) g.fillText(label, i * step - 40, h / 2); });
    board.wrapS = THREE.RepeatWrapping; board.repeat.set(1.6, 1);
    const boardMat = new THREE.MeshBasicMaterial({ map: board, toneMapped: false });
    for (const [z, ry] of [[GOAL_Z + 3.8, 0], [GOAL2_Z - 2.4, Math.PI]]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(26, 0.7, 0.1), [postMat, postMat, postMat, postMat, postMat, boardMat]);
      b.position.set(0, 0.35, z); b.rotation.y = ry; scene.add(b);
    }
    // floodlights: the lattice towers (floodlight.glb, Meshy S2), or plain poles without the
    // file; the lamps are unlit white discs in front of the head so the bloom catches them
    const headMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const lamp = new THREE.CircleGeometry(0.24, 12);
    for (const [x, z] of [[-12.5, GOAL_Z + 4], [12.5, GOAL_Z + 4], [-12.5, -6], [12.5, -6], [-12.5, GOAL2_Z - 2], [12.5, GOAL2_Z - 2]]) {
      const head = new THREE.Group(); head.position.set(x, 13.2, z); head.lookAt(0, 0, z * 0.6); scene.add(head);
      if (G.floodlight) {
        // the model is 1.9 high, centred on its origin, head on top facing +z
        const t = G.floodlight.scene.clone(); t.scale.setScalar(14 / 1.9); t.position.set(x, 7, z);
        t.rotation.y = Math.atan2(-x, z * 0.6 - z); scene.add(t);
        head.position.y = 12.9;
        for (let i = 0; i < 12; i++) { const l = new THREE.Mesh(lamp, headMat); l.position.set((i % 4 - 1.5) * 0.66, Math.floor(i / 4) * 0.62 - 0.62, 0.35); head.add(l); }
      } else {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 13, 10), postMat); pole.position.set(x, 6.5, z); scene.add(pole);
        for (let i = 0; i < 6; i++) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.12), headMat); l.position.set((i % 3 - 1) * 0.62, Math.floor(i / 3) * 0.48 - 0.24, 0); head.add(l); }
        const frame = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.15, 0.1), postMat); frame.position.z = -0.08; head.add(frame);
      }
    }
    // apartment blocks with lit windows
    const facade = (seedN) => canvasTex(128, 256, (g, w, h) => {
      seed = seedN; g.fillStyle = '#0b0d0c'; g.fillRect(0, 0, w, h);
      for (let y = 8; y < h - 8; y += 22) for (let x = 8; x < w - 8; x += 20) {
        const r = rnd(); g.fillStyle = r < 0.72 ? '#121512' : r < 0.93 ? '#e8b866' : r < 0.985 ? '#f3e6c8' : '#CFFD5C'; g.globalAlpha = r < 0.72 ? 1 : 0.35 + rnd() * 0.4; g.fillRect(x, y, 12, 14); g.globalAlpha = 1;
      }
    });
    const tex = [facade(11), facade(29), facade(57)];
    const blocks = [[-20, 26, 9, 18], [-9, 30, 10, 24], [3, 27, 8, 15], [14, 31, 11, 21], [25, 25, 9, 13], [-27, 14, 7, 12], [28, 12, 8, 16], [-30, 0, 8, 10], [31, -2, 7, 14],
      [-24, -30, 10, 16], [-10, -33, 9, 22], [4, -31, 11, 14], [18, -32, 9, 19], [29, -22, 8, 12], [-30, -16, 8, 14]];
    blocks.forEach(([x, z, w, h], i) => {
      const t = tex[i % 3].clone(); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(w / 4, h / 7); t.needsUpdate = true;
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 7), new THREE.MeshStandardMaterial({ color: 0x0c0e0d, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.55, roughness: 1 }));
      m.position.set(x, h / 2, z); m.lookAt(0, h / 2, 0); scene.add(m);
    });
  }

  // terraces and crowd behind the fences (stands.js)
  // (the training pitch is empty: no terraces to build, animate or draw)
  const stands = env.training ? { cheer() {}, update() {} } : buildStands(scene, { goalZ: GOAL_Z, goal2Z: GOAL2_Z, kit: env.kit || '#CFFD5C', board: env.board, away: env.away, fans: G.fans || [], module: G.stand, canvasTex, seed: 5 });

  // -------------------------------------------------------------- particles: confetti + trail + cue ring
  const CONF = 320;
  const confMesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.07, 0.04), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false }), CONF);
  const confData = Array.from({ length: CONF }, () => ({ p: V(0, -10, 0), v: V(), r: new THREE.Euler(), w: V(), life: 0 }));
  { const cols = [0xCFFD5C, 0xDEFE83, 0xffffff, 0x9BBF43]; for (let i = 0; i < CONF; i++) confMesh.setColorAt(i, new THREE.Color(cols[i % 4])); }
  confMesh.frustumCulled = false; scene.add(confMesh);
  const dummy = new THREE.Object3D();
  let confLive = 0;   // seconds until the last piece has landed and faded; 0 = nothing to update
  const HIDDEN = V(0, -10, 0);
  function burst(at, n = CONF, up = 6) {
    confLive = 4;
    for (let i = 0; i < n; i++) { const c = confData[i]; c.p.copy(at); c.v.set((Math.random() - 0.5) * 7, up * (0.6 + Math.random() * 0.8), (Math.random() - 0.5) * 7); c.w.set(Math.random() * 12, Math.random() * 12, Math.random() * 12); c.life = 2.6 + Math.random(); }
  }
  function updateConfetti(dt) {
    if (confLive <= 0) return;
    confLive -= dt;
    for (let i = 0; i < CONF; i++) {
      const c = confData[i];
      if (c.life > 0) { c.life -= dt; c.v.y -= 6 * dt; c.v.multiplyScalar(1 - 1.6 * dt); c.p.addScaledVector(c.v, dt); c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt; if (c.p.y < 0.02) { c.p.y = 0.02; c.v.set(0, 0, 0); } }
      dummy.position.copy(c.life > 0 ? c.p : HIDDEN); dummy.rotation.copy(c.r); dummy.updateMatrix(); confMesh.setMatrixAt(i, dummy.matrix);
    }
    confMesh.instanceMatrix.needsUpdate = true;
  }
  const TRAIL = 22;
  const glowTex = canvasTex(64, 64, (g, w) => { const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); gr.addColorStop(0, 'rgba(230,255,170,1)'); gr.addColorStop(1, 'rgba(207,253,92,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); });
  const trail = Array.from({ length: TRAIL }, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, toneMapped: false })); scene.add(s); return s; });
  const trailPts = [];
  let trailFade = 1;
  const ringTex = canvasTex(128, 128, (g, w) => { g.strokeStyle = '#CFFD5C'; g.lineWidth = 9; g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 10, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 0.35; g.lineWidth = 22; g.stroke(); });
  const cue = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, opacity: 0 }));
  cue.scale.setScalar(0.5); cue.renderOrder = 11; scene.add(cue);
  // the marked teammate in a pass moment: a red ring at the marker's feet
  const markTex = canvasTex(128, 128, (g, w) => { g.strokeStyle = '#FF7A66'; g.lineWidth = 10; g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 12, 0, Math.PI * 2); g.stroke(); });
  const openTex = canvasTex(128, 128, (g, w) => { g.strokeStyle = '#CFFD5C'; g.lineWidth = 10; g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 12, 0, Math.PI * 2); g.stroke(); });
  const floorRing = (tex) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false })); m.rotation.x = -Math.PI / 2; m.position.y = 0.02; m.visible = false; scene.add(m); return m; };
  const mateRings = [floorRing(openTex), floorRing(openTex)];
  const markRing = floorRing(markTex);

  // -------------------------------------------------------------- drill targets (hedef şut)
  // Rings hanging in the goal mouth. The screen owns the rules (packages/economy drills.ts)
  // and sends each ball's targets in goal units; a swinging one follows the same triangle
  // wave as hedefX() there, on the drill clock (ms since the round began).
  const targetTex = (rgb) => canvasTex(256, 256, (g, w) => {
    const c = w / 2; g.clearRect(0, 0, w, w);
    g.fillStyle = `rgba(${rgb},0.1)`; g.beginPath(); g.arc(c, c, c - 8, 0, 7); g.fill();
    g.strokeStyle = `rgb(${rgb})`; g.lineWidth = 12; g.beginPath(); g.arc(c, c, c - 10, 0, 7); g.stroke();
    g.lineWidth = 6; g.globalAlpha = 0.7; g.beginPath(); g.arc(c, c, c * 0.52, 0, 7); g.stroke();
    g.globalAlpha = 1; g.fillStyle = `rgb(${rgb})`; g.beginPath(); g.arc(c, c, c * 0.14, 0, 7); g.fill();
  });
  const TARGET_TEX = { lime: targetTex('207,253,92'), gold: targetTex('255,211,106') };
  const targets = [0, 1, 2].map(() => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshBasicMaterial({ map: TARGET_TEX.lime, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    m.visible = false; m.renderOrder = 9; scene.add(m);
    return { m, d: null, pop: -1 };
  });
  let drillT0 = 0;
  const drillNow = () => Math.round(performance.now() - drillT0);
  const targetX = (d, t) => { if (!d.amp) return d.x; const ph = (t + d.phase) % d.period, u = ph * 2 < d.period ? ph * 2 : 2 * d.period - ph * 2; return d.x - d.amp + Math.trunc((2 * d.amp * u) / d.period); };
  function setTargets(list) {
    targets.forEach((tg, i) => {
      const d = list && list[i]; tg.d = d || null; tg.pop = -1; tg.m.visible = !!d;
      if (d) { tg.m.material.map = d.gold ? TARGET_TEX.gold : TARGET_TEX.lime; tg.m.material.opacity = 1; }
    });
  }
  function updateTargets(rdt, time) {
    const t = S.drillAt ?? drillNow();   // they hold still from the moment the stroke is read
    for (const tg of targets) {
      if (!tg.d) continue;
      const r = (tg.d.r / 1000) * (GW / 2);
      tg.m.position.set(-(targetX(tg.d, t) / 1000) * (GW / 2), (tg.d.y / 1000) * GH, GOAL_Z - 0.04);
      if (tg.pop >= 0) { // hit: it bursts outward and is gone
        tg.pop += rdt / 0.28; tg.m.scale.setScalar(r * (1 + tg.pop * 0.7)); tg.m.material.opacity = Math.max(0, 1 - tg.pop);
        if (tg.pop >= 1) { tg.d = null; tg.m.visible = false; }
      } else tg.m.scale.setScalar(r * (1.01 + Math.sin(time * 4 + tg.m.position.x) * 0.02));   // the drawn edge stays at the size the rules use
    }
  }
  // Where a ball that hit nothing crossed the plane of the targets: a ring its own size that
  // stays a moment, so the eye can check the miss against the target.
  const ballMark = new THREE.Mesh(new THREE.RingGeometry(BALL_R * 0.8, BALL_R * 1.05, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  ballMark.renderOrder = 10; ballMark.visible = false; scene.add(ballMark);
  function updateBallMark(rdt) {
    if (!ballMark.visible) return;
    ballMark.material.opacity -= rdt / 0.9;
    if (ballMark.material.opacity <= 0) ballMark.visible = false;
  }
  /** The ball is at the goal plane: the target it hit bursts, or it leaves its mark. */
  function drillLand() {
    const h = S.drillShot; if (!h) return;
    if (h.hit === null || h.hit === undefined) {
      if (flight.outcome === 'goal') { ballMark.position.set(flight.p1.x, flight.p1.y, GOAL_Z - 0.04); ballMark.material.opacity = 0.9; ballMark.visible = true; }
      return;
    }
    const tg = targets[h.hit]; if (tg && tg.d) tg.pop = 0;
    burst(ballHolder.position.clone(), h.gold ? 150 : 70, 3);
    shake = reduced ? 0 : h.combo >= 3 ? 0.14 : 0.06; buzz(h.combo >= 3 ? [20, 30, 40] : 18);
  }

  // -------------------------------------------------------------- aim reticle
  const reticle = new THREE.Group();
  {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.27, 48), new THREE.MeshBasicMaterial({ color: 0xCFFD5C, transparent: true, opacity: 0.95, toneMapped: false, side: THREE.DoubleSide, depthTest: false }));
    const dotM = new THREE.Mesh(new THREE.CircleGeometry(0.05, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, depthTest: false, side: THREE.DoubleSide }));
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.33, 48), new THREE.MeshBasicMaterial({ color: 0xCFFD5C, transparent: true, opacity: 0.35, toneMapped: false, depthTest: false, side: THREE.DoubleSide }));
    reticle.add(ring, dotM, halo); reticle.renderOrder = 10; reticle.children.forEach((c) => (c.renderOrder = 10));
    reticle.position.set(1.4, 1.3, GOAL_Z - 0.05); reticle.visible = false; scene.add(reticle);
  }
  const aim = V2(1.4, 1.3);
  // swipe controls: the ring takes the colour of the power the stroke has right now
  const RETICLE_TONE = { weak: 0x9BBF43, good: 0xffffff, perfect: 0xffffff, over: 0xFF7A66 };
  function toneReticle(q) { const c = q ? RETICLE_TONE[q] : 0xCFFD5C; reticle.children[0].material.color.setHex(c); reticle.children[2].material.color.setHex(c); }

  // -------------------------------------------------------------- models
  const prep = (o, shadow = true) => o.traverse((m) => {
    if (!m.isMesh) return;
    cleanSkin(m);
    m.castShadow = shadow; m.receiveShadow = true; m.frustumCulled = false;
    if (m.material && m.material.isMeshStandardMaterial && m.material.metalnessMap) { m.material.metalness = 0; m.material.envMapIntensity = 1; }
  });
  // every model is a copy: the parsed files are shared with the rest of the app
  const copy = (g) => SkeletonUtils.clone(g.scene);
  // a bone by name, looked up once (getObjectByName walks the whole model every call)
  const boneCache = new WeakMap();
  const bone = (model, name) => {
    let m = boneCache.get(model); if (!m) boneCache.set(model, (m = {}));
    return m[name] || (m[name] = model.getObjectByName(name));
  };
  const heroM = copy(G.hero), keeperM = copy(G.keeper);
  const mateMs = (G.mates || []).map(copy);
  // their players: rival.glb, then the three other rivals (rival2-4), in their graphite kit
  const rivalMs = [copy(G.rival), ...(G.opps || []).map(copy)];
  // rest data before anything animates
  const R = { street: rigInfo(heroM), streetSrc: rigInfo(G['anim-street-idle'].scene), keeperSrc: rigInfo(G['anim-slide'].scene) };
  const mateRigs = mateMs.map(rigInfo), rivalRigs = rivalMs.map(rigInfo);
  const clip = (f) => G[f].animations[0];
  // idle and cheer turn the body around on the spot; lock their facing so characters stay put
  const C = { idle: lockYaw(clip('anim-street-idle')), kick: clip('anim-kick'), cheer: subclip(lockYaw(clip('anim-cheer')), CHEER_FROM, CHEER_TO, 'cheer'), run: clip('anim-run'), slide: clip('anim-slide'), leap: clip('anim-leap') };
  const readySrc = subclip(C.leap, 0, 0.25, 'ready');

  class Actor {
    constructor(model, clips) { this.model = model; this.mixer = new THREE.AnimationMixer(model); this.A = {}; for (const k in clips) this.A[k] = this.mixer.clipAction(clips[k]); this.cur = null; }
    update(dt) {
      if (!this.guard) this.guard = new PoseGuard(this.model);
      this.guard.restore(); this.mixer.update(dt); this.guard.capture();
      // standing around, the arms hang by the body (the clip holds them out like a doll's)
      const idle = this.A.idle;
      if (idle && idle.isRunning()) {
        if (!this.bones) { this.bones = {}; this.model.traverse((o) => { if (o.isBone) this.bones[o.name] = o; }); }
        tuckArms(this.bones, idle.getEffectiveWeight() * 0.85);
      }
      // a one-shot clip that has played out hands over (a clamped last frame is a statue)
      if (this.next && this.cur && this.cur.paused) { const n = this.next; this.play(n.name, n.opts); }
    }
    /** `then`: the looping clip to go to once this one-shot clip has played out (and how: thenOpts). */
    play(name, { fade = 0.2, loop = true, from = 0, speed = 1, then = null, thenOpts = { fade: 0.35 } } = {}) {
      const a = this.A[name];
      this.next = then && !loop ? { name: then, opts: thenOpts } : null;
      if (loop && this.cur === a && a.isRunning()) { a.timeScale = speed; return a; }   // already playing: a reset would snap the pose
      a.reset(); a.setLoop(loop ? (name === 'cheer' || (this.pingpong && this.pingpong.has(name)) ? THREE.LoopPingPong : THREE.LoopRepeat) : THREE.LoopOnce, loop ? Infinity : 1); a.clampWhenFinished = !loop;
      a.timeScale = speed; a.time = from; a.setEffectiveWeight(1); a.play();
      if (this.cur && this.cur !== a) this.cur.crossFadeTo(a, fade, false);
      this.cur = a; return a;
    }
    snap(name, opts) { this.mixer.stopAllAction(); this.cur = null; this.next = null; return this.play(name, opts); }
  }
  // where a bone is (model space) at clip time t, e.g. the kicking foot at contact
  function boneAt(model, rig, c, t, bone) {
    const mx = new THREE.AnimationMixer(model); const a = mx.clipAction(c); a.play(); mx.setTime(t);
    model.position.set(0, 0, 0); model.rotation.set(0, 0, 0); model.updateMatrixWorld(true);
    const p = rig.bones[bone].getWorldPosition(V());
    a.stop(); mx.uncacheRoot(model); return p;
  }

  // hero: our player in his kit. Street clips are retargeted from the street rig, keeper clips from the keeper's
  env.tint(heroM); mateMs.forEach((m) => env.tint(m)); rivalMs.slice(1).forEach((m) => env.tint(m, 'graphite'));
  prep(heroM); scene.add(heroM);
  const kickClip = lockYaw(C.kick, { hips: false, inPlace: false });
  const heroSlide = retarget(lockYaw(C.slide, { hips: false, inPlace: false }), R.keeperSrc, R.street, { name: 'slide' });
  const rh = (c, name) => retarget(c, R.streetSrc, R.street, { name });
  const heroKick = rh(kickClip, 'kick');
  const hero = new Actor(heroM, {
    idle: rh(C.idle, 'idle'), kick: heroKick, kickL: mirror(heroKick, R.street, 'kickL'), cheer: rh(C.cheer, 'cheer'), run: rh(C.run, 'run'),
    jockey: retarget(readySrc, R.keeperSrc, R.street, { name: 'jockey', inPlace: true }),
    slideR: heroSlide, slideL: mirror(heroSlide, R.street, 'slideL'),
  });
  hero.A.jockey.timeScale = 0.4;
  hero.pingpong = new Set(['jockey']);   // a held stance, not a cycle: rock back and forth instead of jumping to the start
  // (the cheer is cut the same way on every Actor: it pumps up and down, it does not restart)
  const heroFoot = boneAt(heroM, R.street, hero.A.kick.getClip(), KICK_CONTACT, 'RightToeBase');
  const heroSlideFoot = { R: boneAt(heroM, R.street, hero.A.slideR.getClip(), SLIDE_CONTACT, 'RightFoot'), L: boneAt(heroM, R.street, hero.A.slideL.getClip(), SLIDE_CONTACT, 'LeftFoot') };

  // teammates for pass moments: they stand, take one touch at goal and celebrate
  const mates = mateMs.map((m, i) => {
    prep(m); m.visible = false; scene.add(m);
    const rig = mateRigs[i], r = (c, name) => retarget(c, R.streetSrc, rig, { name });
    const a = new Actor(m, { idle: r(C.idle, 'idle'), kick: r(kickClip, 'kick'), cheer: r(C.cheer, 'cheer'), run: r(C.run, 'run') });
    return { m, a, rig, run: runCycle(m, rig, a.A.run.getClip()), foot: boneAt(m, rig, a.A.kick.getClip(), KICK_CONTACT, 'RightToeBase'), feet: new FootLock(rig), ground: new GroundClamp(m) };
  });

  // rivals: the other mahalle's forward in a defense moment, the marker in a pass moment. A
  // different one each time (useRival); only one is on the pitch at once
  const RUN_SPEED = 4.4;                        // the forward's carry speed, m/s
  const hurdleSrc = subclip(C.leap, 0.3, 1.5, 'hurdle');
  const rivals = rivalMs.map((m, i) => {
    prep(m); m.visible = false; scene.add(m);
    const rig = rivalRigs[i], rt = (c, src, name, o = {}) => retarget(c, src, rig, { name, ...o });
    const a = new Actor(m, {
      idle: rt(C.idle, R.streetSrc, 'idle'), run: rt(C.run, R.streetSrc, 'run'), kick: rt(kickClip, R.streetSrc, 'kick'),
      cheer: rt(C.cheer, R.streetSrc, 'cheer'), hurdle: rt(hurdleSrc, R.keeperSrc, 'hurdle', { inPlace: true }),
    });
    const run = runCycle(m, rig, a.A.run.getClip());
    return { m, a, rig, run, RUN: RUN_SPEED / run.ground, foot: boneAt(m, rig, a.A.kick.getClip(), KICK_CONTACT, 'RightToeBase'), feet: new FootLock(rig), ground: new GroundClamp(m) };
  });
  // the one on the pitch: his model, actor, kick foot, run cycle, clip speed that makes his boots grip, foot lock, ground clamp
  let rivalM, rival, rivalFoot, rivalRun, RIVAL_RUN, rivalFeet, rivalGround;
  function useRival(i) {
    rivals.forEach((x) => (x.m.visible = false));
    ({ m: rivalM, a: rival, foot: rivalFoot, run: rivalRun, RUN: RIVAL_RUN, feet: rivalFeet, ground: rivalGround } = rivals[i % rivals.length]);
    rivalFeet.reset();
  }
  useRival(0);
  // the hurdle is a standing jump: start it as the boots leave the turf and run on from the
  // landing, so the feet never stand still on a body that keeps running
  const HURDLE_OFF = 0.26, HURDLE_LAND = 0.93;

  // run cycle on a rig: how fast the planted boot pushes back at clip speed 1 (so ground speed
  // and leg speed can match: no skating), and when/where the right boot is furthest forward
  // (the dribble touch)
  function runCycle(model, rig, c) {
    const mx = new THREE.AnimationMixer(model); const a = mx.clipAction(c); a.play();
    const N = 80, sam = [];
    for (let i = 0; i <= N; i++) {
      mx.setTime((c.duration * i) / N); model.position.set(0, 0, 0); model.rotation.set(0, 0, 0); model.updateMatrixWorld(true);
      sam.push({ t: (c.duration * i) / N, R: rig.bones.RightToeBase.getWorldPosition(V()), L: rig.bones.LeftToeBase.getWorldPosition(V()) });
    }
    a.stop(); mx.uncacheRoot(model);
    const push = (k) => { // mean backward speed of a foot while it is on the ground
      const minY = Math.min(...sam.map((s) => s[k].y)); let d = 0, t = 0;
      for (let i = 1; i < sam.length; i++) if (sam[i][k].y < minY + 0.035 && sam[i - 1][k].y < minY + 0.035) { d += sam[i - 1][k].z - sam[i][k].z; t += sam[i].t - sam[i - 1].t; }
      return t > 0 ? d / t : 3;
    };
    const touch = sam.reduce((b, s) => (s.R.z > b.R.z ? s : b));
    // (a clip whose boots do not travel must not root him to the spot: he runs at this speed, and a striker
    // who cannot run never reaches the ball)
    const ground = (push('R') + push('L')) / 2;
    return { dur: c.duration, ground: ground > 0.5 ? ground : 3, touchT: touch.t, toe: touch.R.clone() };
  }
  const heroGround = new GroundClamp(heroM);       // skin never under the turf
  const heroFeet = new FootLock(R.street);         // planted boots do not skate
  const heroRun = runCycle(heroM, R.street, hero.A.run.getClip());

  // keeper (Meshy kaleci-v2): procedural dives on its own rig
  prep(keeperM);
  // he gets up from a dive with the get-up at the end of the slide clip (it lies on its left side there)
  const keeperRig = rigInfo(keeperM);
  const keeper = new Keeper(keeperM, retarget(C.leap, R.keeperSrc, keeperRig, { name: 'leap' }),
    retarget(subclip(C.slide, GETUP_FROM, C.slide.duration, 'getup'), R.keeperSrc, keeperRig, { name: 'getup' }));
  scene.add(keeper.root);

  // free kick wall: three of their players, standing, no two alike (rival2-4 when there are)
  const wall = [0, 1, 2].map((i) => {
    const r = rivals[(i + 1) % rivals.length];
    const m = SkeletonUtils.clone(r.m); prep(m); m.visible = false; scene.add(m);
    const a = new Actor(m, { idle: r.a.A.idle.getClip() }); a.play('idle', { from: i * 1.3, speed: 0.9 + i * 0.07 });
    return { m, a, feet: new FootLock(rigFor(m, r.rig)) };
  });

  // fans behind the fences: skinned copies of the four fan models (the terraces behind them
  // are the same models, instanced) with the street idle and cheer clips. Ours wear our kit,
  // one in three in white; theirs graphite and white. Clones share meshes and textures
  const fans = [];
  {
    const kinds = (G.fans || []).map((g, i) => {
      const rig = rigInfo(g.scene), r = (c, name) => retarget(c, R.streetSrc, rig, { name });
      return { g, rig, size: i === 3 ? 0.84 : 1, clips: { idle: r(C.idle, 'idle'), cheer: r(C.cheer, 'cheer') } };
    });
    // six, not more: each is a full skinned character, and the terraces behind them are full
    const spots = [[-4.6, GOAL_Z + 5.4, 'us'], [-2.9, GOAL_Z + 5.7, 'them'], [1.4, GOAL_Z + 5.6, 'us'], [3.6, GOAL_Z + 5.3, 'us'],
      [-3.6, GOAL2_Z - 4, 'them'], [2.6, GOAL2_Z - 4, 'them']];
    const n = { us: 0, them: 0 };
    if (kinds.length) spots.forEach(([x, z, team], i) => {
      const k = n[team]++, f = kinds[(i * 3) % kinds.length];
      const m = SkeletonUtils.clone(f.g.scene); prep(m, false);
      env.tint(m, team === 'us' ? (k % 3 === 1 ? 'white' : undefined) : (k % 2 ? 'white' : 'graphite'));
      m.position.set(x, 0, z); m.rotation.y = Math.atan2(-x * 0.3, (z > 0 ? -1 : 1)); m.scale.setScalar(f.size);
      scene.add(m);
      const a = new Actor(m, f.clips); a.play('idle', { from: (i * 0.9) % 4, speed: 0.8 + (i % 3) * 0.12 });
      fans.push({ a, team, feet: new FootLock(rigFor(m, f.rig)) });
    });
  }
  // The cheer clip starts and ends with the arms down and has them overhead in between. Fans
  // play it once from the start and go back to idle only once the arms are down again: a
  // crossfade between arms-up and arms-down (~170° apart) flips the shoulders mid-blend.
  const CHEER_DOWN = 6.5;
  function fansCheer(team, amount = 1) { stands.cheer(team, amount); fans.forEach((f, i) => { if (f.team !== team || f.a.cur === f.a.A.cheer) return; f.a.play('cheer', { fade: 0.3, loop: false, from: (i * 0.11) % 0.3, speed: 1.2 + (i % 3) * 0.08 }); }); }
  function fansCalm() { fans.forEach((f, i) => { if (f.a.cur === f.a.A.cheer && f.a.cur.time > CHEER_DOWN) f.a.play('idle', { fade: 0.6, from: i % 4, speed: 0.8 + (i % 3) * 0.12 }); }); }

  const ball = copy(G.ball); prep(ball);
  { ball.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(ball); const s = (BALL_R * 2) / Math.max(...b.getSize(V()).toArray()); ball.scale.setScalar(s); }
  const ballHolder = new THREE.Group(); ballHolder.add(ball); scene.add(ballHolder);
  const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.16, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
  ballShadow.rotation.x = -Math.PI / 2; scene.add(ballShadow);

  // -------------------------------------------------------------- camera rig
  const camPos = V(9, 3, 0), camLook = V(0, 1, GOAL_Z - 2);
  const camTarget = { pos: camPos.clone(), look: camLook.clone(), k: 3 };
  const camAvoid = V(), CAM_CLEAR = 1.5;
  let shake = 0, fovTarget = 48, worldScale = 1, slowTimer = 0;
  function celebrateCam(time) { // slow orbit round the scorer, starting just off his face
    const m = S.star || heroM, a = 0.5 + (time - S.celebrateAt) * 0.3 + (m === heroM ? shot.yaw : m.rotation.y);
    camTarget.pos.set(m.position.x + Math.sin(a) * 3.2, 1.45, m.position.z + Math.cos(a) * 3.2); camTarget.look.set(m.position.x, 1.15, m.position.z);
  }
  /** How far back the camera has to be for `half` metres either side of its target to be in the picture. */
  const fitDist = (half, min, max) => clamp(half / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect), min, max);
  function camTo(pos, look, k = 2.6) { camTarget.pos.copy(pos); camTarget.look.copy(look); camTarget.k = k; }

  // -------------------------------------------------------------- moment state
  const S = { phase: 'menu', t: 0, shots: 0, freekicks: 0, defenses: 0, marks: 0, first: true, camCuts: 0 };
  const flight = { active: false, u: 0, D: 0.6, p0: V(), c: V(), p1: V(), vel: V(), at: V(), mode: 'curve', outcome: null, resolved: false, spin: V(), held: false, by: 'us', free: 0, stuck: false };
  const shot = { B0: V(), dir: V(), right: V(), R: V(), start: V(), ctrl: V(), yaw: 0 };
  // What the screen is told. A handler that throws (the engine refusing an input, a screen that
  // is going away) must not take the frame down with it: the scene carries on and ends the
  // moment on its own.
  const log = (what, e) => { const msg = `${what}: ${String((e && e.stack) || e).slice(0, 400)}`; try { (env.log || console.warn)(msg); } catch (x) { /* nowhere to say it */ } };
  const emit = (name, ...a) => { try { const f = on[name]; if (f) f(...a); } catch (e) { log(`on.${name}`, e); } };
  const setPhase = (p) => { S.phase = p; emit('phase', p); };
  // One moment at a time. It is live from start() until it reports `done`, which it does
  // exactly once: whatever goes wrong on the way, the match behind the scene only moves on
  // when it hears it, and must never hear it twice.
  const M = { live: false, t: 0, max: 45 };
  // The player's answer. 'open': the scene is reading the screen. 'sent': the answer has been
  // read and reported (on.swipe); our player acts on it at once while the screen asks the
  // engine, and the verdict comes back through shoot(), passTo() or tackle(). On a phone that
  // question crosses the WebView bridge twice, so nothing here assumes it is quick: the action
  // runs up to the point where the outcome has to show and holds there, and if no verdict
  // comes at all the moment ends with the outcome that leaves the score alone. 'told': the
  // verdict is in. A second answer in the same moment is never read.
  const IN = { state: 'idle', hold: 0, input: null };
  const VERDICT_MAX = 2.5;   // real seconds at the hold point before the scene stops waiting for the screen
  function commit(input, silent) {
    IN.state = 'sent'; IN.hold = 0; IN.input = input;
    if (!silent) emit('swipe', input);
  }
  const done = () => {
    if (!M.live) return;
    M.live = false; IN.state = 'idle';
    timers.forEach((t) => (t.dead = true)); timers.length = 0;
    dropStroke(); setPhase('done'); emit('done');
  };

  function startMoment(m) {
    timers.forEach((t) => (t.dead = true)); timers.length = 0;   // nothing from the last moment carries over
    heroFeet.reset(); rivalFeet.reset();
    fans.forEach((f, i) => { if (f.a.cur !== f.a.A.idle) { f.a.snap('idle', { from: i % 4, speed: 0.8 + (i % 3) * 0.12 }); f.feet.reset(); } });
    resetScene();
    const first = S.first; S.first = false;
    M.live = true; M.t = 0; IN.state = 'idle'; IN.input = null; IN.hold = 0;
    S.drill = m.drill || null; S.drillShot = null; S.drillAt = null;
    if (S.drill && S.drill.now !== undefined) drillT0 = performance.now() - S.drill.now;
    setTargets(S.drill && S.drill.targets);
    trail.forEach((sp) => sp.material.color.setHex(S.drill && S.drill.fire ? 0xffc04a : 0xffffff));
    keeper.root.visible = !(S.drill && S.drill.targets);
    S.swipe = !!m.swipe; S.early = null; S.shotKind = m.kind === 'shot' || m.kind === 'freekick' || m.kind === 'penalty'; S.kind = S.shotKind ? 'shot' : m.kind; S.run = null; dropStroke(); toneReticle(null);
    // the lens of this kind of moment, at once where the picture is cut (a drill's next ball follows without a cut: there it eases)
    fovTarget = S.shotKind ? 46 : m.kind === 'pass' ? 52 : 50; if (first || cut.v > 0.5) snapFov(fovTarget);
    lens.want = 0; lens.snap = first || cut.v > 0.5;
    if (S.shotKind) setupShot(m, first);
    else if (m.kind === 'pass') setupPass(m);
    else setupDefense(m);
  }
  function resetScene() {
    flight.active = false; flight.held = false; flight.resolved = false; trailPts.length = 0; trailFade = 1;
    slowTimer = 0; worldScale = 1; reticle.visible = false; ballMark.visible = false; cue.material.opacity = 0; netFree(); if (cut.v > 0.5) NET.reset();   // (behind a cut the net hangs straight again; the next ball of a drill comes without one, and there it swings on)
    ball.rotation.set(0, 0, 0); D.active = false; P.active = false; S.star = null; S.stride = null; gauge.on = false;
    mates.forEach((x) => { x.m.visible = false; x.feet.reset(); }); mateRings.forEach((r) => (r.visible = false)); markRing.visible = false;
    wall.forEach((x) => (x.m.visible = false)); S.wall = false; S.passFrom = null;
  }

  // -------------------------------------------------------------- the 2D layer: the finger's stroke and the timing gauge
  // The gauge is the engine's timing bar (0..1, the white stretch is the timed window round
  // 0.75, its bright middle the perfect one) drawn where the player is already looking: over
  // the goal for a shot, over the open teammate for a pass, over their forward for a slide. It
  // used to be a bar and a ring at the bottom of the screen, under the thumb that was
  // swiping, set from the scene sixty times a second across the bridge on a phone.
  const ZONE = [0.6, 0.9], BAND = [0.69, 0.81];
  const gauge = { on: false, v: 0, x: 0, y: 0, shake: 0, hot: 0, warn: false, arrow: 0 };
  const HUD = { top: (env.hud && env.hud.top) || 0, bottom: (env.hud && env.hud.bottom) || 0 };
  const ink = document.createElement('canvas');
  ink.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  host.appendChild(ink);
  const ictx = ink.getContext('2d'), INK_DPR = Math.min(window.devicePixelRatio || 1, 2);
  let inkOn = false;
  function sizeInk() { ink.width = Math.round(W * INK_DPR); ink.height = Math.round(H * INK_DPR); inkOn = true; }
  sizeInk();
  // What the gauge is pinned to (a point of the world), its value and how far above the point
  // it is drawn (px). The screen's own rows (the score, the coach's line) lie over the top of
  // the picture: where the gauge of a shot or a pass would be under them, the whole picture is
  // moved down to clear them. That is a shift of the lens, not a camera move, and within a
  // moment it only grows, so the picture never bobs.
  const pin = { at: V(), v: 0, lift: 0, arrow: 0, shift: false }, lens = { v: 0, want: 0, snap: false, on: false }, GAUGE_CLEAR = 54;
  function gaugePin() {
    if (S.shotKind) {
      if (S.phase !== 'intro' && S.phase !== 'aim') return null;
      pin.at.set(0, GH, GOAL_Z); pin.v = S.run ? S.run.g : 0; pin.lift = 52; pin.arrow = 0; pin.shift = true;
    } else if (S.kind === 'pass') {
      const x = P.mates[P.open]; if (!x || (S.phase !== 'pass-intro' && S.phase !== 'pass')) return null;
      pin.at.copy(x.m.position).setY(1.9); pin.v = tri(P.t, PASS_PERIOD); pin.lift = 48; pin.arrow = 0; pin.shift = true;
    } else {
      if (!D.active || S.phase !== 'defend') return null;
      // over the forward's head, then out to the side he drops his shoulder to, with an arrow in it
      const k = smooth(0, 1, D.dip);
      pin.at.set(D.x + D.s * 0.85 * k, 1.95 - 0.55 * k, D.z); pin.v = defTiming(heroM.position.z - D.z) / 1000; pin.lift = 44 * (1 - k); pin.arrow = D.s * k; pin.shift = false;
    }
    return pin;
  }
  function placeGauge(p, show) {
    tmp.copy(p.at).project(camera);
    const top = HUD.top + GAUGE_CLEAR, py = (-tmp.y * 0.5 + 0.5) * H - p.lift;
    if (p.shift) lens.want = Math.max(lens.want, clamp(top - (py - lens.v), 0, H * 0.09));
    const x = clamp((tmp.x * 0.5 + 0.5) * W, 50, W - 50), y = clamp(py, top, H - HUD.bottom - 70);
    const was = gauge.on; gauge.on = show && tmp.z < 1; gauge.v = p.v; gauge.arrow = p.arrow;
    // it follows what it is pinned to without trembling with every step he takes
    if (was && gauge.on) { gauge.x += (x - gauge.x) * 0.35; gauge.y += (y - gauge.y) * 0.35; } else { gauge.x = x; gauge.y = y; if (!was) gauge.hot = 0; }
  }
  function updateLens(rdt) {
    if (lens.snap) { lens.v = lens.want; lens.snap = false; } else lens.v += (lens.want - lens.v) * Math.min(1, rdt * 5);
    if (lens.v > 0.3) { camera.setViewOffset(W, H, 0, -lens.v, W, H); lens.on = true; }
    else if (lens.on) { camera.clearViewOffset(); lens.on = false; lens.v = 0; }
  }
  function drawGauge(rdt) {
    const R = 27, a0 = -Math.PI / 2, ang = (p) => a0 + p * Math.PI * 2, v = clamp(gauge.v, 0, 1);
    const inZone = v >= ZONE[0] && v <= ZONE[1], inBand = v >= BAND[0] && v <= BAND[1];
    gauge.hot += ((inZone ? 1 : 0) - gauge.hot) * Math.min(1, rdt * 14);
    if (gauge.shake > 0) gauge.shake = Math.max(0, gauge.shake - rdt);
    const x = gauge.x + (gauge.shake > 0 ? Math.sin(gauge.shake * 60) * 5 * (gauge.shake / 0.35) : 0), y = gauge.y, k = 1 + gauge.hot * 0.14 + (inBand ? 0.06 : 0);
    // the hand: lime until the white, white in it, red once it is past (or when a pass has been held too long)
    const late = gauge.warn || v > ZONE[1], tone = late ? '#FF7A66' : inZone ? '#ffffff' : '#CFFD5C';
    ictx.save(); ictx.translate(x, y); ictx.scale(k, k);
    ictx.fillStyle = 'rgba(13,13,13,0.7)'; ictx.beginPath(); ictx.arc(0, 0, R + 10, 0, 7); ictx.fill();
    if (gauge.hot > 0.02) { ictx.lineWidth = 3; ictx.strokeStyle = `rgba(207,253,92,${(gauge.hot * 0.85).toFixed(2)})`; ictx.beginPath(); ictx.arc(0, 0, R + 11.5, 0, 7); ictx.stroke(); }   // now
    ictx.lineWidth = 8; ictx.lineCap = 'butt';
    ictx.strokeStyle = 'rgba(255,255,255,0.18)'; ictx.beginPath(); ictx.arc(0, 0, R, 0, 7); ictx.stroke();
    ictx.strokeStyle = `rgba(255,255,255,${(0.62 + gauge.hot * 0.38).toFixed(2)})`; ictx.beginPath(); ictx.arc(0, 0, R, ang(ZONE[0]), ang(ZONE[1])); ictx.stroke();
    ictx.lineWidth = 12; ictx.strokeStyle = '#ffffff'; ictx.beginPath(); ictx.arc(0, 0, R, ang(BAND[0]), ang(BAND[1])); ictx.stroke();
    ictx.lineWidth = 4.5; ictx.lineCap = 'round'; ictx.strokeStyle = tone; ictx.globalAlpha = 0.9;
    if (v > 0.004) { ictx.beginPath(); ictx.arc(0, 0, R - 10, a0, ang(v)); ictx.stroke(); }
    ictx.globalAlpha = 1; ictx.fillStyle = tone; ictx.strokeStyle = 'rgba(13,13,13,0.9)'; ictx.lineWidth = 2;
    ictx.beginPath(); ictx.arc(Math.cos(ang(v)) * R, Math.sin(ang(v)) * R, inZone ? 8.5 : 7, 0, 7); ictx.fill(); ictx.stroke();
    if (gauge.arrow) { // the way to slide: a chevron in the middle
      const sgn = gauge.arrow > 0 ? 1 : -1, a = Math.min(1, Math.abs(gauge.arrow));
      ictx.globalAlpha = a; ictx.strokeStyle = late ? '#FF7A66' : inZone ? '#ffffff' : '#CFFD5C'; ictx.lineWidth = 5; ictx.lineCap = 'round'; ictx.lineJoin = 'round';
      ictx.beginPath(); ictx.moveTo(-sgn * 4, -8); ictx.lineTo(sgn * 5, 0); ictx.lineTo(-sgn * 4, 8); ictx.stroke(); ictx.globalAlpha = 1;
    }
    ictx.restore();
  }
  function drawInk(rdt) {
    if (!stroke && ghost && (ghost.a -= rdt * 4) <= 0) ghost = null;
    const s = stroke || ghost;
    if (!s && !gauge.on) { if (inkOn) { ictx.setTransform(1, 0, 0, 1, 0, 0); ictx.clearRect(0, 0, ink.width, ink.height); inkOn = false; } return; }
    inkOn = true;
    ictx.setTransform(INK_DPR, 0, 0, INK_DPR, 0, 0); ictx.clearRect(0, 0, W, H);
    if (gauge.on) drawGauge(rdt);
    if (!s) return;
    const pts = s.pts, n = pts.length, a = stroke ? 1 : ghost.a;
    if (n < 2) return;
    ictx.lineCap = 'round'; ictx.lineJoin = 'round'; ictx.lineWidth = 9; ictx.strokeStyle = `rgba(${s.rgb || '255,255,255'},${(0.55 * a).toFixed(3)})`;
    ictx.beginPath(); ictx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < n; i++) ictx.lineTo(pts[i].x, pts[i].y); ictx.stroke();
    ictx.fillStyle = `rgba(255,255,255,${(0.3 * a).toFixed(3)})`; ictx.beginPath(); ictx.arc(pts[n - 1].x, pts[n - 1].y, 16, 0, 7); ictx.fill();
  }
  // TV-style cut: fade to black, change the scene, fade back (game clock, so tests stay in
  // step). Cuts asked for while one is fading out all happen at its black frame, in order: a
  // new moment that starts as the last one's cut is under way is never lost.
  const cutEl = document.createElement('div');
  cutEl.style.cssText = 'position:absolute;inset:0;background:#050607;opacity:0;pointer-events:none';
  host.appendChild(cutEl);
  const cut = { v: 0, dir: 0, fns: [] };
  function cutTo(fn) { cut.fns.push(fn); if (cut.dir <= 0) cut.dir = 1; }
  function updateCut(rdt) {
    if (!cut.dir) return;
    cut.v += (rdt / 0.2) * cut.dir;
    if (cut.dir > 0 && cut.v >= 1) { cut.v = 1; cut.dir = -1; for (const fn of cut.fns.splice(0)) fn(); }
    else if (cut.dir < 0 && cut.v <= 0) { cut.v = 0; cut.dir = 0; }
    cutEl.style.opacity = cut.v.toFixed(3);
  }
  /** The camera is put where it is going, at once (a hard cut, or the first frame of a moment). */
  function snapCam() { camPos.copy(camTarget.pos); camLook.copy(camTarget.look); S.camCuts++; }
  function snapFov(fov) { fovTarget = fov; camera.fov = fov; camera.updateProjectionMatrix(); }

  // -------------------------------------------------------------- shot moment (and free kick, penalty)
  // Real seconds of a shot's gauge: up to the white, through it, and past it to the end. The
  // striker is on his way to the ball all the while, and his run is tied to the gauge: he is
  // one stride from the ball when it runs out.
  const SHOT_T = [0.9, 1.4, 0.5];
  function setupShot(m, first) {
    setPhase('intro');
    const freekick = m.kind === 'freekick';
    const spot = m.kind === 'penalty' ? PENALTY_SPOT
      : freekick ? (m.spot ? FREEKICK_LANE[m.spot] : FREEKICK_SPOTS[S.freekicks++ % FREEKICK_SPOTS.length])
      : m.spot ? SHOT_LANE[m.spot] : SHOT_SPOTS[S.shots++ % SHOT_SPOTS.length];
    const B0 = shot.B0.set(spot[0], BALL_R, spot[1]);
    shot.dir.set(-B0.x * 0.95, 0, GOAL_Z - B0.z).normalize();          // toward the goal, a touch inside the far post
    shot.right.set(-shot.dir.z, 0, shot.dir.x);                            // screen right when looking at the goal
    shot.yaw = Math.atan2(shot.dir.x, shot.dir.z);
    const off = heroFoot.clone().applyAxisAngle(V(0, 1, 0), shot.yaw); off.y = 0;
    shot.R.copy(B0).sub(off).setY(0);
    // swipe controls: he is already on his way to the ball, in slow motion, while the player draws the shot
    const back = S.swipe ? SWIPE.RUN : 1.8;
    shot.start.copy(shot.R).addScaledVector(shot.dir, -back).addScaledVector(shot.right, S.swipe ? -0.5 : -0.32);
    shot.ctrl.copy(shot.R).addScaledVector(shot.dir, -back / 2).addScaledVector(shot.right, -0.1);
    ballHolder.position.copy(B0);
    heroM.position.copy(shot.start); heroM.rotation.set(0, Math.atan2(B0.x - shot.start.x, B0.z - shot.start.z) * 0.5 + shot.yaw * 0.5, 0);
    hero.snap('idle', { from: Math.random() * 3 });
    rivalM.visible = false;
    S.keeperAt = [S.drill ? 60 : B0.x * 0.12, GOAL_Z - 0.35, B0.clone()]; keeper.reset(...S.keeperAt);   // target practice: nobody in goal
    aim.set(B0.x < -1 ? 1.4 : B0.x > 1 ? -1.4 : 1.4, 1.3); reticle.position.set(aim.x, aim.y, GOAL_Z - 0.05);
    reticle.scale.setScalar(freekick ? 1.7 : 1); S.reticleScale = freekick ? 1.7 : 1;
    S.aimed = false; S.charging = false;
    if (freekick) {
      // the wall stands WALL_GAP from the ball on the line to the goal centre, shoulder to shoulder
      S.wall = true;
      const toGoal = V(-B0.x, 0, GOAL_Z - B0.z).normalize(), side = V(-toGoal.z, 0, toGoal.x);
      const c = B0.clone().addScaledVector(toGoal, WALL_GAP).setY(0);
      wall.forEach((x, i) => {
        x.m.position.copy(c).addScaledVector(side, (i - 1) * 0.55); x.m.rotation.set(0, Math.atan2(B0.x - x.m.position.x, B0.z - x.m.position.z), 0);
        x.m.visible = true; x.feet.reset();
      });
      S.wallFrac = WALL_GAP / B0.distanceTo(V(0, 1, GOAL_Z));
    }
    const camAim = shotCam();
    if (first) { camTo(V(B0.x + 7, 2.2, B0.z + 2.5), V(0, 1, GOAL_Z)); snapCam(); }
    else if (!S.drill) { camTo(camAim.pos.clone().addScaledVector(shot.dir, -1.4).add(V(0, 0.35, 0)), camAim.look); snapCam(); }
    camTo(camAim.pos, camAim.look, S.drill && !first ? 4.5 : 1.8);   // a drill's next ball: the camera swings back, no cut
    later(S.drill ? (first ? 1.0 : 0.3) : first ? 1.5 : 1.1, () => {
      if (!S.drill || first) sfx('whistle_start', 0.6);
      setPhase('aim'); IN.state = 'open';
      if (!S.swipe) { reticle.visible = true; return; }
      beginRun(true);
      // a shot drawn while the moment was still opening goes off at the whistle; a finger still down carries on drawing
      const e = S.early && readStroke(S.early.s); S.early = null;
      if (e) commitShot(e, false);
    });
  }
  // From behind and well above the ball. A phone held upright sees a strip of the pitch barely
  // 25° wide: from close behind the striker his back was half the picture, and from a side
  // lane he was half out of it. From up here the goal is across the top, the ball below the
  // middle, and he runs into the picture from underneath and is small by the time he strikes.
  function shotCam() {
    const far = S.wall ? 1.2 : 0, run = S.run && (S.phase === 'aim' || S.phase === 'runup') ? S.run.s / S.run.hold : S.phase === 'intro' ? 0 : 1;
    const back = 7.5 + far + (S.swipe ? SWIPE.DOLLY * (1 - Math.min(1, run)) : 0);
    const pos = shot.B0.clone().addScaledVector(shot.dir, -back).setY(3.8 + far * 0.3);
    // the whole goal mouth across the picture, however narrow the screen
    const goalC = tmp2.set(0, 1, GOAL_Z), need = fitDist(GW / 2 + 0.2, 0, 60) - pos.distanceTo(goalC);
    if (need > 0) pos.addScaledVector(shot.dir, -need).setY(pos.y + need * 0.25);
    const look = shot.B0.clone().lerp(V(0, 0, GOAL_Z), 0.66).setY(0.3);
    return { pos, look };
  }

  // input. Swipe controls (m.swipe): one answer per moment. A shot is drawn from anywhere on
  // the screen toward the goal: the stroke, carried over from the ball, points at the spot,
  // its length lifts the ball, its bow is the curl, and the moment it is let go is the power
  // (the gauge over the goal: white is a clean strike). A pass or a slide is a stroke to one
  // side; a pass can also be a tap on the teammate. Tap controls (assisted shots, screen
  // readers): tap or drag on the goal to aim, the buttons of the screen do the rest (act()).
  const ray = new THREE.Raycaster(), ndc = V2(), goalPlane = new THREE.Plane(V(0, 0, -1), GOAL_Z - 0.05), hit = V();
  function aimAt(ev) {
    if (S.phase !== 'aim' || S.charging || IN.state !== 'open') return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
    if (ray.ray.intersectPlane(goalPlane, hit)) {
      aim.set(clamp(hit.x, -GW / 2, GW / 2), clamp(hit.y, 0.15, GH));
      if (!S.aimed) { S.aimed = true; emit('aimed'); }
    }
  }
  let stroke = null, ghost = null, dragging = false;
  const INK = { weak: '155,191,67', good: '255,255,255', perfect: '255,255,255', over: '255,122,102' };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() }; };
  function dropStroke(fade = false) { if (stroke && fade) ghost = { pts: stroke.pts, rgb: stroke.rgb, a: 1 }; else if (!fade) ghost = null; stroke = null; dragging = false; }
  /** The power of a shot let go now, 0..1000: where the gauge is. A flick before the white is still a clean strike (nobody is punished for being quick); past the white it is a late one. */
  const shotPower = () => Math.round(clamp(S.run ? S.run.g : 0.75, ZONE[0], 1) * 1000);
  /** A shot stroke as { x, y } on the goal plane, with its curl and the power right now; null for a tap or a stroke away from the goal. */
  function readStroke(s) {
    const a = s.pts[0], b = s.pts[s.pts.length - 1], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len < SWIPE.MIN || dy > -Math.max(SWIPE.MIN * 0.6, len * 0.2)) return null;
    const bs = tmp.copy(shot.B0).project(camera), bx = (bs.x * 0.5 + 0.5) * W, by = (-bs.y * 0.5 + 0.5) * H;
    // The stroke is carried on from the ball the way it points: K times its length, and never
    // short of the foot of the goal. A quick short flick is a low shot into the corner it
    // points at; a longer one lifts.
    const low = (-tmp.set(0, SWIPE.LOW, GOAL_Z).project(camera).y * 0.5 + 0.5) * H;
    const k = Math.max(SWIPE.K, (low - by) / dy);
    ndc.set(((bx + dx * k) / W) * 2 - 1, -((by + dy * k) / H) * 2 + 1); ray.setFromCamera(ndc, camera);
    const ok = ray.ray.intersectPlane(goalPlane, hit);
    const x = clamp(ok ? hit.x : -Math.sign(ndc.x) * GW, -GW / 2, GW / 2), y = clamp(ok ? hit.y : GH, 0.15, GH);
    const m = s.pts[s.pts.length >> 1], bow = ((m.x - a.x) * dy - (m.y - a.y) * dx) / len;
    return { x, y, power: shotPower(), curl: clamp(bow / 55, -1.3, 1.3) };
  }
  function previewShot() {
    const r = readStroke(stroke);
    if (!r) { reticle.visible = false; stroke.rgb = null; return; }
    const q = timingGrade(r.power / 1000);
    aim.set(r.x, r.y); if (!reticle.visible) { reticle.position.set(r.x, r.y, GOAL_Z - 0.05); reticle.visible = true; }
    toneReticle(q === 'over' ? 'over' : S.run && S.run.g >= ZONE[0] ? 'good' : null); stroke.rgb = INK[q];
  }
  /**
   * The shot is taken: he goes for the ball at once, and the screen is told (it asks the
   * engine and answers with shoot()). r: { x, y } on the goal plane, power 0..1000, curl.
   * `late`: the time ran out. `silent`: the screen already knows (it called shoot() itself).
   */
  function commitShot(r, late, more, silent) {
    if (IN.state !== 'open' || S.phase !== 'aim') return;
    aim.set(r.x, r.y);
    const a = api.aim();
    if (S.drill) S.drillAt = drillNow();
    reticle.position.set(aim.x, aim.y, GOAL_Z - 0.05); reticle.visible = true; toneReticle(null);
    dropStroke(true);
    if (!S.run) beginRun(false);
    setPhase('runup');
    const q = late ? 'weak' : timingGrade(r.power / 1000);
    S.grade = q;
    if (!(more && more.assisted)) emit('grade', q);
    commit({ kind: 'shot', aim: a.aim, lift: a.lift, power: r.power, curl: r.curl || 0, late: !!late, ...(S.drill && { t: S.drillAt }), ...more }, silent);
  }
  function expireShot() {
    if (IN.state !== 'open') return;
    const r = stroke ? readStroke(stroke) : null;
    commitShot({ ...(r || { x: clamp(shot.B0.x * 0.1, -1, 1), y: 0.5, curl: 0 }), power: 300 }, true);
  }
  /** A stroke to one side, or (pass) a tap on a teammate: 'left' | 'right' | null. */
  function sideOf(s, up) {
    const a = s.pts[0], b = s.pts[s.pts.length - 1], dx = b.x - a.x, dy = b.y - a.y;
    // a pass is drawn toward a teammate, and they stand up the pitch: anything that leans to a side counts
    const lean = S.kind === 'pass' ? 0.2 : 0.35, min = S.kind === 'pass' ? 20 : SWIPE.SIDE;
    if (Math.abs(dx) >= min && Math.abs(dx) >= Math.abs(dy) * lean) return dx < 0 ? 'left' : 'right';
    if (up && S.kind === 'pass' && Math.hypot(dx, dy) < 14) { // a tap: on (or near) which of them?
      let best = null, bd = Math.max(64, W * 0.2);
      for (const side of ['left', 'right']) {
        const x = P.mates[side]; if (!x) continue;
        const q = tmp.copy(x.m.position).setY(1).project(camera), d = Math.hypot((q.x * 0.5 + 0.5) * W - b.x, ((-q.y * 0.5 + 0.5) * H - b.y) * 0.6);
        if (d < bd) { bd = d; best = side; }
      }
      return best;
    }
    return null;
  }
  function sideSwipe(up) {
    if (!stroke || IN.state !== 'open') return;
    const side = sideOf(stroke, up); if (!side) return;
    // taken as the answer (the stroke fades out), or not one yet (too early to slide): the finger may go on from where it is
    if (!(S.kind === 'pass' ? commitPass(side) : commitSlide(side)) && stroke) stroke.pts.splice(0, stroke.pts.length - 1);
  }
  // (a handler that throws must not reach the page's error handler: in the WebView that ends the 3D match)
  const guard = (what, fn) => (e) => { try { fn(e); } catch (x) { log(what, x); dropStroke(); } };
  const onDown = guard('pointerdown', (e) => {
    if (PD && PD.type === 'isik') { podTap(e); return; }         // ışık avı: taps go to the lamps
    if (S.phase === 'replay') { done(); return; }                // a tap skips the replay
    if (!S.swipe) { dragging = true; aimAt(e); return; }
    // a finger that was lost (the browser never said it lifted) does not block the next one
    if (stroke && performance.now() - stroke.pts[stroke.pts.length - 1].t > 700) dropStroke();
    // a shot may be drawn while the moment is still opening: it is kept and goes off at the whistle.
    // A finger that is already down when a pass or a defense opens counts too: its stroke is
    // read from where it is at the whistle.
    const early = (S.phase === 'intro' && S.shotKind) || S.phase === 'pass-intro' || S.phase === 'defend-intro';
    if (stroke || !M.live || (IN.state !== 'open' && !early)) return;
    S.early = null;
    stroke = { id: e.pointerId, pts: [at(e)], rgb: null }; ghost = null;
    try { canvas.setPointerCapture(e.pointerId); } catch (x) { /* a synthetic or already released pointer */ }
  });
  const onMove = guard('pointermove', (e) => {
    if (!S.swipe) { if (dragging) aimAt(e); return; }
    if (!stroke || e.pointerId !== stroke.id) return;
    stroke.pts.push(at(e)); if (stroke.pts.length > 240) stroke.pts.splice(1, 1);
    if (IN.state !== 'open') return;
    if (S.phase === 'aim') previewShot();
    else if (S.phase === 'pass' || S.phase === 'defend') {
      if (!stroke.live) { stroke.live = true; stroke.pts.splice(0, stroke.pts.length - 2); }   // what it did before the whistle does not count
      sideSwipe(false);
    }
  });
  const onUp = guard('pointerup', (e) => {
    dragging = false;
    if (!stroke || e.pointerId !== stroke.id) return;
    const s = stroke, lifted = e.type === 'pointerup';
    if (lifted && S.phase === 'intro' && S.shotKind) { dropStroke(true); S.early = { s }; return; }
    if (lifted && IN.state === 'open') {
      if (S.phase === 'aim') { const r = readStroke(s); if (r) { commitShot(r, false); return; } }
      else if (S.phase === 'pass' || S.phase === 'defend') sideSwipe(true);
    }
    if (IN.state === 'open' && S.shotKind) reticle.visible = false;
    dropStroke(true);
  });
  const onLost = guard('blur', () => { if (stroke && IN.state === 'open' && S.shotKind) reticle.visible = false; dropStroke(true); });
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('blur', onLost);

  /**
   * The screen's buttons (assisted shot, screen readers, the keyboard): the same answers as
   * the strokes, read here so that the timing is the scene's own at the instant it arrives.
   * { kind: 'shot', power 0..1000, assisted? } shoots where the reticle is; { kind: 'side', side }.
   */
  function act(a) {
    if (!M.live || IN.state !== 'open' || !a) return;
    if (a.kind === 'shot' && S.phase === 'aim') { S.charging = false; commitShot({ x: aim.x, y: aim.y, power: clamp(Math.round(a.power ?? shotPower()), 0, 1000), curl: 0 }, false, a.assisted ? { assisted: true } : undefined); }
    else if (a.kind === 'side' && S.phase === 'pass') commitPass(a.side);
    else if (a.kind === 'side' && S.phase === 'defend') commitSlide(a.side);
  }

  /** The engine's verdict on the shot: power 0..1, outcome and where the ball went. */
  function shoot(v) {
    // called without an answer from here (a caller that read the aim itself): the call is the answer
    if (IN.state === 'open' && S.phase === 'aim' && S.shotKind) commitShot({ x: aim.x, y: aim.y, power: Math.round(v.power * 1000), curl: v.curl }, false, v.assisted ? { assisted: true } : undefined, true);
    if (IN.state !== 'sent' || !S.shotKind) return;
    IN.state = 'told';
    S.drillShot = v.drill || null;
    const t = shotTarget(v.outcome, v.x, v.y);
    S.central = Math.abs(t.at.x - keeper.root.position.x) < 1.2;
    S.perfect = !!v.perfect;
    launch({ from: shot.B0, target: t.at, power: v.power, q: v.assisted ? 'good' : S.grade || timingGrade(v.power), outcome: t.kind, by: 'us', curl: v.curl });
  }
  // run-up: quick strides into the kick. He moves along the curve at the speed his boots push
  // the turf back (arc length, not curve parameter), so they never skate.
  // slow (swipe controls): he runs while the player draws the shot, and the gauge is his run:
  // the world is slowed by exactly what puts him where the gauge says (it used to ease toward a
  // speed, which at 30 frames a second left him at the ball before the time was up). The shot
  // lets him run on at full speed.
  const RUN_V = () => heroRun.ground * 1.35;
  const runV = (t, sprint) => RUN_V() * (sprint ? 1.25 : 1) * Math.min(1, 0.25 + t / 0.32);   // the first stride accelerates
  function beginRun(slow) {
    const lut = [0]; let pp = shot.start.clone();
    for (let i = 1; i <= 40; i++) { const q2 = runPoint(i / 40); lut.push(lut[i - 1] + q2.distanceTo(pp)); pp = q2; }
    const hold = Math.max(0.3, lut[40] - strideLen(RUN_V() * 1.25) - 0.08);
    S.run = { t: 0, s: 0, lut, hold, g: 0, real: 0, slow, T: SHOT_T.map((x) => x * (reduced ? 1.6 : 1)) }; S.stride = null;
    hero.play('run', { fade: 0.12, speed: 0.4 }); heroFeet.stepNow(0.16, 0.05);   // first step: both boots leave the stance, none drags
  }
  const shotGauge = (r) => { const [a, b, c] = r.T, t = r.real; return t < a ? (ZONE[0] * t) / a : t < a + b ? ZONE[0] + ((ZONE[1] - ZONE[0]) * (t - a)) / b : Math.min(1, ZONE[1] + ((1 - ZONE[1]) * (t - a - b)) / c); };
  function runPoint(u) { const a = 1 - u; return V().addScaledVector(shot.start, a * a).addScaledVector(shot.ctrl, 2 * a * u).addScaledVector(shot.R, u * u); }
  function updateRunup(dt) {
    const r = S.run, aiming = S.phase === 'aim'; r.t += dt;
    const v = runV(r.t, !aiming);
    const L = r.lut, total = L[L.length - 1], lastStep = total - strideLen(v);
    r.s += v * dt; if (hero.cur === hero.A.run) hero.A.run.timeScale = v / heroRun.ground;
    // still the player's turn, or the verdict is not in yet: he does not start the last stride
    const waiting = aiming || IN.state !== 'told';
    if (waiting) r.s = Math.min(r.s, aiming ? r.hold : lastStep - 0.02);
    let i = 1; while (i < L.length - 1 && L[i] < r.s) i++;
    const u = r.s >= total ? 1 : (i - 1 + (r.s - L[i - 1]) / Math.max(1e-6, L[i] - L[i - 1])) / (L.length - 1);
    const a = 1 - u, p = runPoint(u);
    const tan = V().addScaledVector(shot.ctrl.clone().sub(shot.start), 2 * a).addScaledVector(shot.R.clone().sub(shot.ctrl), 2 * u);
    heroM.position.copy(p); heroM.rotation.y = Math.atan2(tan.x, tan.z);
    if (waiting) return;
    if (total - r.s <= strideLen(v) || u >= 1) { // last stride into the ball
      S.stride = Object.assign(lastStride(p, tan.normalize().multiplyScalar(v), shot.R), { y0: heroM.rotation.y, y1: heroM.rotation.y + wrapAngle(shot.yaw - heroM.rotation.y) });
      hero.play('kick', { fade: 0.08, loop: false, from: KICK_FROM, speed: KICK_STEP, then: 'idle' }); heroFeet.stepNow(STRIDE_A, 0.08, 'Left');
      setPhase('kick'); S.kickT = 0; S.kickAt = STRIDE_T;
      keeper.hop(); reticle.visible = false;
    }
  }
  /** True while he has run as far as he can without knowing how the shot ends. */
  const shotHeld = () => S.phase === 'runup' && S.run && S.run.s >= S.run.lut[40] - strideLen(runV(S.run.t, true)) - 0.03;

  // generic shot flight (ours, a teammate's or theirs) + keeper plan
  function launch({ from, target, power, q, outcome, by, curl: drawn }) {
    flight.outcome = outcome; flight.q = q; flight.by = by; flight.power = power;
    const dist = from.distanceTo(V(target.x, target.y, GOAL_Z));
    const D = lerp(0.95, 0.5, clamp(power, 0, 1)) * (q === 'weak' ? 1.15 : 1) * (dist / 7.5) ** 0.8;
    flight.D = D; flight.u = 0; flight.mode = 'curve'; flight.resolved = false; flight.held = false; flight.through = false; flight.grab = 0; flight.free = 0; flight.stuck = false; netFree();
    flight.p0.copy(from); flight.p1.set(target.x, target.y, GOAL_Z);
    // a drawn shot bends the way the stroke bowed; otherwise a little either way
    // target practice: the bend is for show, so it is a small one. A ball that swings across a ring and lands beside it reads as a hit
    const curl = S.drill && S.drill.targets ? (drawn || 0) * 0.4
      : (drawn === undefined || drawn === null ? (Math.random() - 0.5) * 0.8 : drawn) + Math.sign(target.x - from.x) * 0.25;
    flight.c.copy(from).lerp(flight.p1, 0.5); flight.c.x += curl; flight.c.y = Math.max(target.y, 0.3) * 0.55 + 0.35 + (q === 'over' ? 0.6 : 0);
    if (S.wall && by === 'us') { // over the wall: high enough where the curve passes it
      const u = S.wallFrac, need = (WALL_H - (1 - u) ** 2 * flight.p0.y - u * u * flight.p1.y) / (2 * u * (1 - u));
      flight.c.y = Math.max(flight.c.y, need);
    }
    flight.spin.set(-18 - power * 14, curl * 10, 0);
    // keeper plan: where his hands go, and how late. A save is made where the ball is as it
    // reaches him (half a metre off the line), not where it would have crossed the line
    const kx = keeper.root.position.x, uK = clamp(1 - 0.45 / Math.max(1, GOAL_Z - from.z), 0.5, 1), reach = bez(uK, V());
    let tx = reach.x, ty = reach.y, delay = 0.06;
    if (outcome === 'goal') {
      const central = Math.abs(target.x - kx) < 1.3;
      // guessed the wrong way: always dives AWAY from the ball (a dive to its side would land on it)
      if (central) { tx = kx + (target.x > kx ? -1 : target.x < kx ? 1 : (Math.random() < 0.5 ? 1 : -1)) * 2.0; ty = 0.7 + Math.random() * 0.6; }
      else { tx = target.x - Math.sign(target.x - kx) * (0.65 + Math.random() * 0.35); ty = Math.max(0.3, target.y - 0.2); delay = 0.12; } // late and short
    } else if (outcome !== 'save') { tx = kx + (target.x - kx) * 0.6; ty = Math.min(target.y, 1.6); delay = 0.14; }
    // he can only be so long in the air: on a long ball (a free kick, a weak shot) he waits and
    // goes when the dive will meet it (he used to be on the turf with the ball still on its way)
    const tc = clamp(D * uK - delay, 0.26, 0.6);
    flight.keeper = { at: V(tx, ty, GOAL_Z - 0.45), tc, wait: Math.max(delay, D * uK - tc), uK, catch: outcome === 'save' && (q === 'weak' || Math.abs(target.x - kx) < 0.9) };
  }
  function keeperGo() {
    const k = flight.keeper;
    keeper.start(k.at, k.tc, { catch: k.catch, beaten: flight.outcome === 'goal' });
  }

  function resolve(kind) {
    if (flight.resolved) return; flight.resolved = true; trailFade = 0.999;
    if (S.phase === 'replay') { // the same goal again: only the net and the ball, no second result
      sfx('net', 0.6);
      later(0.9, done);   // long enough to see the net give and the ball start to drop
      return;
    }
    const by = flight.by, ours = by !== 'them';
    const goal = kind === 'goal';
    setPhase('resolved');
    emit('result', { kind, by, q: flight.q, central: !!S.central, perfect: !!S.perfect });
    if (S.drill) { // a drill ball: no crowd, no celebration, the next ball is waiting
      if (goal) sfx('net', 0.5);
      else if (kind === 'post') { sfx('post'); shake = reduced ? 0 : 0.08; }
      later(goal ? 0.4 : 0.6, done);
      return;
    }
    // The ball and the keeper, from as far back as it takes to have both in the picture (it
    // used to be the empty half of the net) but never from behind the man who struck it: his
    // back would be the picture. Where both do not fit, the ball comes first.
    // (A teammate's finish and their forward's shot are watched from behind, where the camera
    // already is: it only closes in on the goal with its lens.)
    const b = ballHolder.position, kp = keeper.b.Hips.getWorldPosition(V());
    const room = Math.max(3.8, GOAL_Z - (flight.p0.z + 2.0)), close = by === 'us';
    if (goal) {
      sfx('net'); if (slowTimer > 0) slowTimer = Math.max(slowTimer, 0.16);   // (and a moment more: the net gives, in slow motion)
      if (close) {
        const bx = clamp(b.x, -GW / 2, GW / 2), sep = kp.x - bx, back = Math.min(room, fitDist(Math.abs(sep) / 2 + 1.0, 4.8, 9.5));
        const half = Math.max(0.3, back / fitDist(1, 0, 1e9) - 0.8), mx = Math.abs(sep) / 2 <= half ? bx + sep / 2 : bx + Math.sign(sep) * half;
        camTo(V(mx * 0.85, 1.7, GOAL_Z - back), V(mx, 0.85, GOAL_Z + 0.5), 3); fovTarget = 50;
      }
      if (ours) {
        sfx('crowd_cheer'); buzz([30, 40, 60]); shake = reduced ? 0 : 0.18;
        burst(V(b.x, 1.2, GOAL_Z + 0.6), 200, 5); fansCheer('us');
        const star = by === 'mate' ? S.mate : null;
        // the scorer starts celebrating now, off camera: the cheer clip opens with the arms
        // down, and a cut to a man standing still for half a second looked like a freeze
        (star ? star.a : hero).play('cheer', { fade: 0.3 });
        // TV cut to the scorer (a swoop across the pitch showed empty grass for half a second)
        later(0.9, () => cutTo(() => {
          if (!M.live || S.phase !== 'resolved') return;
          setPhase('celebrate'); S.celebrateAt = simTime;
          S.star = star ? star.m : heroM;
          celebrateCam(simTime); snapCam(); snapFov(46);
          burst(V(S.star.position.x, 2.2, S.star.position.z + 0.3), 140, 4);
        }));
      } else {
        // their goal: the ball in our net and on with the match (nobody wants three seconds
        // of their man celebrating)
        sfx('crowd_groan'); buzz(40); fansCheer('them');
      }
    } else if (kind === 'save') {
      sfx('save'); buzz(25); shake = reduced ? 0 : 0.07;
      if (ours) { sfx('crowd_groan', 0.7); fansCheer('them', 0.6); } else { sfx('crowd_cheer', 0.7); fansCheer('us', 0.7); }
      const side = flight.p1.x > keeper.root.position.x ? 1 : -1;
      if (close) camTo(V(kp.x + side * 1.6, 1.6, GOAL_Z - Math.min(5.6, room)), V(kp.x, 0.75, GOAL_Z - 0.3), 2.6);
    } else {
      if (kind === 'post') { sfx('post'); sfx('crowd_groan', 0.6); buzz([20, 30, 20]); shake = reduced ? 0 : 0.1; }
      else sfx(ours ? 'crowd_groan' : 'crowd_cheer', 0.6);
      // back and up, the side of the goal the ball went by in the picture
      if (close) { camTo(V(b.x * 0.35, 2.3, GOAL_Z - Math.min(7.5, room + 0.4)), V(clamp(b.x, -GW / 2 - 0.5, GW / 2 + 0.5) * 0.75, 1.0, GOAL_Z), 2.4); fovTarget = 50; }
    }
    if (goal && ours) later(2.7, () => cutTo(startReplay)); else later(goal ? 1.3 : kind === 'save' ? 1.7 : 1.4, done);
  }
  // Our goal once more from beside the goal, in slow motion: the same flight and the same
  // dive, run again from the moment the keeper sets off. A tap skips it.
  const REPLAY_SLOW = 0.4;   // real speed until the ball is at the goal, then slow
  function startReplay() {
    if (!M.live || (S.phase !== 'celebrate' && S.phase !== 'resolved')) return;
    setPhase('replay');
    keeper.reset(...S.keeperAt);
    flight.active = true; flight.mode = 'curve'; flight.resolved = false; flight.held = false; flight.grab = 0;
    flight.u = clamp(flight.keeper.wait / flight.D, 0, 0.6);
    flight.free = 0; flight.stuck = false; netFree(); NET.reset();
    bez(flight.u, ballHolder.position); trailPts.length = 0; trailFade = 1;
    keeperGo();
    // from the side the ball is not going to, so it comes across the picture into the far side of the net
    const side = flight.p1.x > 0.2 ? -1 : 1;
    camTo(V(side * 5.2, 1.5, GOAL_Z - 3.9), V(flight.p1.x * 0.3 - side * 0.4, 1.1, GOAL_Z - 0.1), 2);
    S.replay = { side, look: camTarget.look.clone() };
    snapCam(); snapFov(46); shake = 0;
    later(6, done);   // whatever happens in it, the replay ends
  }

  // a loose ball (cleared, overhit, won in a tackle): it drops, a bounce scrubs speed, then it
  // rolls on and slows a little at a time, turning as fast as it travels
  function looseBall(v, dt, drag = 1) {
    const pos = ballHolder.position;
    v.y -= 9.8 * dt; pos.addScaledVector(v, dt);
    if (pos.y < BALL_R) {
      pos.y = BALL_R; const impact = -v.y;
      if (impact > 0.4) { v.y = impact * 0.42; v.x *= 0.85; v.z *= 0.85; }
      else { v.y = 0; const f = Math.exp(-drag * dt); v.x *= f; v.z *= f; }
    }
    ball.rotation.x += (Math.hypot(v.x, v.z) * dt) / BALL_R;
  }

  // -------------------------------------------------------------- pass moment
  // The player stands on the ball with a teammate on each side; the other mahalle's man
  // marks one of them. The player picks a side as the gauge passes the white; the engine says
  // whether the pass found its man (he finishes first time) or was lost.
  const P = { active: false };
  // (close together and well ahead of the ball: a phone held upright sees a narrow strip of the
  // pitch, and with the mates wide apart the camera had to stand so far back they were specks)
  const MATE_SPOTS = { left: V(1.5, 0, 2.0), right: V(-1.5, 0, 2.0) };   // screen left is +x (camera looks down +z)
  const PASS_Z = -3.4;
  const PASS_MAX = 8;   // real seconds the ball can be held before their man reads the pass
  // from behind our player and over his head: he is at the bottom of the picture, the two
  // mates across the middle and the goal above them. As far back as both mates need to fit
  function passCam() {
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(52 / 2)) * camera.aspect);
    const d = clamp(2.25 / Math.tan(half), 9.6, 11);   // (never so close that our own player, in front of the camera, is cut off at the waist: a 16:9 phone)
    return { pos: V(0.15, 2.5 + d * 0.085, MATE_SPOTS.left.z - d), look: V(0, 0.7, MATE_SPOTS.left.z - 1.2) };
  }
  function setupPass(m) {
    setPhase('pass-intro');
    const B0 = shot.B0.set(0, BALL_R, PASS_Z);
    shot.dir.set(0, 0, 1); shot.right.set(-1, 0, 0); shot.yaw = 0;
    const off = heroFoot.clone(); off.y = 0;
    shot.R.copy(B0).sub(off).setY(0);
    ballHolder.position.copy(B0);
    heroM.position.copy(shot.R).addScaledVector(shot.dir, -strideLen(STRIDE_V)); heroM.rotation.set(0, 0, 0);
    hero.snap('idle', { from: Math.random() * 3 });
    S.keeperAt = [0, GOAL_Z - 0.35, B0.clone()]; keeper.reset(...S.keeperAt);
    // everything from the last pass moment goes: a leftover roll kept the next pass from ever leaving the boot
    Object.assign(P, { active: true, t: 0, wait: 0, raise: 0, open: m.openSide, mates: {}, roll: null, kickIn: undefined, cutIn: undefined, kicked: false, cutKick: false, loose: null, chase: null, side: null, outcome: null, x: null, to: null });
    // each mate stands so his right boot meets a ball rolled to his spot, facing the goal
    ['left', 'right'].forEach((side, i) => {
      const x = mates[i]; if (!x) return;
      const spot = MATE_SPOTS[side], yaw = Math.atan2(-spot.x * 0.6, GOAL_Z - spot.z);
      const foot = x.foot.clone().applyAxisAngle(V(0, 1, 0), yaw); foot.y = 0;
      x.m.position.copy(spot).sub(foot); x.m.rotation.set(0, yaw, 0); x.m.visible = true; x.yaw = yaw; x.spot = spot.clone().setY(BALL_R);
      x.a.snap('idle', { from: i * 1.7 }); x.feet.reset();
      P.mates[side] = x;
      mateRings[i].position.set(spot.x, 0.02, spot.z); mateRings[i].visible = side === m.openSide;
    });
    // the marker stands goal-side of the marked mate, a step toward the ball, facing it
    const marked = m.openSide === 'left' ? 'right' : 'left', ms = MATE_SPOTS[marked];
    const mk = ms.clone().lerp(V(B0.x, 0, B0.z), 0.16); mk.x += Math.sign(ms.x) * -0.15;
    useRival(++S.marks);
    rivalM.visible = true; rivalM.position.copy(mk); rivalM.rotation.set(0, Math.atan2(B0.x - mk.x, B0.z - mk.z), 0);
    rival.snap('idle', { from: 1.1 }); rivalFeet.reset();
    P.marker = mk.clone(); markRing.position.set(mk.x, 0.02, mk.z); markRing.visible = true;
    const pc = passCam();
    camTo(pc.pos.clone().add(V(0.4, 0.6, -1.2)), pc.look); snapCam();
    camTo(pc.pos, pc.look, 2);
    later(1.1, () => { sfx('whistle_start', 0.6); setPhase('pass'); IN.state = 'open'; P.t = 0; P.wait = 0; });
  }
  /** Timing of the pass gauge right now (0..1000), the value the screen sends to the engine. */
  const passTiming = () => Math.round(tri(P.t, PASS_PERIOD) * 1000);
  /** He steps into the pass, toward `to`: the kick clip's last stride from where he stands. */
  function passStride(to) {
    const B0 = shot.B0.clone(), dir = to.clone().sub(B0).setY(0).normalize(), yaw = Math.atan2(dir.x, dir.z);
    const off = heroFoot.clone().applyAxisAngle(V(0, 1, 0), yaw); off.y = 0;
    S.stride = Object.assign(lastStride(heroM.position.clone(), dir.clone().multiplyScalar(STRIDE_V), B0.clone().sub(off).setY(0)), { y0: heroM.rotation.y, y1: heroM.rotation.y + wrapAngle(yaw - heroM.rotation.y) });
    hero.play('kick', { fade: 0.08, loop: false, from: KICK_FROM, speed: KICK_STEP, then: 'idle' }); heroFeet.stepNow(STRIDE_A, 0.08, 'Left');
    S.kickT = 0; S.kickAt = STRIDE_T; S.passFrom = B0;
  }
  /** The pass is played: he steps into it at once and the screen is told (it answers with passTo()). `late`: held too long. */
  function commitPass(side, late, silent) {
    if (IN.state !== 'open' || S.phase !== 'pass' || !P.mates[side]) return false;
    const timing = passTiming(), e = Math.abs(timing - 750);
    P.side = side; P.x = P.mates[side];
    setPhase('passing');
    passStride(P.x.spot);   // toward the man himself; where the ball really ends comes with the verdict
    mateRings.forEach((r) => (r.visible = false)); markRing.visible = false; gauge.on = false; dropStroke(true);
    if (side === P.open && !late && e <= 150) emit('grade', e <= 60 ? 'perfect' : 'timed');
    commit({ kind: 'side', side, timing, ...(late && { late: true }) }, silent);
    return true;
  }
  /** The engine's verdict on the pass: where the ball ends. */
  function passTo(side, outcome) {
    if (IN.state === 'open' && S.phase === 'pass') commitPass(side, false, true);   // called without an answer from here: the call is the answer
    if (IN.state !== 'sent' || S.kind !== 'pass' || !P.x) return;
    IN.state = 'told';
    const x = P.x, open = P.side === P.open, B0 = shot.B0.clone();
    P.outcome = outcome;
    // the ball's end point: the mate's boot, the marker's boot (cut out), or past the mate (overhit)
    if (outcome === 'assist') P.to = x.spot.clone();
    else if (!open) { // onto the marker's boot: he faces the ball and clears it first time
      const foot = rivalFoot.clone().applyAxisAngle(V(0, 1, 0), rivalM.rotation.y); foot.y = 0;
      P.to = P.marker.clone().add(foot).setY(BALL_R);
    }
    else { P.to = x.spot.clone().add(V(Math.sign(x.spot.x) * 2.6, 0, 4.2)).setY(BALL_R); P.chase = { x, t: 0 }; }   // too long: ahead of him toward the corner, and he goes after it
    // he is already stepping into it: the rest of the step turns to where the ball goes
    const dir = P.to.clone().sub(B0).setY(0).normalize();
    if (S.stride && S.kickT < S.stride.tA) S.stride.y1 = S.stride.y0 + wrapAngle(Math.atan2(dir.x, dir.z) - S.stride.y0);
    // The camera goes with the ball, to behind the man it is played to and outside him: our own
    // player leaves the picture by its edge, and the finish (or the clearance) is seen from
    // there. (From behind our player his back was half the picture once the lens closed in.)
    const sd = Math.sign(x.spot.x);
    if (P.chase) camTo(B0.clone().add(V(-sd * 1.2, 3.4, -4.6)), x.spot.clone().setY(0.6), 2.2);
    else camTo(V(x.spot.x + sd * 0.7, 3.2, x.spot.z - 5.6), V(x.spot.x * 0.6, 0.8, x.spot.z + 2.5), 2.2);
  }
  /** True while his boot is at the ball and the screen has not said where the pass ends. */
  const passHeld = () => S.phase === 'passing' && IN.state === 'sent' && S.kickT >= S.kickAt - 0.04;
  function updatePass(dt, rdt) {
    if (!P.active) return;
    P.t += dt;
    if (S.phase === 'pass' && IN.state === 'open') {
      if (!S.swipe) emit('ring', tri(P.t, PASS_PERIOD));
      // held too long: their man reads it (the moment used to wait for ever)
      P.wait += rdt; gauge.warn = P.wait > PASS_MAX - 2.5;
      if (P.wait >= PASS_MAX) commitPass(P.open === 'left' ? 'right' : 'left', true);
    }
    if (S.phase === 'passing' && S.stride) {
      S.kickT = IN.state === 'told' ? S.kickT + dt : Math.min(S.kickT + dt, S.kickAt - 0.02);   // the strike waits for the verdict
      strideMove(heroM, hero, S.stride, S.kickT);
      if (S.kickT >= S.kickAt && !P.roll) {
        sfx('kick', 0.8); buzz(12);
        const dist = S.passFrom.distanceTo(P.to);
        P.roll = { u: 0, D: clamp(dist / 9.5, 0.55, 1.6), from: S.passFrom.clone() };
        // the mate times his first-time finish so the boot meets the ball as it arrives
        if (P.outcome === 'assist') P.kickIn = P.roll.D - (KICK_CONTACT - KICK_PLANT) / KICK_SPEED;
        else if (P.side !== P.open) P.cutIn = P.roll.D - (KICK_CONTACT - KICK_PLANT) / KICK_SPEED;
      }
    }
    if (P.roll && !P.roll.end) {
      const r = P.roll; r.u = Math.min(1, r.u + dt / r.D);
      const e = 1 - (1 - r.u) * (1 - r.u) * 0.55 - (1 - r.u) * 0.45 * (1 - r.u);   // slows as it goes
      const was = ballHolder.position.clone();
      ballHolder.position.lerpVectors(r.from, P.to, clamp(r.u * 0.4 + e * 0.6, 0, 1));
      ball.rotation.x += ballHolder.position.distanceTo(was) / BALL_R;
      if (P.kickIn !== undefined && r.u * r.D >= P.kickIn && !P.kicked) {
        P.kicked = true; S.mate = P.x;
        P.x.a.play('kick', { fade: 0.08, loop: false, from: KICK_PLANT, speed: KICK_SPEED, then: 'idle' });
      }
      if (P.cutIn !== undefined && r.u * r.D >= P.cutIn && !P.cutKick) {
        P.cutKick = true;
        rival.play('kick', { fade: 0.08, loop: false, from: KICK_PLANT, speed: KICK_SPEED, then: 'idle' });
      }
      if (r.u >= 1) { r.end = true; passArrived(); }
    }
    if (P.loose) looseBall(P.loose, dt, 1.2);   // a cleared or overhit ball rolls on and stops
    // an overhit ball is followed to where it runs out; a cleared one leaves the picture (the camera that went after it ended up looking at the turf)
    if (P.chase && P.roll) camTarget.look.lerp(tmp.copy(ballHolder.position).setY(0.5), 1 - Math.exp(-2.5 * dt));
    // the mate an overhit pass was meant for sets off after it once it is on its way (a man
    // who stood and watched the ball roll past looked like a frozen screen)
    const c = P.chase;
    if (c && P.roll) {
      c.t += dt;
      const m = c.x.m, to = tmp.copy(ballHolder.position).sub(m.position).setY(0), gap = to.length();
      if (c.t > 0.3 && !c.stop) {
        if (!c.on) { c.on = true; c.x.a.play('run', { fade: 0.15 }); c.x.feet.stepNow(0.16, 0.05); }
        const v = 4.6 * smooth(0.3, 0.8, c.t);
        c.x.a.A.run.timeScale = clamp(v / c.x.run.ground, 0.5, 2);
        m.rotation.y += wrapAngle(Math.atan2(to.x, to.z) - m.rotation.y) * (1 - Math.exp(-8 * dt));
        m.position.addScaledVector(tmp2.set(Math.sin(m.rotation.y), 0, Math.cos(m.rotation.y)), v * dt);
        if (gap < 0.9 && c.t > 1 || m.position.z > GOAL_Z - 1.5 || Math.abs(m.position.x) > TX - 1) { c.stop = true; c.x.a.play('idle', { fade: 0.3 }); }
      }
    }
  }
  // the open man asks for the ball: an arm up while the player decides (a pose layer, after the mixer)
  function poseMates(rdt) {
    if (!P.active) return;
    const want = (S.phase === 'pass' || (S.phase === 'pass-intro' && P.t > 0.45)) ? 1 : 0;
    P.raise += (want - P.raise) * Math.min(1, rdt * (want ? 5 : 9));
    if (P.raise < 0.01) return;
    const x = P.mates[P.open]; if (!x) return;
    const s = P.open === 'left' ? 'Left' : 'Right', sg = P.open === 'left' ? 1 : -1;   // the arm away from the other two
    const up = bone(x.m, s + 'Arm'), fore = bone(x.m, s + 'ForeArm'), hand = bone(x.m, s + 'Hand'); if (!up || !fore || !hand) return;
    const side = tmp.set(1, 0, 0).applyQuaternion(x.m.quaternion), w = P.raise * (0.92 + 0.08 * Math.sin(simTime * 7));
    aimBone(up, fore, tmp2.set(0, 1, 0).addScaledVector(side, sg * 0.5), w);
    aimBone(fore, hand, tmp2.set(0, 1, 0).addScaledVector(side, sg * 0.15), w);
  }
  function passArrived() {
    if (P.outcome === 'assist') {
      // first-time finish into the corner away from the keeper; the keeper is beaten
      const from = ballHolder.position.clone(), corner = from.x > 0 ? -1 : 1;
      launch({ from, target: V2(corner * (GW / 2 - 0.55), 0.5 + Math.random() * 0.7), power: 0.82, q: 'good', outcome: 'goal', by: 'mate' });
      keeper.hop();
      startFlight(); fovTarget = 46;
      return;
    }
    setPhase('resolved');
    emit('result', { kind: 'lost', by: 'us', marked: P.side !== P.open });
    if (P.side !== P.open) { // the marker cuts it out and clears it back up the pitch
      sfx('kick', 0.6); sfx('crowd_cheer', 0.5); fansCheer('them', 0.5);
      const yaw = rivalM.rotation.y + (Math.random() - 0.5) * 0.3;   // the way he faces: back up the pitch
      P.loose = V(Math.sin(yaw) * 7.5, 2.6, Math.cos(yaw) * 7.5);
      // (seen from where the camera went with the pass: behind the two of them, from the outside)
    } else { // overhit: past the mate toward the corner
      sfx('crowd_groan', 0.6);
      P.loose = P.to.clone().sub(S.passFrom).setY(0).normalize().multiplyScalar(3.2);
    }
    later(P.side !== P.open ? 1.1 : 1.5, done);
  }

  // -------------------------------------------------------------- defense moment
  const D = { active: false };
  // the camera looks over our defender's head: from shoulder height his back hid the forward
  // and the shoulder the player has to read
  const DEF_CAM_H = 3.3, DEF_CAM_BACK = 4.7, READ_SLOW = 0.6;
  // SLIDE_SPEED: the slide clip's speed when it is timed right; BALL_LEAD: how far ahead of
  // the forward the ball is, on average; DEF_CUE: the gauge value at which he drops his
  // shoulder (before it there is nothing to read, and a stroke is not an answer); DEF_SKIP:
  // metres at which a forward nobody slid at is past.
  const SLIDE_SPEED = 1.15, BALL_LEAD = 0.9, DEF_CUE = 0.4, DEF_SKIP = 1.7, SLIDE_REACH = [0.6, 1.5];
  function setupDefense(m) {
    setPhase('defend-intro');
    const s = m.attackSide === 'left' ? -1 : 1;   // engine attackSide: the forward goes (and drops his shoulder) this way; +1 = screen right (+x)
    const speed = (S.drill && S.drill.speed) || RUN_SPEED;   // omuz oku: he comes faster at a higher tier
    // he starts on the pitch (he used to come out of the far goal's net)
    const z0 = Math.max(DEF_Z - ATT_START - 0.9 * speed, GOAL2_Z + 0.9);
    Object.assign(D, { active: true, t: 0, s, lane: (Math.random() - 0.5) * 0.8, speed, z: z0, x: 0, dip: 0, cut: 0, cutDir: s, tapped: false, side: 0, timing: 0, result: null, after: null, skip: m.skip, slideT: -1, past: false, shotQueued: false, touchPhase: 0, contact: false, hurdle: false, yaw: 0, hurdleT: -1, cutT: 0, brake: undefined, free: false, bvel: null, kick: null, shooting: false, slide: null, shot: null, vel: null, ballV: null,
      // the distance at which a slide begun now meets the ball a comfortable metre in front of him: the middle of the gauge's white
      sweet: BALL_LEAD + 1.0 + speed * (SLIDE_CONTACT / SLIDE_SPEED), touch: null, reactAt: 0.12, stood: false, behind: false });
    D.x = D.lane;
    heroM.position.set(0, 0, DEF_Z); heroM.rotation.set(0, Math.PI, 0); hero.snap('jockey', { from: 0 });
    useRival(S.defenses++);
    rivalM.visible = true; rivalM.position.set(D.x, 0, D.z); rivalM.rotation.set(0, 0, 0); rival.snap('run', { speed: RIVAL_RUN, from: rivalRun.touchT });
    ballHolder.position.set(D.x + 0.1, BALL_R, D.z + 0.6);
    keeper.reset(0, GOAL_Z - 0.35, V(0, 0, 0));
    camTo(V(0.4, 3.6, DEF_Z + 6.2), V(0, 1, DEF_Z - 6)); snapCam();
    camTo(V(0.35, DEF_CAM_H, DEF_Z + DEF_CAM_BACK), V(0, 0.8, DEF_Z - 5), 2.2);
    later(0.9, () => { sfx('whistle_start', 0.6); setPhase('defend'); IN.state = 'open'; });
  }
  /** The defense gauge (0..1000) with the forward d metres away: 750 where a slide begun now meets the ball. */
  const defTiming = (d) => clamp((750 * (ATT_START - d)) / (ATT_START - D.sweet), 0, 1000);

  /** The slide is on: he goes at once and the screen is told (it answers with tackle()). False before the forward has shown a side. */
  function commitSlide(side) {
    if (IN.state !== 'open' || S.phase !== 'defend') return false;
    const timing = Math.round(defTiming(heroM.position.z - D.z));
    if (timing < DEF_CUE * 1000) { gauge.shake = 0.35; return false; }   // too soon to be an answer (it used to burn the moment)
    beginSlide(side === 'right' ? 1 : -1, timing);
    gradeSlide(side === 'right' ? 1 : -1, timing);
    commit({ kind: 'side', side, timing });
    return true;
  }
  // (a slide the wrong way is told so at once: it used to be praised for its timing, and then beaten)
  const gradeSlide = (side, timing) => { const e = Math.abs(timing - 750); emit('grade', side !== D.s ? 'wrong' : e <= 60 ? 'perfect' : e <= 150 ? 'timed' : timing < 750 ? 'early' : 'late'); };
  /** He goes to ground toward `side` (+1 right, −1 left): far enough, and for long enough, to meet the ball where the forward is bringing it. */
  function beginSlide(side, timing) {
    D.tapped = true; D.side = side; D.timing = timing;
    setPhase('tackle'); gauge.on = false; dropStroke(true);
    const d = heroM.position.z - D.z, read = side === D.s;
    let tc = SLIDE_CONTACT / SLIDE_SPEED, reach = d - BALL_LEAD - D.speed * tc;
    if (reach > SLIDE_REACH[1]) { tc = clamp((d - BALL_LEAD - SLIDE_REACH[1]) / D.speed, tc, 0.62); reach = SLIDE_REACH[1]; }   // early: a longer slide
    else if (reach < SLIDE_REACH[0]) { tc = SLIDE_CONTACT / 1.5; reach = SLIDE_REACH[0]; }                                       // late: a short stab
    const I = V(D.lane + side * (read ? 0.75 : 1.0), 0, heroM.position.z - reach);
    const yaw = Math.atan2(I.x - heroM.position.x, I.z - heroM.position.z);
    const foot = (side > 0 ? heroSlideFoot.R : heroSlideFoot.L).clone().applyAxisAngle(V(0, 1, 0), yaw); foot.y = 0;
    D.slide = { from: heroM.position.clone(), to: I.clone().sub(foot), yaw0: heroM.rotation.y, yaw: heroM.rotation.y + wrapAngle(yaw - heroM.rotation.y), tc, I, pin: null, wide: 0, wideW: 0 };
    D.slideT = 0;
    hero.play(side > 0 ? 'slideR' : 'slideL', { fade: 0.1, loop: false, speed: SLIDE_CONTACT / tc, then: 'idle' });
    slowTimer = reduced ? 0 : 0.5;
  }
  /** The engine's verdict on the slide: side +1 right, −1 left, the timing, the outcome. */
  function tackle(side, timing, outcome) {
    // called without an answer from here (a caller that read the ring itself): the call is the answer
    if (IN.state === 'open' && S.phase === 'defend') { beginSlide(side, timing); gradeSlide(side, timing); commit({ kind: 'side', side: side > 0 ? 'right' : 'left', timing }, true); }
    if (IN.state !== 'sent' || S.kind !== 'defense' || !D.slide) return;
    IN.state = 'told';
    slideVerdict(outcome);
  }
  function slideVerdict(outcome) {
    const sl = D.slide;
    D.after = outcome; D.result = outcome === 'stopped' ? 'stopped' : 'beaten';
    if (D.result === 'stopped') {
      // the ball runs from the forward's feet onto the boot that is coming for it: a heavy touch
      // when the slide came early, a block at his toes when it came late (it used to be pulled
      // onto the boot from wherever it was)
      const T = Math.max(0.05, sl.tc - D.slideT), p0 = ballHolder.position.clone(), p1 = V(sl.I.x, BALL_R, sl.I.z);
      const m0 = (D.ballV || V(0, 0, D.speed)).clone().setY(0).multiplyScalar(T), far = p0.distanceTo(p1);
      if (m0.length() > far * 2.5) m0.setLength(far * 2.5);   // never past the boot and back
      D.free = true; D.touch = { t: 0, T, p0, m0, p1 };
    } else {
      sl.wide = 1;                              // the boot goes just wide of the ball
      D.reactAt = Math.max(D.slideT, 0.12);     // and the forward cuts away from it
      if (S.drill) later(1.5, done);            // a drill ends here: he does not go on to shoot
    }
  }
  /** True while his boot is where the ball should be and the screen has not said whether he won it. */
  const slideHeld = () => S.phase === 'tackle' && IN.state === 'sent' && D.slide && D.slideT >= D.slide.tc - 0.04;

  function updateDefense(dt) {
    if (!D.active) return;
    D.t += dt;
    const hz = heroM.position.z;
    const d = hz - D.z, g = defTiming(d) / 1000;
    // forward: run, dip the shoulder, cut
    let vx = 0, vz = D.speed;
    if (D.result === 'beaten' && !D.cut && !D.past && D.slide && D.slideT >= D.reactAt) { D.cut = 1; D.cutDir = D.s; }
    if (D.cut) { vx = D.cutDir * 3.6 * (1 - smooth(0.3, 0.9, D.cutT || 0)); D.cutT = (D.cutT || 0) + dt; }
    if (D.result === 'stopped' && D.contact) { D.brake = Math.max(0, (D.brake ?? D.speed) - dt * 11); vz = D.brake; }
    if (D.past) { const tgt = V(D.cutDir * 1.3, 0, GOAL_Z - 8.3); vx = clamp((tgt.x - D.x) * 2.2, -3, 3); }
    if (D.result === 'beaten') { // go round the defender's body, not through it
      const body = heroBody(); const gap = D.x - body.x, ahead = body.z - D.z;
      if (ahead > -0.3 && ahead < 2.8 && Math.abs(gap) < 1.25) vx += (Math.sign(gap) || D.cutDir) * 4.5 * (1.25 - Math.abs(gap));
    }
    if (D.hurdleT >= 0) D.hurdleT += dt;
    if (D.shooting) { // last stride into the ball (he slows from his run), plant, strike, stay planted
      const k = D.shot; k.t += dt;
      strideMove(rivalM, rival, k, k.t); D.x = rivalM.position.x; D.z = rivalM.position.z; D.yaw = rivalM.rotation.y;
      if (!flight.active) { const was = ballHolder.position.clone(); hermite(ballHolder.position, k.b0, k.bm0, k.b1, k.bm1, Math.min(1, k.t / k.T)); ball.rotation.x += ballHolder.position.distanceTo(was) / BALL_R; }
      vx = 0; vz = 0;
    } else {
      if (S.phase === 'defend' || S.phase === 'defend-intro' || D.tapped) { D.x += vx * dt; D.z += vz * dt; D.vel = V(vx, 0, vz); }
      separate(dt);
      D.yaw += (Math.atan2(vx, vz) * 0.6 - D.yaw) * (1 - Math.exp(-9 * dt));   // turns into a cut, never snaps
      rivalM.position.set(D.x, 0, D.z); rivalM.rotation.y = D.yaw;
    }
    // legs turn over at the speed he actually covers ground; a man who has stopped stands
    if (rival.cur === rival.A.run) {
      rival.A.run.timeScale = clamp(Math.hypot(vx, vz) / rivalRun.ground, 0.4, 2.2);
      if (D.result === 'stopped' && D.contact && vz < 0.6 && !D.stood) { D.stood = true; rival.play('idle', { fade: 0.25 }); }
    }
    // shoulder drop toward the side he will go
    if (g >= DEF_CUE && !D.cut) D.dip = Math.min(1, D.dip + dt / 0.32);
    else if (D.cut) D.dip = Math.max(0, D.dip - dt / 0.4);
    // ball: touches ahead of the forward until someone takes it
    if (!D.free) {
      // the ball's phase runs on the run clip's clock: 0 = the right boot touches it
      const ra = rival.A.run, cyc = 2 * rivalRun.dur;          // one touch every second stride cycle
      D.touchPhase += (dt * (rival.cur === ra ? ra.timeScale : RIVAL_RUN)) / cyc;
      if (D.touchPhase >= 1) D.touchPhase -= 1;
      const u = D.touchPhase;
      const lead = rivalRun.toe.z + BALL_R * 0.9 + 0.62 * Math.sin(Math.PI * u);
      const prev = ballHolder.position.clone();
      const off = V(rivalRun.toe.x * 0.85, 0, lead).applyAxisAngle(V(0, 1, 0), rivalM.rotation.y);
      // (as he hurdles a slide that came the right way he lifts the ball over it: on the turf it rolled through the boot that the engine says missed it)
      const hopT = (HURDLE_LAND - HURDLE_OFF) / 1.5, hop = D.result === 'beaten' && D.hurdleT >= 0 && D.hurdleT < hopT ? 0.55 * Math.sin((Math.PI * D.hurdleT) / hopT) : 0;
      ballHolder.position.set(D.x + off.x, BALL_R + hop, D.z + off.z);
      const moved = ballHolder.position.distanceTo(prev);
      if (moved < 0.5 && dt > 1e-5) { ball.rotation.x += moved / BALL_R; D.ballV = ballHolder.position.clone().sub(prev).divideScalar(dt); }
    }
    if (!D.tapped) {
      // defender: jockey back a little until the tackle
      if (S.phase === 'defend') { heroM.position.z = Math.min(DEF_Z + 1.2, hz + dt * 0.7); heroM.position.x = lerp(heroM.position.x, D.x * 0.5, dt * 2); }
      if (S.phase === 'defend' && IN.state === 'open') {
        if (!S.swipe) emit('ring', g);
        if (D.skip === 'stopped' && g >= 0.84) { // never answered, and the engine says our man wins it anyway: he goes in on his own, in time to make it look like one
          IN.state = 'idle'; emit('skipped'); beginSlide(D.s, 750); slideVerdict('stopped');
        } else if (d < DEF_SKIP) { // never answered: he goes past
          IN.state = 'idle'; dropStroke(true); gauge.on = false;
          D.tapped = true; D.result = 'beaten'; D.after = D.skip === 'conceded' ? 'conceded' : 'survived'; D.cut = 1; D.cutDir = D.s; D.side = 0; D.timing = 1000;
          setPhase('tackle'); emit('skipped');
          hero.play('idle', { fade: 0.3 });
          if (S.drill) later(1.2, done);
        }
      }
    } else if (D.slide) {
      const sl = D.slide;
      // while the screen has not said how it ends, the slide stops just short of the ball
      D.slideT = IN.state === 'sent' ? Math.min(D.slideT + dt, sl.tc - 0.02) : D.slideT + dt;
      sl.wideW += (sl.wide - sl.wideW) * Math.min(1, dt * 12);
      if (hero.cur === hero.A.idle || sl.pin) {
        // The slide clip carries him forward on its own hips and the idle stands on the model's
        // origin: as one fades into the other the model is moved so that his hips stay where
        // he came to rest. (Moved by the fade's weight, he flashed three metres up the pitch
        // for a frame: the weight of a clip that has just been started reads 1 until the
        // mixer next runs.)
        heroM.updateMatrixWorld(true);
        const h = bone(heroM, 'Hips').getWorldPosition(tmp3);
        if (!sl.pin) sl.pin = V(h.x, 0, h.z);
        heroM.position.x += sl.pin.x - h.x; heroM.position.z += sl.pin.z - h.z;
      } else {
        const u = smooth(0, sl.tc * 0.8, D.slideT);
        heroM.position.lerpVectors(sl.from, sl.to, u); heroM.position.x += D.side * 0.25 * sl.wideW * u;
        heroM.rotation.y = lerp(sl.yaw0, sl.yaw, smooth(0, 0.15, D.slideT));
      }
      if (D.touch && !D.contact) { // the ball on its way to the boot
        const k = D.touch; k.t += dt;
        const was = ballHolder.position.clone();
        hermite(ballHolder.position, k.p0, k.m0, k.p1, tmp2.set(0, 0, 0), Math.min(1, k.t / k.T)); ballHolder.position.y = BALL_R;
        ball.rotation.x += ballHolder.position.distanceTo(was) / BALL_R;
        if (k.t >= k.T && D.slideT >= sl.tc) {
          D.contact = true; sfx('kick', 0.7); buzz([20, 30]); shake = reduced ? 0 : 0.1;
          D.bvel = V(D.side * 1.8 + (Math.random() - 0.5) * 0.6, 1.4, 1.5);   // it comes off his boot and stays by him: he has won it
          defenseStopped();
        }
      }
    }
    if (D.free && D.bvel) looseBall(D.bvel, dt, 2.5);   // loose ball after a tackle
    // the forward and the slide: he hurdles it when he gets there (beaten: and runs on; stopped: and pulls up)
    const gap = heroBody().z - D.z;   // from the forward to where our man lies
    if (D.result === 'stopped' && D.contact && !D.hurdle && gap < 1.5 && gap > -0.3 && vz > 1.5) { D.hurdle = true; D.hurdleT = 0; D.stood = true; rival.play('hurdle', { fade: 0.12, loop: false, speed: 1.4, from: HURDLE_OFF, then: 'idle' }); }
    if (D.result === 'beaten' && !D.past && D.z > heroBody().z + 0.3) { D.past = true; D.cut = 0; }
    if (D.result === 'beaten' && D.side === D.s && !D.hurdle && d < 1.2) { D.hurdle = true; D.hurdleT = 0; rival.play('hurdle', { fade: 0.1, loop: false, speed: 1.5, from: HURDLE_OFF }); later((HURDLE_LAND - HURDLE_OFF) / 1.5, () => rival.play('run', { fade: 0.15, speed: RIVAL_RUN, from: (rivalRun.touchT + D.touchPhase * 2 * rivalRun.dur) % rivalRun.dur }), true); }
    if (D.past && !D.shotQueued && !S.drill && D.z > GOAL_Z - 8.6) { D.shotQueued = true; rivalShot(); }
    // cue ring over the dropping shoulder
    const sh = bone(rivalM, D.s > 0 ? 'LeftArm' : 'RightArm');
    // (swipe controls: the gauge itself goes to that side, with an arrow in it)
    if (sh) { sh.getWorldPosition(cue.position); cue.position.x += D.s * 0.12; cue.scale.setScalar(0.62 + 0.08 * Math.sin(D.t * 12)); cue.material.opacity = D.tapped || S.swipe ? 0 : D.dip * 0.95; }
    // camera: in front of the defender, looking back up the pitch at the forward. Beaten: it
    // backs away toward our goal ahead of him, so he keeps running at the lens with the
    // defender left behind him; rivalShot() cuts behind him for the strike
    if (D.contact) { const h = heroBody(), mx = (h.x + D.x) / 2, mz = (h.z + D.z) / 2, dd = fitDist(Math.abs(h.x - D.x) / 2 + 1.1, 4.8, 9); camTo(V(mx + D.side * 0.6, 1.3 + dd * 0.22, mz + dd), V(mx, 0.75, mz), 2.2); }   // both of them, from the front, however narrow the screen
    else if (D.shooting) { /* set by rivalShot */ }
    else if (D.past) { // through on goal: from behind and above him, as our own shots are seen, and the strike follows from there
      const c = behindCam(tmp.set(D.x, 0, D.z + 1.2)); camTo(c.pos, c.look, 3.2);
      if (!D.behind) { D.behind = true; snapCam(); }   // a hard cut like TV (swinging round 180° pointed the camera at the grass)
    }
    else { const cz = Math.max(heroM.position.z, DEF_Z) + DEF_CAM_BACK, beaten = D.result === 'beaten'; camTo(V(0.35 + D.x * (beaten ? 0.55 : 0.2), DEF_CAM_H, cz), V(D.x * (beaten ? 0.95 : 0.5), 0.8, Math.min(D.z + 1.5, heroM.position.z - 1.2)), beaten ? 4.5 : D.tapped ? 3 : 2.2); }
  }
  /** From behind and well above a man going at the goal from `at`: him below the middle of the picture, the goal across the top. */
  function behindCam(at) {
    const dir = tmp2.set(-at.x * 0.9, 0, GOAL_Z - at.z).normalize();
    return { pos: V(at.x - dir.x * 7.2, 3.8, at.z - dir.z * 7.2), look: V(at.x, 0, at.z).lerp(V(0, 0, GOAL_Z), 0.62).setY(0.3) };
  }
  // the defender's body on the ground plane (follows the slide), and the push that keeps the
  // forward outside it; legs are skipped while he hurdles them
  function heroBody() { const h = bone(heroM, 'Hips').getWorldPosition(tmp3); return { x: h.x, z: h.z }; }
  const BODY = [['Hips', 0.68], ['Spine02', 0.66], ['Head', 0.55]], LEGS = [['LeftLeg', 0.5], ['RightLeg', 0.5], ['LeftFoot', 0.46], ['RightFoot', 0.46]];
  function separate(dt) {
    const air = D.hurdleT >= 0 && D.hurdleT < 0.5, x0 = D.x;
    for (const [n, r] of air ? BODY : BODY.concat(LEGS)) {
      const p = bone(heroM, n).getWorldPosition(tmp3);
      const dx = D.x - p.x, dz = D.z - p.z;
      if (dx * dx + dz * dz >= r * r) continue;
      // slide sideways to the edge (keeps his run line), toward the side he is already on
      const sx = Math.sign(dx) || D.cutDir || 1;
      D.x = p.x + sx * Math.sqrt(Math.max(0, r * r - dz * dz));
    }
    D.x = x0 + clamp(D.x - x0, -6 * dt, 6 * dt);   // he is moved out of the way at a run, never thrown there in a frame
  }
  // pose layer for the forward: shoulder drop (after the mixer)
  function poseRival() {
    if (!D.active || !rivalM.visible) return;
    const b = (n) => bone(rivalM, n);
    const fwd = V(0, 0, 1).applyQuaternion(rivalM.quaternion);
    // the hurdle is cut from the keeper's leap-and-catch, both arms straight up: carry them
    // like a runner clearing a tackle instead (left arm forward, right arm back)
    const hw = rival.A.hurdle.isScheduled() ? rival.A.hurdle.getEffectiveWeight() : 0;
    if (hw > 0) {
      const left = V(1, 0, 0).applyQuaternion(rivalM.quaternion), up = V(0, 1, 0);
      const dir = (l, u, f) => V().addScaledVector(left, l).addScaledVector(up, u).addScaledVector(fwd, f);
      aimBone(b('LeftArm'), b('LeftForeArm'), dir(0.3, -0.8, 0.45), hw); aimBone(b('LeftForeArm'), b('LeftHand'), dir(-0.1, 0.25, 0.9), hw);
      aimBone(b('RightArm'), b('RightForeArm'), dir(-0.35, -0.75, -0.5), hw); aimBone(b('RightForeArm'), b('RightHand'), dir(-0.15, -0.55, -0.6), hw);
    }
    if (D.dip <= 0) return;
    const a = D.dip * 0.32 * D.s;   // + s drops toward +x
    rotateWorld(b('Spine01'), fwd, -a * 0.6); rotateWorld(b('Spine'), fwd, -a * 0.5); rotateWorld(b('neck'), fwd, a * 0.5);
  }
  function defenseStopped() {
    setPhase('resolved');
    emit('result', { kind: 'stopped', by: 'us' });
    if (S.drill) { later(1.1, done); return; }
    sfx('crowd_cheer', 0.7); fansCheer('us', 0.8);
    later(1.5, done);
  }
  function rivalShot() {
    // set the forward behind the ball and strike
    D.shooting = true; D.free = true;
    const s = D.cutDir;
    // last stride straight on from his run; the ball rolls on, slowing, onto the striking boot
    const T = STRIDE_T, p0 = rivalM.position.clone(), v0 = (D.vel || V(0, 0, RUN_SPEED)).clone();
    if (v0.length() < 0.5) v0.set(0, 0, RUN_SPEED);
    const p1 = p0.clone().addScaledVector(v0.clone().normalize(), strideLen(v0.length()));
    const toGoal = (at) => V(-at.x * 0.9, 0, GOAL_Z - at.z).normalize();
    const g0 = toGoal(p1), off = rivalFoot.clone().applyAxisAngle(V(0, 1, 0), Math.atan2(g0.x, g0.z)); off.y = 0;
    const b0 = ballHolder.position.clone(), from = p1.clone().add(off); from.y = BALL_R;
    const dir = toGoal(from), yaw = Math.atan2(dir.x, dir.z);
    const roll = from.distanceTo(b0), bm0 = (D.ballV || v0).clone().setY(0).multiplyScalar(T);
    if (bm0.length() > roll * 2.5) bm0.setLength(roll * 2.5);   // never past the boot and back
    D.shot = Object.assign(lastStride(p0, v0, p1), { t: 0, y0: D.yaw, y1: D.yaw + wrapAngle(yaw - D.yaw), b0, b1: from.clone(), bm0, bm1: from.clone().sub(b0).setY(0).normalize().multiplyScalar(0.5 * T) });
    rivalFeet.stepNow(STRIDE_A, 0.08, 'Left');
    rival.play('kick', { fade: 0.1, loop: false, from: KICK_FROM, speed: KICK_STEP, then: 'idle' });
    // the engine said whether he scores; a miss is a save or wide, for the look of it
    const tx = -s * (1.2 + Math.random() * 0.9), ty = 0.3 + Math.random() * 1.2;
    let target, outcome;
    if (D.after === 'conceded') { target = V2(tx, ty); outcome = 'goal'; }
    else if (Math.random() < 0.6) { target = V2(tx * 0.7, ty); outcome = 'save'; }
    else { target = V2(-s * (GW / 2 + 0.5 + Math.random() * 0.6), ty + 0.3); outcome = 'miss'; }
    launch({ from, target, power: 0.75, q: 'good', outcome, by: 'them' });
    D.kick = { t: 0, at: T };
    // from behind and above him, where the camera already is
    const c = behindCam(from); camTo(c.pos, c.look, 2.4);
    if (!D.behind) { D.behind = true; snapCam(); }
  }

  // -------------------------------------------------------------- prop drills (training pitch): duvar pası, ışık avı, dur kalk
  // The drill component keeps the rules and the clock (packages/economy: ms since the round
  // began). The scene gets the script up front (`setup`), runs on the same clock from `go`
  // (Date.now() − epoch, so the app and a WebView agree to the millisecond) and is told what
  // the player did. In dur kalk our player stays where he is and the turf runs under him;
  // the camera looks down far enough that nothing standing still is in view.
  const PAS_Z = -5, PAS_WALL = 5.2, PAS_FOOT = 0.5, RUN_Z = -12, LANE = 1.25, CUE_MS = 700, POOL = 12, CONE_M = 5;
  /** Işık avı: the six lamps round the centre spot (x, z from it; +x is the left of the screen). */
  const POD_AT = [[1.5, 1.3], [0, 2.6], [-1.5, 1.3], [-1.5, -1.3], [0, -2.6], [1.5, -1.3]];
  const LAMP = { off: 0x5d6650, locked: 0x5a2a24, on: 0xcffd5c, gold: 0xffc04a, red: 0xff5a47 };
  let PD = null;
  const props = env.training ? buildProps() : null;
  function buildProps() {
    const group = (...list) => { const g = new THREE.Group(); list.forEach((m) => g.add(m)); g.visible = false; scene.add(g); return g; };
    const std = (color, o) => new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0, ...o });
    const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; return m; };
    const flat = (w, l, tex, y) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false })); m.rotation.x = -Math.PI / 2; m.position.y = y; return m; };
    const dark = std(0x15180f, { roughness: 0.5 });
    // duvar pası: a rebound board, the two spots the ball comes back to and the closing ring
    const face = new THREE.MeshBasicMaterial({ toneMapped: false, map: canvasTex(512, 176, (g, w, h) => {
      g.fillStyle = '#12150d'; g.fillRect(0, 0, w, h); g.strokeStyle = '#CFFD5C'; g.lineWidth = 10; g.strokeRect(9, 9, w - 18, h - 18);
      g.fillStyle = '#7d9a35'; g.font = '800 italic 62px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('STREETBORN', w / 2, h / 2 + 4);
    }) });
    const board = mesh(new THREE.BoxGeometry(3.6, 1.25, 0.2), [dark, dark, dark, dark, dark, face], 0, 0.625, PAS_Z + PAS_WALL);
    const spots = [0, 1].map((sd) => { const m = floorRing(openTex); m.visible = true; m.scale.setScalar(0.72); m.position.set(sd ? -PAS_FOOT : PAS_FOOT, 0.02, PAS_Z + 0.6); return m; });
    const closing = floorRing(ringTex); closing.visible = true; closing.position.y = 0.03;
    const pas = group(board, ...spots, closing);
    // white, so one texture takes every lamp colour
    const whiteRing = canvasTex(128, 128, (g, w) => { g.strokeStyle = '#fff'; g.lineWidth = 9; g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 10, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 0.35; g.lineWidth = 22; g.stroke(); });
    const whiteGlow = canvasTex(64, 64, (g, w) => { const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2); gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, w); });
    const lensTex = canvasTex(128, 128, (g, w) => { const gr = g.createRadialGradient(w / 2, w / 2, w * 0.08, w / 2, w / 2, w / 2 - 3); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.7, '#e2e2e2'); gr.addColorStop(1, '#8c8c8c'); g.fillStyle = gr; g.beginPath(); g.arc(w / 2, w / 2, w / 2 - 3, 0, Math.PI * 2); g.fill(); });
    const rubber = std(0x1a1a1a, { roughness: 0.9 });
    // ışık avı: six lamps on the turf; the lens takes the colour, the ring closes as its time runs out
    const podBase = new THREE.CylinderGeometry(0.46, 0.52, 0.09, 28), podLens = new THREE.CircleGeometry(0.4, 28);
    const pods = POD_AT.map(([x, z]) => {
      const top = new THREE.Mesh(podLens, new THREE.MeshBasicMaterial({ map: lensTex, color: LAMP.off, toneMapped: false })); top.rotation.x = -Math.PI / 2; top.position.y = 0.093;
      const ring = flat(1.3, 1.3, whiteRing, 0.03);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: whiteGlow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false })); glow.position.y = 0.3;
      const g = new THREE.Group(); g.add(mesh(podBase, rubber, 0, 0.045, 0), top, ring, glow); g.position.set(x, 0, RUN_Z + z);
      return { g, top, ring, glow };
    });
    const isik = group(...pods.map((p) => p.g));
    // dur kalk: lane marks that run with the turf, cones every few metres, the signal as a ring round his feet
    const dashTex = canvasTex(16, 128, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = 'rgba(245,250,240,0.75)'; g.fillRect(0, 0, w, h * 0.45); });
    dashTex.wrapT = THREE.RepeatWrapping; dashTex.repeat.set(1, 15);
    const lanes = [-0.5, 0.5].map((k) => { const m = flat(0.07, 30, dashTex, 0.012); m.position.x = k * LANE * 1.5; m.position.z = RUN_Z + 9; return m; });
    const aura = flat(1.3, 1.3, whiteRing, 0.02), auraCue = flat(1.3, 1.3, whiteRing, 0.03), auraGlow = flat(1.3, 1.3, whiteGlow, 0.015);
    auraGlow.material.blending = THREE.AdditiveBlending;
    for (const m of [aura, auraCue, auraGlow]) m.position.z = RUN_Z;
    const dur = group(...lanes, auraGlow, aura, auraCue);
    const orange = std(0xff7a2e), white = std(0xf2f2ee);
    const coneG = new THREE.ConeGeometry(0.2, 0.48, 20), baseG = new THREE.BoxGeometry(0.48, 0.04, 0.48), bandG = new THREE.CylinderGeometry(0.105, 0.135, 0.08, 20);
    const pool = Array.from({ length: POOL }, () => group(mesh(coneG, orange, 0, 0.26, 0), mesh(baseG, orange, 0, 0.02, 0), mesh(bandG, white, 0, 0.28, 0)));
    return { pas, spots, closing, isik, pods, dur, aura, auraCue, auraGlow, pool, dashTex };
  }
  const pdNow = () => (PD.epoch === null ? 0 : PD.frozen !== null ? PD.frozen : Date.now() - PD.epoch);
  const PD_CAM = {
    pas: { pos: V(0, 2.9, PAS_Z - 4.2), look: V(0, 0.6, PAS_Z + 2.6), fov: 50 },
    isik: { pos: V(0, 8.6, RUN_Z - 7.2), look: V(0, 0, RUN_Z + 0.1), fov: 44 },
    dur: { pos: V(0, 7.6, RUN_Z - 4.6), look: V(0, 0, RUN_Z + 2.6), fov: 48 },
  };
  function propSetup(c) {
    timers.forEach((t) => (t.dead = true)); timers.length = 0; resetScene();
    S.drill = null; setTargets(null); keeper.root.visible = false; rivalM.visible = false; dropStroke(); S.swipe = false;
    M.live = false; IN.state = 'idle';   // a prop drill is not a moment: it never reports done
    PD = {
      type: c.type, epoch: null, frozen: null, over: null, i: 0, beats: c.beats || [], vel: V(), blink: 0, wob: 0,
      light: null, lockUntil: 0, to: V(0, 0, RUN_Z), pop: POD_AT.map(() => 0), hits: 0,
      phases: c.phases || [], v0: c.v0 || 0, vmax: c.vmax || 1, ramp: c.ramp || 1, hold: false, holdAt: 0, down: false, v: 0, tread: 0, slip: 0, last: 0,
    };
    for (const k of ['pas', 'isik', 'dur']) props[k].visible = k === c.type;
    props.pool.forEach((g) => (g.visible = false));
    const z = c.type === 'pas' ? PAS_Z : RUN_Z;
    heroM.position.set(0, 0, z); heroM.rotation.set(0, 0, 0); heroM.visible = true; hero.snap('idle'); heroFeet.reset();
    ballHolder.visible = ballShadow.visible = c.type !== 'isik';
    ballHolder.position.set(0, BALL_R, c.type === 'pas' ? PAS_Z + PAS_WALL - 0.25 : z + 1.6);
    const cam = PD_CAM[c.type]; camTo(cam.pos, cam.look, 3); camPos.copy(cam.pos); camLook.copy(cam.look); fovTarget = cam.fov; camera.fov = cam.fov;
    setPhase('drill');
  }
  /** What the drill component tells the scene: see PropDrillCmd in scene.d.ts. */
  function propDrill(c) {
    if (!props) return;
    if (c.op === 'setup') { propSetup(c); return; }
    if (!PD) return;
    if (c.op === 'go') { PD.epoch = c.epoch; return; }
    if (c.op === 'kick') {            // duvar pası: a pass on the beat
      PD.i++; hero.play(c.s ? 'kick' : 'kickL', { loop: false, from: 0.44, speed: 1.4, fade: 0.06, then: 'idle', thenOpts: { fade: 0.25 } });
      if (c.perfect) burst(V(c.s ? -PAS_FOOT : PAS_FOOT, 0.2, PAS_Z + 0.6), 26, 2.4);
    } else if (c.op === 'light') PD.light = c.pod < 0 ? null : c;
    else if (c.op === 'hit') {        // ışık avı: he darts to the lamp and stops just short of it
      const p = props.pods[c.pod].g.position, d = tmp.copy(p).sub(heroM.position).setY(0), len = d.length();
      PD.to.copy(p).addScaledVector(d, len > 0.7 ? -0.6 / len : 0); PD.pop[c.pod] = 1; PD.hits++;
      burst(V(p.x, 0.3, p.z), c.gold ? 60 : c.fast ? 30 : 14, c.gold ? 4 : 2.6); buzz(c.fast ? 14 : 8);
    } else if (c.op === 'wrong') { PD.lockUntil = pdNow() + c.ms; PD.wob = 0.35; shake = reduced ? 0 : 0.14; buzz(30); }
    else if (c.op === 'hold') { PD.hold = c.on; if (c.on) { PD.holdAt = c.t; PD.down = false; } }
    else if (c.op === 'caught') { PD.down = true; PD.hold = false; PD.slip += c.back; PD.blink = 0.7; PD.wob = 0.4; shake = reduced ? 0 : 0.22; buzz(40); }
    else if (c.op === 'end') {
      PD.over = c.won ? 'done' : 'miss'; PD.hold = false;
      if (PD.type === 'pas' && !c.won) PD.vel.copy(ballHolder.position).sub(tmp.set(0, 0.4, PAS_Z + PAS_WALL)).setY(0).normalize().multiplyScalar(7);
      if (c.won) { burst(heroM.position.clone().setY(1.2), 160, 5); later(PD.type === 'pas' ? 0 : 0.25, () => hero.play('cheer', { fade: 0.25 })); }
      else if (PD.type !== 'pas') hero.play('idle', { fade: 0.3 });
    }
  }
  /** Işık avı: a touch on the pitch is a tap on the nearest lamp, if one is near enough. */
  function podTap(e) {
    if (PD.epoch === null || PD.over) return;
    const p = at(e); let best = -1, bd = Math.max(46, W * 0.17);
    props.pods.forEach((pod, i) => { const q = tmp.copy(pod.g.position).project(camera), d = Math.hypot((q.x * 0.5 + 0.5) * W - p.x, (-q.y * 0.5 + 0.5) * H - p.y); if (d < bd) { bd = d; best = i; } });
    if (best >= 0) emit('swipe', { kind: 'pod', pod: best, t: pdNow() });
  }
  function updateProp(dt, rdt) {
    const now = pdNow(), pos = ballHolder.position, cam = PD_CAM[PD.type];
    camTarget.pos.copy(cam.pos); camTarget.look.copy(cam.look); camTarget.k = 3; fovTarget = cam.fov;
    if (PD.wob > 0) PD.wob -= rdt;
    if (PD.blink > 0) { PD.blink -= rdt; heroM.visible = PD.blink <= 0 || Math.floor(PD.blink * 14) % 2 === 0; }
    if (PD.type === 'pas') {
      const b = PD.beats, i = Math.min(PD.i, b.length - 1), foot = (sd, out) => out.set(sd ? -PAS_FOOT : PAS_FOOT, BALL_R, PAS_Z + 0.6);
      const live = !PD.over && b.length > 0;
      if (PD.over === 'miss') { pos.addScaledVector(PD.vel, dt); PD.vel.multiplyScalar(Math.exp(-0.7 * dt)); ball.rotation.x -= (PD.vel.length() / BALL_R) * dt; }
      else if (live) {
        const t0 = i === 0 ? 0 : b[i - 1].t, t1 = b[i].t, u = clamp((now - t0) / (t1 - t0), 0, 1.3);
        const wallP = tmp2.set((i === 0 ? 0 : b[i - 1].s ? -0.2 : 0.2) + (b[i].s ? -0.2 : 0.2), 0.42, PAS_Z + PAS_WALL - 0.24);
        if (i === 0 && u < 0.5) pos.set(0, BALL_R, PAS_Z + PAS_WALL - 0.25);
        else if (u < 0.5) { const f = u / 0.5; pos.lerpVectors(foot(b[i - 1].s, tmp), wallP, f); pos.y += Math.sin(f * Math.PI) * 0.18; ball.rotation.x += 22 * dt; }
        else { const f = (u - 0.5) / 0.5; pos.lerpVectors(wallP, foot(b[i].s, tmp), f); pos.y = Math.max(BALL_R, pos.y + Math.sin(Math.min(1, f) * Math.PI) * 0.12); ball.rotation.x -= 22 * dt; }
        // the ring closes on the spot the ball is coming back to
        const left = b[i].t - now, k = clamp(left / CUE_MS, 0, 1);
        props.closing.visible = PD.epoch !== null && left < CUE_MS; props.closing.position.set(b[i].s ? -PAS_FOOT : PAS_FOOT, 0.03, PAS_Z + 0.6);
        props.closing.scale.setScalar(0.72 * (1 + k * 1.7)); props.closing.material.opacity = 0.35 + 0.65 * (1 - k);
        props.spots.forEach((m, sd) => (m.material.opacity = sd === b[i].s ? 1 : 0.3));
      }
      if (!live) props.closing.visible = false;
    } else if (PD.type === 'isik') {
      const L = PD.over ? null : PD.light, locked = now < PD.lockUntil;
      props.pods.forEach((p, i) => {
        const lit = !!L && now >= L.on && now < L.on + L.life && (i === L.pod || i === L.decoy);
        const col = lit ? (i === L.decoy ? LAMP.red : L.gold ? LAMP.gold : LAMP.on) : locked ? LAMP.locked : LAMP.off;
        const k = lit ? clamp((now - L.on) / L.life, 0, 1) : 0;
        p.top.material.color.setHex(col);
        p.ring.visible = lit && i === L.pod; p.ring.scale.setScalar(0.82 + (1 - k) * 0.95); p.ring.material.color.setHex(col); p.ring.material.opacity = 0.45 + 0.55 * k;
        p.glow.visible = lit; p.glow.material.color.setHex(col); p.glow.scale.setScalar(1.9 + Math.sin(simTime * 14) * 0.14); p.glow.material.opacity = locked ? 0.3 : 0.8;
        if (PD.pop[i] > 0) PD.pop[i] = Math.max(0, PD.pop[i] - rdt * 4);
        p.g.scale.setScalar(1 + PD.pop[i] * 0.5);
      });
      // he darts to the lamp that was tapped
      const dx = PD.to.x - heroM.position.x, dz = PD.to.z - heroM.position.z, d = Math.hypot(dx, dz);
      if (d > 0.06) {
        const s = Math.min(d, 12 * rdt); heroM.position.x += (dx / d) * s; heroM.position.z += (dz / d) * s;
        let turn = Math.atan2(dx, dz) - heroM.rotation.y; turn = Math.atan2(Math.sin(turn), Math.cos(turn)); heroM.rotation.y += turn * Math.min(1, rdt * 22);
        if (hero.cur !== hero.A.run && !PD.over) hero.play('run', { fade: 0.06, speed: 1.6 });
      } else if (hero.cur === hero.A.run) hero.play('idle', { fade: 0.16 });
      heroM.rotation.z = PD.wob > 0 ? Math.sin(simTime * 42) * 0.14 * (PD.wob / 0.35) : 0;
    } else {
      const ph = PD.phases.find((x) => now < x.end) || PD.phases[PD.phases.length - 1];
      const light = PD.epoch === null || !ph || now < ph.amber ? 'on' : now < ph.red ? 'gold' : 'red';
      const run = PD.hold && !PD.down && !PD.over && light !== 'red';
      PD.v = run ? Math.min(PD.vmax, PD.v0 + ((PD.vmax - PD.v0) * Math.max(0, now - PD.holdAt)) / PD.ramp) : PD.v * Math.exp(-rdt / 0.07);
      const back = Math.min(PD.slip, 12 * rdt); PD.slip -= back;
      const el = clamp((now - PD.last) / 1000, 0, 0.25); PD.last = now;   // by the drill clock: a slow frame does not shorten the run
      PD.tread = Math.max(0, PD.tread + PD.v * el - back);
      if (PD.v > 0.5) hero.play('run', { fade: 0.12, speed: clamp(PD.v / heroRun.ground, 0.55, 1.7) });
      else if (hero.cur === hero.A.run && !PD.over) hero.play('idle', { fade: 0.2 });
      heroM.rotation.z = PD.wob > 0 ? Math.sin(simTime * 42) * 0.14 * (PD.wob / 0.4) : 0;
      heroM.rotation.x += ((PD.v / PD.vmax) * 0.14 - heroM.rotation.x) * Math.min(1, rdt * 8);
      fovTarget = cam.fov + 7 * (PD.v / PD.vmax);
      // the signal round his feet: lime, then amber with a ring closing on it, then red
      const col = LAMP[light], pulse = light === 'red' ? 0.75 + Math.sin(simTime * 16) * 0.25 : 1;
      props.aura.material.color.setHex(col); props.aura.scale.setScalar(1.25); props.aura.material.opacity = pulse;
      props.auraGlow.material.color.setHex(col); props.auraGlow.scale.setScalar(2.6); props.auraGlow.material.opacity = 0.5 * pulse;
      props.auraCue.visible = light === 'gold';
      if (light === 'gold') { const k = clamp((ph.red - now) / (ph.red - ph.amber), 0, 1); props.auraCue.material.color.setHex(col); props.auraCue.scale.setScalar(1.25 * (1 + k * 1.6)); props.auraCue.material.opacity = 0.4 + 0.6 * (1 - k); }
      // the ball at his feet
      const moving = PD.v > 0.5, a = hero.A.run.time * ((Math.PI * 2) / heroRun.dur);
      pos.set(Math.sin(a) * (moving ? 0.1 : 0), BALL_R, RUN_Z + 1.3 + (moving ? 0.3 + Math.sin(a * 2) * 0.2 : 0)); ball.rotation.x += (PD.v / BALL_R) * rdt * 0.5;
      // cones by the lane, every few metres of turf
      let n = 0;
      for (let m = Math.ceil((PD.tread - 4.5) / CONE_M) * CONE_M; m < PD.tread + 19 && n + 1 < POOL; m += CONE_M) {
        for (const sd of [-1, 1]) { const g = props.pool[n++]; g.visible = true; g.position.set(sd * (LANE * 1.5 + 0.55), 0, RUN_Z + m - PD.tread); }
      }
      for (; n < POOL; n++) props.pool[n].visible = false;
      props.dashTex.offset.y = -(PD.tread / 2) % 1;
      pitchTex.offset.y = -(PD.tread / PL) % 1;
    }
  }

  // -------------------------------------------------------------- per-frame
  const tmp = V(), tmp2 = V(), tmp3 = V();
  function bez(u, out) { const a = 1 - u; return out.set(0, 0, 0).addScaledVector(flight.p0, a * a).addScaledVector(flight.c, 2 * a * u).addScaledVector(flight.p1, u * u); }
  function bezD(u, out) { return out.copy(flight.c).sub(flight.p0).multiplyScalar(2 * (1 - u)).addScaledVector(tmp2.copy(flight.p1).sub(flight.c), 2 * u); }

  function updateKick(dt) {
    if (S.phase === 'runup' || (S.phase === 'aim' && S.run)) updateRunup(dt);
    else if (S.phase === 'kick') {
      S.kickT += dt;
      if (S.stride) strideMove(heroM, hero, S.stride, S.kickT);
      if (S.kickT >= S.kickAt) startFlight();
    }
    if (D.kick && D.kick.t >= 0) { D.kick.t += dt; if (D.kick.t >= D.kick.at) { D.kick.t = -1; startFlight(); } }
  }
  function startFlight() {
    if (S.phase === 'kick') setPhase('flight');
    flight.active = true; sfx(flight.by === 'us' && S.perfect ? 'kick_power' : 'kick'); buzz(18); fovTarget = 44;
    flight.camFrom = camPos.clone();
    if (!(S.drill && S.drill.targets)) later(flight.keeper.wait, keeperGo, true);
  }
  function updateBall(dt, rdt) {
    NB.near = false; NB.touch = 0; NB.inside = false;
    if (!flight.active) return;
    const pos = ballHolder.position;
    if (flight.held) { // in his hands: gathered in over a moment, not snapped there
      flight.grab = Math.min(1, flight.grab + dt / 0.09);
      pos.lerp(keeper.handsWorld(), flight.grab);
      return;
    }
    if (flight.mode === 'curve') {
      flight.u += dt / flight.D;
      const u = Math.min(flight.u, 1); bez(u, pos);
      if (!slowTimer && (S.drill ? S.drillShot && (S.drillShot.near || S.drillShot.gold) : flight.outcome === 'goal' || flight.outcome === 'save') && pos.z > GOAL_Z - (S.drill ? 0.9 : 2.2) && !reduced) slowTimer = S.drill ? 0.35 : 0.55;
      // a save is made at his hands, or (should the dive fall short of them) as the ball reaches the keeper's line
      if (flight.outcome === 'save' && (pos.distanceTo(keeper.handsWorld()) < 0.3 || u >= flight.keeper.uK)) {
        flight.mode = 'free'; bezD(u, flight.vel).multiplyScalar(1 / flight.D);
        if (flight.keeper.catch) flight.held = true;
        else flight.vel.set(Math.sign(pos.x - keeper.root.position.x || 1) * (1.6 + Math.random()), 2.4 + Math.random() * 1.2, -Math.abs(flight.vel.z) * 0.3);
        resolve('save');
      } else if (flight.u >= 1) {
        bezD(1, flight.vel).multiplyScalar(1 / flight.D);
        flight.mode = 'free';
        if (S.drill) { drillLand(); flight.through = !!S.drill.targets && flight.outcome === 'goal'; flight.at.copy(pos); }
        if (flight.outcome === 'post') { flight.vel.z *= -0.45; flight.vel.x *= -0.6; flight.vel.y = 1.5; resolve('post'); }
        else if (flight.outcome === 'miss') resolve('miss');
      }
    } else {
      flight.free += dt;
      // (short steps: the ball does 0.3 m in a frame, and the net it runs into is soft)
      const steps = Math.max(1, Math.ceil(dt * 120)), h = dt / steps, vel = flight.vel;
      for (let i = 0; i < steps; i++) {
        vel.y -= 9.8 * h; pos.addScaledVector(vel, h);
        netBall(pos, vel, h);
        // target practice: from the targets to the net the ball stays on the camera's line through
        // the point where it crossed their plane, and the net holds it there. Seen from behind the
        // shooter, a ball flying on into the goal, or dropping down the net, would be drawn across
        // a ring it had missed.
        if (flight.through) {
          vel.x = 0; vel.y = 0;
          if (!flight.stuck) {
            const cam = camera.position, k = (pos.z - cam.z) / (flight.p1.z - cam.z);
            const x = cam.x + (flight.p1.x - cam.x) * k, y = cam.y + (flight.p1.y - cam.y) * k;
            if (Math.abs(x) <= GW / 2 - BALL_R && y >= BALL_R && y <= GH - BALL_R) {
              pos.x = x; pos.y = y; flight.at.copy(pos);
              // the back of the net has given and brought it back: it stays where the mesh hangs
              if (flight.resolved && vel.z <= 0 && pos.z <= GOAL_Z + GD - BALL_R) flight.stuck = true;
            } else { // the side or the roof of the net: it stops there, and that panel takes the blow
              const f = Math.abs(x) > GW / 2 - BALL_R ? (x > 0 ? 1 : 2) : y > GH - BALL_R ? 3 : -1;
              if (f >= 0) NET.kick(f, flight.at, Math.abs(vel.z) * 0.6);
              flight.stuck = true; resolve('goal');
            }
          }
          if (flight.stuck) { pos.copy(flight.at); vel.z = 0; flight.spin.multiplyScalar(Math.exp(-13 * h)); }
        }
        if (pos.y < BALL_R) { // a bounce scrubs speed; a rolling ball only slows a little
          pos.y = BALL_R; const impact = -vel.y;
          if (impact > 0.4) { vel.y = impact * 0.45; vel.x *= 0.85; vel.z *= 0.85; }
          else { vel.y = 0; const f = Math.exp(-0.9 * h); vel.x *= f; vel.z *= f; }
        }
      }
      // a beaten keeper lies in the net: the ball rolls round him, never through (and the net still holds it)
      const pushed = keeper.pushOut(pos, BALL_R);
      if (pushed) { const into = vel.dot(pushed); if (into < 0) vel.addScaledVector(pushed, -into * 1.4); vel.multiplyScalar(0.7); netBall(pos, vel, 0); if (pos.y < BALL_R) pos.y = BALL_R; }
      if (NB.touch > 0) flight.spin.multiplyScalar(Math.exp(-9 * dt));   // the mesh takes the spin off it
      // a goal is a goal once the ball is in the net, and also if something in there (the keeper on the turf) has kept it off the mesh
      if (flight.outcome === 'goal' && !flight.resolved) {
        if (slowTimer > 0 && vel.z > 1) slowTimer = Math.max(slowTimer, 0.1);   // the slow motion it came in with lasts until the net has taken it
        if (NB.inside || flight.free > 0.35) resolve('goal');
      }
      if (pos.z > GOAL_Z + 3.5) { pos.z = GOAL_Z + 3.5; vel.z *= -0.2; }
    }
    ball.rotation.x += flight.spin.x * dt * (flight.mode === 'curve' ? 1 : 0.3); ball.rotation.y += flight.spin.y * dt;
    if ((S.phase === 'flight' || D.shooting || (P.active && S.phase === 'passing')) && !flight.resolved) {
      const back = flight.p1.clone().sub(flight.p0).setY(0).normalize();
      if (flight.by !== 'us') {
        // A teammate's first-time finish, or their forward's shot: the camera stays behind the
        // play and only turns to the goal and closes in with its lens until the goal fills the
        // picture (flying in from there took it through the men in between).
        camTarget.look.lerp(tmp.set(pos.x * 0.25, 1.0, GOAL_Z), 1 - Math.exp(-7 * rdt));
        fovTarget = clamp(THREE.MathUtils.radToDeg(2 * Math.atan((GW / 2 + 0.1) / (camPos.distanceTo(tmp2.set(0, 1, GOAL_Z)) * camera.aspect))), 30, 50);
        camTarget.k = 2;
      } else if (S.drill && S.drill.targets) {
        camTarget.look.lerp(tmp.set(pos.x * 0.7, Math.max(0.8, pos.y), GOAL_Z), 1 - Math.exp(-9.75 * rdt));
        // target practice: on the ball's own line and near the height it arrives at, so that on
        // the way in it is drawn over the spot it is going to and not over the ring beside it
        if (flight.mode === 'curve') camTarget.pos.copy(pos).addScaledVector(back, -3.2).setY(0.75 + flight.p1.y * 0.5);
        if (camTarget.pos.z > GOAL_Z - 4.6) camTarget.pos.z = GOAL_Z - 4.6;
        camTarget.k = 4.2;
      } else {
        camTarget.look.lerp(tmp.set(pos.x * 0.7, Math.max(0.8, pos.y), GOAL_Z), 1 - Math.exp(-9.75 * rdt));
        // It goes after the ball over the striker's head and comes down in front of him, before
        // the goal. (It used to drop to shoulder height behind the ball at once, which took it
        // past his ear, or through the wall, with his back across the picture.)
        // It passes him on the side the ball is going to, so he leaves the picture by its edge.
        const u = smooth(0, 1, clamp(flight.u, 0, 1)), from = flight.camFrom || camPos, side = flight.p1.x >= flight.p0.x * 0.3 ? 1 : -1;
        const end = tmp3.set(flight.p1.x * 0.35 + side * 1.4, 2.0, Math.max(GOAL_Z - 6.8, flight.p0.z + 2.2));
        camTarget.pos.lerpVectors(from, end, u); camTarget.pos.y = lerp(Math.max(from.y, 2.9), 2.0, u * u);
        camTarget.k = 4.2;
      }
    }
    // (each point of the streak knows how fast the ball was there: a ball the net has all but stopped would have the points of a second lying on top of each other, adding up to a white blaze over it)
    const tp = pos.clone(); tp.w = trailPts[0] && dt > 1e-5 ? clamp(tp.distanceTo(trailPts[0]) / dt / 6, 0, 1) : 1;
    trailPts.unshift(tp); if (trailPts.length > TRAIL) trailPts.pop();
  }
  function updateTrail(dt) {
    if (trailFade < 1) trailFade = Math.max(0, trailFade - dt * 1.6);
    // it follows the ball until the outcome (through the goal mouth too), then fades; and it is never brighter than the ball is fast right now
    const lit = flight.active && (!flight.resolved || trailFade < 1), live = trailPts[0] ? trailPts[0].w : 0;
    trail.forEach((s, i) => { const p = trailPts[i]; if (!p || !lit) { s.material.opacity = 0; return; } s.position.copy(p); const k = 1 - i / TRAIL; s.scale.setScalar(0.32 * k + 0.05); s.material.opacity = 0.55 * k * Math.min(p.w, live) * (flight.resolved ? trailFade : 1); });
  }

  // -------------------------------------------------------------- loop
  const clock = new THREE.Clock();
  let simTime = 0, worldTime = 0, raf = 0, paused = false, disposed = false, broken = 0, blind = 0, dead = false, glLost = 0;
  const timers = [];
  // later(): game-clock timers so slow motion and test stepping stay in sync
  function later(sec, fn, world = false) { timers.push({ at: (world ? worldTime : simTime) + sec, fn, world }); }
  function runTimers() { const due = timers.filter((t) => (t.world ? worldTime : simTime) >= t.at); if (!due.length) return; for (const t of due) timers.splice(timers.indexOf(t), 1); for (const t of due) if (!t.dead) t.fn(); }
  function frame() {
    if (disposed || dead) return;
    raf = requestAnimationFrame(frame);
    const raw = clock.getDelta(), rdt = Math.min(raw, 1 / 20);
    // (while the browser has the GL context the picture stands still, so the moment waits too:
    // it used to run on unseen, and came back answered by nobody)
    if (paused || glLost) return;
    safeStep(rdt); if (dead) return;
    try { renderer.info.reset(); composer.render(); blind = 0; } catch (e) { log('draw', e); if (++blind > 30) fatal(e); }
    govern(raw);
  }
  // A frame that throws must not freeze the match on a picture: the moment is ended (the
  // screen moves on) and the next one starts clean.
  function safeStep(rdt) {
    try { step(rdt); broken = 0; } catch (e) {
      log('frame', e);
      if (++broken > 30) { fatal(e); return; }
      try { if (M.live) done(); } catch (x) { log('done', x); }
    }
  }
  // Only a scene that cannot draw at all gives up (every frame throws, or the browser took the
  // GL context away and did not give it back): it says so once and stops, and the screen
  // falls back to the 2D match, which carries on from the same moment.
  function fatal(why) {
    if (dead || disposed) return;
    dead = true; cancelAnimationFrame(raf);
    log('fatal', why); emit('failed', String((why && why.message) || why).slice(0, 300));
  }
  const onGlLost = () => { if (!disposed && !glLost) glLost = setTimeout(() => fatal('webgl context lost'), 4000); };
  const onGlBack = () => { clearTimeout(glLost); glLost = 0; try { bakeEnvironment(); } catch (e) { log('restore', e); } };
  canvas.addEventListener('webglcontextlost', onGlLost); canvas.addEventListener('webglcontextrestored', onGlBack);
  // Quality governor: a phone that keeps missing frames draws fewer pixels, then drops the
  // bloom. Only ever steps down, so it cannot flicker between two levels.
  const gov = { t: 0, n: 0, wait: 2 };
  function govern(raw) {
    if (raw > 0.25 || cut.dir) return;                 // a background tab or a TV cut is not the phone being slow
    if ((gov.wait -= raw) > 0) return;
    gov.t += raw; gov.n++;
    if (gov.n < 90) return;
    const avg = gov.t / gov.n; gov.t = 0; gov.n = 0;
    if (avg < 1 / 45) return;
    if (quality < QUALITY.length - 1) { quality++; renderer.setPixelRatio(QUALITY[quality]); composer.setPixelRatio(QUALITY[quality]); resize(); }
    else if (bloom.enabled) bloom.enabled = false;
    else return;
    gov.wait = 1.5;
  }
  /** Eases a toward b at `rate` per second, the same at any frame rate. */
  const ease = (a, b, rate, rdt) => a + (b - a) * (1 - Math.exp(-rate * rdt));
  /** The screen never answered: the moment ends with the outcome that leaves the score alone. */
  function giveUp() {
    log('verdict', `no answer to ${IN.input && IN.input.kind} after ${VERDICT_MAX} s`);
    const i = IN.input || {};
    if (S.shotKind) shoot({ power: (i.power || 300) / 1000, outcome: 'saved', x: clamp(i.aim || 0, -900, 900), y: clamp(i.lift || 300, 60, 900), perfect: false, assisted: !!i.assisted, curl: i.curl, drill: S.drill ? { hit: null, gold: false, combo: 0, near: false } : undefined });
    else if (S.kind === 'pass') passTo(P.side, 'lost');
    else { emit('skipped'); IN.state = 'told'; slideVerdict(D.skip === 'stopped' ? 'stopped' : D.skip === 'conceded' ? 'conceded' : 'survived'); }
  }
  function step(rdt) {
    simTime += rdt; const time = simTime;
    // the moment's own clock: one that has not ended by now never will on its own
    if (M.live) { M.t += rdt; if (M.t > M.max) { log('moment', `ended by the clock in phase ${S.phase}`); done(); } }
    // the pace of the world
    const held = IN.state === 'sent' && (shotHeld() || passHeld() || slideHeld());
    if (held) { IN.hold += rdt; if (IN.hold >= VERDICT_MAX) giveUp(); }
    if (held && IN.state === 'sent') worldScale = 0.03;   // the action waits where the outcome has to show
    else if (S.phase === 'replay') { slowTimer = 0; worldScale = ease(worldScale, flight.resolved || ballHolder.position.z > GOAL_Z - 1.8 ? REPLAY_SLOW : 1, 21, rdt); }
    else if (S.phase === 'aim' && S.run && S.run.slow) {
      // swipe controls: the world waits for the stroke. The gauge runs on the real clock and he is where it says
      const r = S.run; r.real += rdt; r.g = shotGauge(r);
      worldScale = clamp((r.hold * r.g - r.s) / Math.max(runV(r.t, false) * rdt, 1e-6), 0.02, 1);
      if (r.g >= 1) expireShot();
    } else if (slowTimer > 0) { slowTimer -= rdt; worldScale = ease(worldScale, 0.3, 17, rdt); if (slowTimer <= 0) slowTimer = -1; }
    else if (S.phase === 'defend' && D.dip > 0 && !S.drill && !reduced) worldScale = ease(worldScale, READ_SLOW, 7.5, rdt);   // the shoulder has dropped: a breath to read it
    else worldScale = ease(worldScale, 1, S.phase === 'runup' ? 40 : 5, rdt);
    if (S.phase === 'aim' || S.phase === 'intro' || S.phase === 'defend-intro' || S.phase === 'pass') slowTimer = 0;
    const dt = rdt * worldScale;
    worldTime += dt; runTimers(); updateCut(rdt);

    reticle.position.x += (aim.x - reticle.position.x) * Math.min(1, rdt * 14);
    reticle.position.y += (aim.y - reticle.position.y) * Math.min(1, rdt * 14);
    reticle.scale.setScalar((S.reticleScale || 1) * (1 + Math.sin(time * 5) * 0.06 + (S.charging ? -0.12 : 0)));
    reticle.children[2].material.opacity = 0.25 + Math.sin(time * 5) * 0.15;

    hero.update(dt); if (rivalM.visible) rival.update(dt);
    for (const x of mates) if (x.m.visible) x.a.update(dt);
    for (const x of wall) if (x.m.visible) x.a.update(dt);
    for (const f of fans) f.a.update(dt);
    fansCalm(); stands.update(dt, worldTime);
    updateKick(dt); updateDefense(dt); updatePass(dt, rdt); poseRival(); poseMates(rdt);
    keeper.update(dt, time, flight.active ? ballHolder.position : null);
    heroFeet.on = hero.cur !== hero.A.slideR && hero.cur !== hero.A.slideL && !(PD && PD.type !== 'pas');   // he darts and runs on the spot in the other drills
    heroFeet.apply(dt);
    if (rivalM.visible) { rivalFeet.on = rival.cur !== rival.A.hurdle; rivalFeet.apply(dt); }
    for (const x of mates) if (x.m.visible) { x.feet.apply(dt); x.m.position.y = 0; x.ground.apply(); }
    for (const x of wall) if (x.m.visible) x.feet.apply(dt);
    for (const f of fans) f.feet.apply(dt);
    heroM.position.y = 0; heroGround.apply(); if (rivalM.visible) { rivalM.position.y = 0; rivalGround.apply(); }
    updateBall(dt, rdt); updateNet(dt); updateConfetti(dt); updateTrail(dt); updateTargets(rdt, time); updateBallMark(rdt);
    if (PD) updateProp(dt, rdt);
    ballShadow.position.set(ballHolder.position.x, 0.005, ballHolder.position.z); ballShadow.material.opacity = 0.4 / (1 + ballHolder.position.y * 1.5);

    if (S.phase === 'celebrate') celebrateCam(time);
    // the replay turns with the ball as it goes in: the net taking it is the picture (the back of the net was outside it)
    if (S.phase === 'replay' && S.replay && flight.active) {
      const b = ballHolder.position, r = S.replay, t = smooth(GOAL_Z - 1.0, GOAL_Z + 0.6, b.z);
      camTarget.look.set(lerp(r.look.x, b.x * 0.6 - r.side * 0.15, t), lerp(r.look.y, clamp(b.y, 0.6, 1.5), t * 0.6), lerp(r.look.z, GOAL_Z + 0.95, t));
      camTarget.k = 5;
    }
    if (S.phase === 'aim' || S.phase === 'runup' || S.phase === 'kick') { fovTarget = 46; const c = shotCam(); camTarget.pos.copy(c.pos).add(tmp.set(Math.sin(time * 0.5) * 0.05, Math.sin(time * 0.8) * 0.02, 0)); camTarget.look.copy(c.look); camTarget.k = 2.6; if (!S.swipe) camTarget.look.add(tmp.set((aim.x - shot.B0.x * 0.25) * 0.12, (aim.y - 1.1) * 0.08, 0)); }
    if (S.phase === 'menu') { const a = time * 0.12; camTarget.pos.set(Math.sin(a) * 9, 3.2, GOAL_Z - Math.cos(a) * 9 + 1); camTarget.look.set(0, 1, GOAL_Z - 2); camTarget.k = 1; }
    if (S.phase === 'defend' || S.phase === 'defend-intro') fovTarget = 50;
    if (S.phase === 'pass' || S.phase === 'pass-intro') fovTarget = 52;

    const k = 1 - Math.exp(-camTarget.k * rdt);
    camPos.lerp(camTarget.pos, k); camLook.lerp(camTarget.look, k);
    // the camera never passes through a player: it is eased out of his way, never thrown (the throw was a jump in the picture)
    for (const m of [heroM, rivalM, ...mates.map((x) => x.m)]) if (m.visible) {
      const h = bone(m, 'Hips').getWorldPosition(camAvoid), dx = camPos.x - h.x, dz = camPos.z - h.z, d = Math.hypot(dx, dz);
      if (camPos.y < 2.1 && d < CAM_CLEAR && d > 1e-4) { const push = Math.min(CAM_CLEAR - d, 9 * rdt); camPos.x += (dx / d) * push; camPos.z += (dz / d) * push; camPos.y += Math.min(2.1 - camPos.y, 6 * rdt); }
    }
    // chasing a free kick: over the wall, not through their faces
    if (S.wall && flight.active && !flight.resolved && S.phase !== 'replay') for (const x of wall) {
      const d = Math.hypot(camPos.x - x.m.position.x, camPos.z - x.m.position.z);
      camPos.y = Math.max(camPos.y, 3.6 - smooth(1.5, 5, d) * 1.9);
    }
    camera.position.copy(camPos); if (shake > 0.001) { camera.position.add(tmp.set((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0)); shake *= Math.pow(0.02, rdt); }
    camera.lookAt(camLook);
    camera.fov += (fovTarget - camera.fov) * Math.min(1, rdt * 4); camera.updateProjectionMatrix();
    // the gauge, where the player is looking (after the camera: it is pinned to the picture)
    const gp = S.swipe && M.live ? gaugePin() : null;
    if (gp) {
      if (S.kind !== 'pass') gauge.warn = false;
      placeGauge(gp, IN.state === 'open' && (S.phase === 'aim' ? !!S.run : S.phase === 'pass' || S.phase === 'defend'));
      // the stroke being drawn takes the colour of the strike it would be right now
      if (IN.state === 'open' && S.phase === 'aim' && stroke && stroke.pts.length > 1) previewShot();
    } else { gauge.on = false; lens.want = 0; }
    updateLens(rdt);
    drawInk(rdt);
  }

  function resize() {
    ({ w: W, h: H } = size());
    renderer.setSize(W, H); canvas.style.width = '100%'; canvas.style.height = '100%';
    composer.setSize(W, H); bloom.setSize(W / 2, H / 2); camera.aspect = W / H; camera.updateProjectionMatrix();
    sizeInk();
  }
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(resize) : null;
  ro?.observe(host);

  // pre-match scenery: keeper in goal, our player by the ball, the camera circling
  shot.B0.set(0, BALL_R, 0); ballHolder.position.copy(shot.B0); heroM.position.set(0.6, 0, -1.8); heroM.rotation.set(0, 0, 0); hero.snap('idle'); keeper.reset(0, GOAL_Z - 0.35, shot.B0);

  // Warm-up, behind the loading screen: compile every shader and upload every texture now,
  // with whatever only shows up later (teammates, the wall, rings, the reticle) switched on,
  // so the first pass moment or the first goal does not stall a frame to do it. The
  // shaders compile in parallel where the browser can (KHR_parallel_shader_compile), so the
  // page keeps drawing the loading bar meanwhile.
  // Shaders depend on the render target (the composer's has no tone mapping), so they are
  // compiled against it; the first frame also draws what is outside the camera's view.
  const hidden = [], culled = [];
  scene.traverse((o) => { if (!o.visible) { hidden.push(o); o.visible = true; } if (o.frustumCulled) { culled.push(o); o.frustumCulled = false; } });
  renderer.setRenderTarget(composer.readBuffer);
  const compiling = renderer.extensions.has('KHR_parallel_shader_compile') ? renderer.compileAsync(scene, camera) : Promise.resolve(renderer.compile(scene, camera));
  renderer.setRenderTarget(null);
  const ready = compiling.catch(() => {}).then(() => {
    if (disposed) return;
    composer.render();   // shadow and post-processing shaders, texture uploads
    hidden.forEach((o) => (o.visible = false)); culled.forEach((o) => (o.frustumCulled = true)); rivalM.visible = false;
    clock.getDelta(); frame();
  });

  // What the screen calls must never throw back at it: in the WebView that is a message handler,
  // and on the web it is the screen's own input handler, which then leaves the moment
  // unanswered. A verdict that cannot be acted out ends the moment (the match behind it has
  // the outcome already); anything else is only reported.
  const told = (what, fn) => (...a) => { try { fn(...a); } catch (e) { log(what, e); if (M.live) later(0.05, done); } };
  const asked = (what, fn) => (...a) => { try { fn(...a); } catch (e) { log(what, e); } };
  const api = {
    /** Sets up a moment: { kind, attackSide?, openSide?, skip? }. The first one opens without a cut. */
    start(m) {
      // (a moment whose setup throws still ends, once, like any other)
      const go = () => { M.live = true; M.t = 0; try { startMoment(m); } catch (e) { log('start', e); M.live = true; later(0.05, done); } };
      if (S.phase === 'menu' || (S.drill && S.drill.targets && m.drill && m.drill.targets)) go();
      else { M.live = false; IN.state = 'idle'; timers.forEach((t) => (t.dead = true)); timers.length = 0; dropStroke(); cutTo(go); }   // what is left of a moment that is cut short does not open it again
    },
    phase: () => S.phase,
    /** The aim in engine units: aim −1000 (left post) .. 1000, lift 0 .. 1000 (bar). */
    aim: () => ({ aim: Math.round(clamp(-aim.x / (GW / 2), -1, 1) * 1000), lift: Math.round(clamp(aim.y / GH, 0, 1) * 1000) }),
    setCharging(v) { S.charging = !!v; },
    /** A button of the screen: { kind: 'shot', power, assisted? } or { kind: 'side', side }. Reported back as a swipe. */
    act: asked('act', act),
    shoot: told('shoot', shoot),
    /** The gauge right now, 0..1000: the shot's, the pass ring's or the defense's. */
    timing: () => (S.phase === 'pass' ? passTiming() : S.phase === 'aim' && S.run ? Math.round(S.run.g * 1000) : D.active ? Math.round(defTiming(heroM.position.z - D.z)) : 0),
    tackle: told('tackle', tackle),
    passTo: told('passTo', passTo),
    /** Training pitch: the prop drills (duvar pası, ışık avı, dur kalk). */
    drill: asked('drill', propDrill),
    setPaused(p) { paused = !!p; if (paused) onLost(); else clock.getDelta(); },
    /** Resolves once every shader is compiled and the scene is drawing. */
    ready,
    /** Test hook: steps the game clock by `sec` at 60 fps and draws once. */
    sim(sec) { if (disposed) return; for (let i = 0; i < sec * 60; i++) step(1 / 60); renderer.info.reset(); composer.render(); },
    /** Test hook: where the ball and the drill's targets are on the screen (px), to aim a stroke at one. */
    drillPx() {
      const px = (v) => { const q = v.clone().project(camera); return { x: (q.x * 0.5 + 0.5) * W, y: (-q.y * 0.5 + 0.5) * H }; };
      return { k: SWIPE.K, ball: px(shot.B0), targets: targets.filter((tg) => tg.d && tg.pop < 0).map((tg) => ({ ...px(tg.m.position), gold: tg.d.gold })) };
    },
    __beats: () => PD && PD.beats, __phases: () => PD && PD.phases,   // test hooks: the script the drill was given
    /** Test hook: where a prop drill is. */
    propState: () => PD && { type: PD.type, started: PD.epoch !== null, now: pdNow(), i: PD.i, light: PD.light, hits: PD.hits, v: PD.v, tread: PD.tread, over: PD.over },
    /** Test hook: where the lamps of ışık avı are on the screen, px. */
    podPx: () => (props ? props.pods.map((p) => { const q = p.g.position.clone().project(camera); return { x: (q.x * 0.5 + 0.5) * W, y: (-q.y * 0.5 + 0.5) * H }; }) : []),
    /** Test hook: what the last frame drew. */
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, programs: renderer.info.programs.length, textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries }),
    dispose() {
      disposed = true; cancelAnimationFrame(raf); ro?.disconnect(); clearTimeout(glLost);
      canvas.removeEventListener('webglcontextlost', onGlLost); canvas.removeEventListener('webglcontextrestored', onGlBack);
      canvas.removeEventListener('pointerdown', onDown); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); window.removeEventListener('blur', onLost);
      composer.dispose(); renderer.dispose(); renderer.forceContextLoss();
      canvas.remove(); cutEl.remove(); ink.remove();
    },
  };
  return api;
}
