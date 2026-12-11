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
// Needs a DOM: textures are drawn on <canvas>. Native builds use the 2D match scenes.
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
const DEF_Z = -6.5, ATT_START = 10;   // defender spot, attacker start distance
const PASS_PERIOD = 1.6;     // seconds for the pass ring 0 → 1 → 0
// where the shots are taken from (x, z), in turn unless the engine names the lane; free kicks
// are further out, past a wall. Looking at the goal, screen left is +x.
const SHOT_SPOTS = [[0, 0], [-3.1, -1.2], [2.7, -0.8]];
const FREEKICK_SPOTS = [[-2.2, -10.5], [2.4, -11]];
// Swipe controls. K: how far the stroke carries from the ball; MIN / SIDE: the shortest stroke
// (px) that is a shot / a pass or a slide; V0: the finger speed (px/s) that is the perfect
// power; LAST: ms of the stroke read as its release speed; WINDOW: seconds the player has to
// draw a shot; RUN: metres our player runs meanwhile; DOLLY: metres the camera closes in with
// him; LOW: the height (m) a short flick is struck at.
const SWIPE = { K: 1.15, MIN: 26, SIDE: 28, V0: 1250, LAST: 110, WINDOW: 3.2, RUN: 2.7, DOLLY: 0.9, LOW: 0.3 };
// Power from the finger's speed, in octaves round V0. The middle is wide and flat (a flick a
// quarter faster or slower than V0 is still a perfect strike), the edges fall away faster: a
// finger is not a stopwatch, and nobody can see their own speed.
const swipePower = (v) => { const o = Math.log2(Math.max(v, 1) / SWIPE.V0), a = Math.abs(o);
  return clamp(Math.round(750 + Math.sign(o) * (a <= 0.35 ? a * 170 : a <= 0.8 ? 60 + (a - 0.35) * 200 : 150 + (a - 0.8) * 300)), 80, 1000); };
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
  const buzz = (ms) => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) { /* not supported */ } };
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
  { const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.32; pm.dispose(); }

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
  const netMat = new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true, transparent: true, opacity: 0.32 });
  function goalFrame(z, dir) { // dir = +1: net behind the line toward +z
    const g = new THREE.Group(); g.position.z = z; if (dir < 0) g.rotation.y = Math.PI; scene.add(g);
    const bar = (len, axis, x, y, zz, r = 0.06) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 16), white); if (axis === 'x') m.rotation.z = Math.PI / 2; if (axis === 'z') m.rotation.x = Math.PI / 2; m.position.set(x, y, zz); m.castShadow = true; g.add(m); };
    bar(GH, 'y', -GW / 2, GH / 2, 0); bar(GH, 'y', GW / 2, GH / 2, 0); bar(GW + 0.12, 'x', 0, GH, 0);
    bar(GD, 'z', -GW / 2, 0.03, GD / 2, 0.03); bar(GD, 'z', GW / 2, 0.03, GD / 2, 0.03);
    bar(GW, 'x', 0, 0.03, GD, 0.03); bar(GH, 'y', -GW / 2, GH / 2, GD, 0.03); bar(GH, 'y', GW / 2, GH / 2, GD, 0.03);
    bar(GW, 'x', 0, GH, GD, 0.03); bar(GD, 'z', -GW / 2, GH, GD / 2, 0.03); bar(GD, 'z', GW / 2, GH, GD / 2, 0.03);
    const back = new THREE.Mesh(new THREE.PlaneGeometry(GW, GH, 44, 20), netMat); back.position.set(0, GH / 2, GD); g.add(back);
    for (const sx of [-1, 1]) { const side = new THREE.Mesh(new THREE.PlaneGeometry(GD, GH, 14, 20), netMat); side.rotation.y = Math.PI / 2; side.position.set(sx * GW / 2, GH / 2, GD / 2); g.add(side); }
    const top = new THREE.Mesh(new THREE.PlaneGeometry(GW, GD, 44, 14), netMat); top.rotation.x = Math.PI / 2; top.position.set(0, GH, GD / 2); g.add(top);
    return back;
  }
  const backNet = goalFrame(GOAL_Z, 1); goalFrame(GOAL2_Z, -1);
  const netBase = backNet.geometry.attributes.position.array.slice();
  const net = { amp: 0, vel: 0, x: 0, y: 1 };
  function updateNet(dt) {
    if (Math.abs(net.amp) < 1e-4 && Math.abs(net.vel) < 1e-3) { if (net.amp) { net.amp = 0; net.vel = 0; } else if (net.flat) return; }
    net.flat = net.amp === 0;
    net.vel += (-90 * net.amp - 7 * net.vel) * dt; net.amp += net.vel * dt;
    const p = backNet.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const bx = netBase[i * 3], by = netBase[i * 3 + 1] + GH / 2;
      const d2 = (bx - net.x) ** 2 + (by - net.y) ** 2;
      const edge = Math.min(1, (GW / 2 - Math.abs(bx)) * 2, by * 2, (GH - by) * 2);
      p.array[i * 3 + 2] = net.amp * Math.exp(-d2 / 0.45) * Math.max(0, edge);
    }
    p.needsUpdate = true;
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
  const heroHipsHome = boneAt(heroM, R.street, hero.A.idle.getClip(), 0, 'Hips');   // where the idle holds his hips (model space)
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
    return { dur: c.duration, ground: (push('R') + push('L')) / 2, touchT: touch.t, toe: touch.R.clone() };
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
  const S = { phase: 'menu', t: 0, shots: 0, freekicks: 0, defenses: 0, marks: 0, first: true };
  const flight = { active: false, u: 0, D: 0.6, p0: V(), c: V(), p1: V(), vel: V(), at: V(), mode: 'curve', outcome: null, resolved: false, spin: V(), held: false, by: 'us' };
  const shot = { B0: V(), dir: V(), right: V(), R: V(), start: V(), ctrl: V(), yaw: 0 };
  const setPhase = (p) => { S.phase = p; on.phase(p); };
  const done = () => { if (S.phase !== 'done') { setPhase('done'); on.done(); } };

  function startMoment(m) {
    timers.forEach((t) => (t.dead = true)); timers.length = 0;   // nothing from the last moment carries over
    heroFeet.reset(); rivalFeet.reset();
    fans.forEach((f, i) => { if (f.a.cur !== f.a.A.idle) { f.a.snap('idle', { from: i % 4, speed: 0.8 + (i % 3) * 0.12 }); f.feet.reset(); } });
    resetScene();
    const first = S.first; S.first = false;
    S.drill = m.drill || null; S.drillShot = null; S.drillAt = null;
    if (S.drill && S.drill.now !== undefined) drillT0 = performance.now() - S.drill.now;
    setTargets(S.drill && S.drill.targets);
    trail.forEach((sp) => sp.material.color.setHex(S.drill && S.drill.fire ? 0xffc04a : 0xffffff));
    keeper.root.visible = !(S.drill && S.drill.targets);
    S.swipe = !!m.swipe; S.swiped = false; S.early = null; S.shotKind = m.kind === 'shot' || m.kind === 'freekick' || m.kind === 'penalty'; S.run = null; stroke = null; ghost = null; toneReticle(null);
    if (S.shotKind) setupShot(m, first);
    else if (m.kind === 'pass') setupPass(m);
    else setupDefense(m);
  }
  function resetScene() {
    flight.active = false; flight.held = false; flight.resolved = false; trailPts.length = 0; trailFade = 1;
    slowTimer = 0; worldScale = 1; reticle.visible = false; ballMark.visible = false; cue.material.opacity = 0; net.amp = 0; net.vel = 0;
    ball.rotation.set(0, 0, 0); D.active = false; P.active = false; S.star = null;
    mates.forEach((x) => { x.m.visible = false; x.feet.reset(); }); mateRings.forEach((r) => (r.visible = false)); markRing.visible = false;
    wall.forEach((x) => (x.m.visible = false)); S.wall = false; S.passFrom = null;
  }
  // the finger's stroke (swipe controls), drawn over the scene
  const ink = document.createElement('canvas');
  ink.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  host.appendChild(ink);
  const ictx = ink.getContext('2d'), INK_DPR = Math.min(window.devicePixelRatio || 1, 2);
  let inkOn = false;
  function sizeInk() { ink.width = Math.round(W * INK_DPR); ink.height = Math.round(H * INK_DPR); }
  sizeInk();
  function drawInk(rdt) {
    if (!stroke && ghost && (ghost.a -= rdt * 4) <= 0) ghost = null;
    const s = stroke || ghost;
    if (!s) { if (inkOn) { ictx.setTransform(1, 0, 0, 1, 0, 0); ictx.clearRect(0, 0, ink.width, ink.height); inkOn = false; } return; }
    inkOn = true;
    ictx.setTransform(INK_DPR, 0, 0, INK_DPR, 0, 0); ictx.clearRect(0, 0, W, H);
    const pts = s.pts, n = pts.length, a = stroke ? 1 : ghost.a;
    if (n < 2) return;
    ictx.lineCap = 'round'; ictx.lineJoin = 'round'; ictx.lineWidth = 9; ictx.strokeStyle = `rgba(${s.rgb || '255,255,255'},${(0.55 * a).toFixed(3)})`;
    ictx.beginPath(); ictx.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < n; i++) ictx.lineTo(pts[i].x, pts[i].y); ictx.stroke();
    ictx.fillStyle = `rgba(255,255,255,${(0.3 * a).toFixed(3)})`; ictx.beginPath(); ictx.arc(pts[n - 1].x, pts[n - 1].y, 16, 0, 7); ictx.fill();
  }
  // TV-style cut: fade to black, reset the scene, fade back (game clock, so tests stay in step)
  const cutEl = document.createElement('div');
  cutEl.style.cssText = 'position:absolute;inset:0;background:#050607;opacity:0;pointer-events:none';
  host.appendChild(cutEl);
  const cut = { v: 0, dir: 0, fn: null };
  function cutTo(fn) { cut.dir = 1; cut.fn = fn; }
  function updateCut(rdt) {
    if (!cut.dir) return;
    cut.v += (rdt / 0.2) * cut.dir;
    if (cut.dir > 0 && cut.v >= 1) { cut.v = 1; cut.dir = -1; const fn = cut.fn; cut.fn = null; if (fn) fn(); }
    else if (cut.dir < 0 && cut.v <= 0) { cut.v = 0; cut.dir = 0; }
    cutEl.style.opacity = cut.v.toFixed(3);
  }

  // -------------------------------------------------------------- shot moment (and free kick)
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
    // (he comes from just left of the ball's line: from further out he was outside a phone's narrow picture until the last stride)
    shot.start.copy(shot.R).addScaledVector(shot.dir, -back).addScaledVector(shot.right, S.swipe ? -0.45 : -0.32);
    shot.ctrl.copy(shot.R).addScaledVector(shot.dir, -back / 2).addScaledVector(shot.right, -0.08);
    ballHolder.position.copy(B0);
    heroM.position.copy(shot.start); heroM.rotation.set(0, Math.atan2(B0.x - shot.start.x, B0.z - shot.start.z) * 0.5 + shot.yaw * 0.5, 0);
    hero.snap('idle', { from: Math.random() * 3 });
    rivalM.visible = false;
    S.keeperAt = [S.drill ? 60 : B0.x * 0.12, GOAL_Z - 0.35, B0.clone()]; keeper.reset(...S.keeperAt);   // target practice: nobody in goal
    aim.set(B0.x < -1 ? 1.4 : B0.x > 1 ? -1.4 : 1.4, 1.3); reticle.position.set(aim.x, aim.y, GOAL_Z - 0.05);
    reticle.scale.setScalar(freekick ? 1.7 : 1); S.reticleScale = freekick ? 1.7 : 1;
    S.aimed = false;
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
    if (first) { camPos.set(B0.x + 7, 2.2, B0.z + 2.5); camLook.set(0, 1, GOAL_Z); }
    else if (!S.drill) { camPos.copy(camAim.pos).addScaledVector(shot.dir, -1.4).add(V(0, 0.35, 0)); camLook.copy(camAim.look); }
    camTo(camAim.pos, camAim.look, S.drill && !first ? 4.5 : 1.8);   // a drill's next ball: the camera swings back, no cut
    later(S.drill ? (first ? 1.0 : 0.3) : first ? 1.5 : 1.1, () => { if (!S.drill || first) sfx('whistle_start', 0.6); setPhase('aim'); if (S.swipe) { beginRun(true); const e = S.early && readStroke(S.early.s, S.early.t); S.early = null; if (e) emitShot(e, false); } else reticle.visible = true; });
  }
  function shotCam() {
    // swipe controls: starts further back and closes in with him as the time runs down
    const far = S.wall ? 1.6 : 0, back = S.swipe && (S.phase === 'intro' || S.phase === 'aim') ? SWIPE.DOLLY * (S.run ? 1 - S.run.s / S.run.hold : 1) : 0;
    const pos = shot.B0.clone().addScaledVector(shot.dir, -5.0 - far - back).addScaledVector(shot.right, 0.05 + back * 0.15).setY(2.0 + far * 0.25 + back * 0.2);
    if (camera.aspect < 0.7) pos.addScaledVector(shot.dir, -0.4);
    const look = shot.B0.clone().lerp(V(0, 0, GOAL_Z), 0.6).setY(0.85);
    return { pos, look };
  }

  // input. Swipe controls (m.swipe): one stroke per moment. A shot is drawn from anywhere on
  // the screen toward the goal: the stroke, carried over from the ball, points at the spot,
  // its length lifts the ball, the speed of the finger as it lets go is the power and its bow
  // the curl. A pass or a slide is a stroke to one side. Tap controls (assisted shots, screen
  // readers): tap or drag on the goal to aim, the buttons of the screen do the rest.
  const ray = new THREE.Raycaster(), ndc = V2(), goalPlane = new THREE.Plane(V(0, 0, -1), GOAL_Z - 0.05), hit = V();
  function aimAt(ev) {
    if (S.phase !== 'aim' || S.charging) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
    if (ray.ray.intersectPlane(goalPlane, hit)) {
      aim.set(clamp(hit.x, -GW / 2, GW / 2), clamp(hit.y, 0.15, GH));
      if (!S.aimed) { S.aimed = true; on.aimed(); }
    }
  }
  let stroke = null, ghost = null, dragging = false;
  const INK = { weak: '155,191,67', good: '255,255,255', perfect: '255,255,255', over: '255,122,102' };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() }; };
  /** A shot stroke as { x, y } on the goal plane, power 0..1000 and curl; null for a tap or a stroke away from the goal. */
  function readStroke(s, now) {
    const a = s.pts[0], b = s.pts[s.pts.length - 1], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len < SWIPE.MIN || dy > -Math.max(SWIPE.MIN * 0.6, len * 0.2)) return null;
    const bs = tmp.copy(shot.B0).project(camera), bx = (bs.x * 0.5 + 0.5) * W, by = (-bs.y * 0.5 + 0.5) * H;
    // The stroke is carried on from the ball the way it points: K times its length, and never
    // short of the foot of the goal. A quick short flick is a low shot into the corner it
    // points at (it used to roll at the keeper, whatever its direction); a longer one lifts.
    const low = (-tmp.set(0, SWIPE.LOW, GOAL_Z).project(camera).y * 0.5 + 0.5) * H;
    const k = Math.max(SWIPE.K, (low - by) / dy);
    ndc.set(((bx + dx * k) / W) * 2 - 1, -((by + dy * k) / H) * 2 + 1); ray.setFromCamera(ndc, camera);
    const ok = ray.ray.intersectPlane(goalPlane, hit);
    const x = clamp(ok ? hit.x : -Math.sign(ndc.x) * GW, -GW / 2, GW / 2), y = clamp(ok ? hit.y : GH, 0.15, GH);
    // power: how fast the finger is going as it lets go (a stroke that stops before it lifts is a weak one)
    let p = a; for (const q of s.pts) if (q.t >= now - SWIPE.LAST) { p = q; break; }
    const moved = s.pts.find((q) => Math.hypot(q.x - a.x, q.y - a.y) > 6) || a;
    const v = Math.max(Math.hypot(b.x - p.x, b.y - p.y) / Math.max(0.03, (now - p.t) / 1000), 0.8 * len / Math.max(0.06, (now - moved.t) / 1000));
    const power = swipePower(v);
    const m = s.pts[s.pts.length >> 1], bow = ((m.x - a.x) * dy - (m.y - a.y) * dx) / len;
    return { x, y, power, curl: clamp(bow / 55, -1.3, 1.3) };
  }
  function previewShot() {
    const r = readStroke(stroke, performance.now());
    if (!r) { reticle.visible = false; stroke.rgb = null; return; }
    const q = timingGrade(r.power / 1000);
    aim.set(r.x, r.y); if (!reticle.visible) { reticle.position.set(r.x, r.y, GOAL_Z - 0.05); reticle.visible = true; }
    toneReticle(q); stroke.rgb = INK[q];
  }
  /** Hands the shot to the screen (it asks the engine and calls shoot()). `late`: the time ran out. */
  function emitShot(r, late) {
    S.swiped = true; aim.set(r.x, r.y);
    const a = api.aim();
    if (S.drill) S.drillAt = drillNow();
    on.swipe({ kind: 'shot', aim: a.aim, lift: a.lift, power: r.power, curl: r.curl, late: !!late, ...(S.drill && { t: S.drillAt }) });
  }
  function expireShot() {
    if (S.swiped) return;
    const s = stroke, r = s ? readStroke(s, performance.now()) : null;
    if (s) { ghost = { pts: s.pts, rgb: s.rgb, a: 1 }; stroke = null; }
    emitShot(r || { x: clamp(shot.B0.x * 0.1, -1, 1), y: 0.5, power: 300, curl: 0 }, true);
  }
  function sideSwipe() {
    const a = stroke.pts[0], b = stroke.pts[stroke.pts.length - 1], dx = b.x - a.x, dy = b.y - a.y;
    if (stroke.sent || Math.abs(dx) < SWIPE.SIDE || Math.abs(dx) < Math.abs(dy) * 0.35) return;
    stroke.sent = true;
    on.swipe({ kind: 'side', side: dx < 0 ? 'left' : 'right', timing: api.timing() });
  }
  const onDown = (e) => {
    if (PD && PD.type === 'isik') { podTap(e); return; }         // ışık avı: taps go to the lamps
    if (S.phase === 'replay') { done(); return; }                // a tap skips the replay
    if (!S.swipe) { dragging = true; aimAt(e); return; }
    // a shot may be drawn while the moment is still opening: it is kept and goes off at the whistle
    // A finger that is already down when a pass or a defense opens counts too: its stroke is
    // read from where it is at the whistle (it used to be ignored until it was lifted, and the
    // moment went by without an answer).
    const early = (S.phase === 'intro' && S.shotKind) || S.phase === 'pass-intro' || S.phase === 'defend-intro';
    if (stroke || S.swiped || (!early && S.phase !== 'aim' && S.phase !== 'pass' && S.phase !== 'defend')) return;
    S.early = null;
    stroke = { id: e.pointerId, pts: [at(e)], sent: false, rgb: null }; ghost = null;
  };
  const onMove = (e) => {
    if (!S.swipe) { if (dragging) aimAt(e); return; }
    if (!stroke || e.pointerId !== stroke.id) return;
    stroke.pts.push(at(e)); if (stroke.pts.length > 240) stroke.pts.splice(1, 1);
    if (S.phase === 'aim') previewShot();
    else if (S.phase === 'pass' || S.phase === 'defend') {
      if (!stroke.live) { stroke.live = true; stroke.pts.splice(0, stroke.pts.length - 2); }   // what it did before the whistle does not count
      sideSwipe();
    }
  };
  const onUp = (e) => {
    dragging = false;
    if (!stroke || e.pointerId !== stroke.id) return;
    const s = stroke; stroke = null; ghost = { pts: s.pts, rgb: s.rgb, a: 1 };
    if (e.type === 'pointerup' && S.phase === 'intro') { S.early = { s, t: performance.now() }; return; }
    if (e.type !== 'pointerup' || S.phase !== 'aim' || S.swiped) { if (!S.swiped) reticle.visible = false; return; }
    const r = readStroke(s, performance.now());
    if (r) emitShot(r, false); else reticle.visible = false;
  };
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);

  /** The player's shot, as told by the engine: power 0..1, outcome and where the ball went. */
  function shoot({ power, outcome, x, y, perfect, assisted, curl, drill }) {
    if (S.phase !== 'aim') return;
    S.drillShot = drill || null;
    setPhase('runup'); reticle.visible = false; toneReticle(null);
    if (stroke) { ghost = { pts: stroke.pts, rgb: stroke.rgb, a: 1 }; stroke = null; }
    let q = timingGrade(power);
    if (assisted) q = 'good';
    else if (perfect) q = 'perfect';
    else if (q === 'perfect') q = 'good';
    if (!assisted) on.grade(q);
    const t = shotTarget(outcome, x, y);
    S.central = Math.abs(t.at.x - keeper.root.position.x) < 1.2;
    S.perfect = !!perfect;
    launch({ from: shot.B0, target: t.at, power, q, outcome: t.kind, by: 'us', curl });
    if (!S.run) beginRun(false);
    keeper.hop();
  }
  // run-up: three quick strides into the kick. He moves along the curve at the speed his
  // boots push the turf back (arc length, not curve parameter), so they never skate.
  // slow (swipe controls): he runs while the player draws the shot, the world slowed so that
  // he is a stride from the ball when the time is up; the shot lets him run on at full speed
  function beginRun(slow) {
    const lut = [0]; let pp = shot.start.clone();
    for (let i = 1; i <= 40; i++) { const q2 = runPoint(i / 40); lut.push(lut[i - 1] + q2.distanceTo(pp)); pp = q2; }
    S.run = { t: 0, s: 0, lut, hold: Infinity, scale: 1, win: 0, real: 0 }; S.stride = null;
    if (slow) {
      const vmax = heroRun.ground * 1.35, hold = Math.max(0.3, lut[40] - strideLen(vmax) - 0.06);
      let t = 0, d = 0; while (d < hold && t < 3) { d += vmax * Math.min(1, 0.25 + t / 0.32) / 120; t += 1 / 120; }
      const win = SWIPE.WINDOW * (reduced ? 1.6 : 1);
      Object.assign(S.run, { hold, scale: t / win, win });
    }
    hero.play('run', { fade: 0.12, speed: 0.4 }); heroFeet.stepNow(0.16, 0.05);   // first step: both boots leave the stance, none drags
  }
  function runPoint(u) { const a = 1 - u; return V().addScaledVector(shot.start, a * a).addScaledVector(shot.ctrl, 2 * a * u).addScaledVector(shot.R, u * u); }
  function updateRunup(dt) {
    const r = S.run; r.t += dt;
    const v = heroRun.ground * 1.35 * Math.min(1, 0.25 + r.t / 0.32);   // first stride accelerates
    r.s += v * dt; if (hero.cur === hero.A.run) hero.A.run.timeScale = v / heroRun.ground;
    const waiting = S.phase === 'aim';            // still the player's turn: he does not start the last stride
    if (waiting) r.s = Math.min(r.s, r.hold);
    const L = r.lut, total = L[L.length - 1]; let i = 1; while (i < L.length - 1 && L[i] < r.s) i++;
    const u = r.s >= total ? 1 : (i - 1 + (r.s - L[i - 1]) / Math.max(1e-6, L[i] - L[i - 1])) / (L.length - 1);
    const a = 1 - u, p = runPoint(u);
    const tan = V().addScaledVector(shot.ctrl.clone().sub(shot.start), 2 * a).addScaledVector(shot.R.clone().sub(shot.ctrl), 2 * u);
    heroM.position.copy(p); heroM.rotation.y = Math.atan2(tan.x, tan.z);
    if (waiting) { if (r.s >= r.hold) expireShot(); return; }
    if (total - r.s <= strideLen(v) || u >= 1) { // last stride into the ball
      S.stride = Object.assign(lastStride(p, tan.normalize().multiplyScalar(v), shot.R), { y0: heroM.rotation.y, y1: heroM.rotation.y + wrapAngle(shot.yaw - heroM.rotation.y) });
      hero.play('kick', { fade: 0.08, loop: false, from: KICK_FROM, speed: KICK_STEP, then: 'idle' }); heroFeet.stepNow(STRIDE_A, 0.08, 'Left');
      setPhase('kick'); S.kickT = 0; S.kickAt = STRIDE_T;
      camTo(shot.B0.clone().addScaledVector(shot.dir, -2.4).addScaledVector(shot.right, -1.4).setY(1.15), shot.B0.clone().addScaledVector(shot.dir, 3).setY(0.75), 3);
    }
  }

  // generic shot flight (ours, a teammate's or theirs) + keeper plan
  function launch({ from, target, power, q, outcome, by, curl: drawn }) {
    flight.outcome = outcome; flight.q = q; flight.by = by; flight.power = power;
    const dist = from.distanceTo(V(target.x, target.y, GOAL_Z));
    const D = lerp(0.95, 0.5, clamp(power, 0, 1)) * (q === 'weak' ? 1.15 : 1) * (dist / 7.5) ** 0.8;
    flight.D = D; flight.u = 0; flight.mode = 'curve'; flight.resolved = false; flight.held = false; flight.through = false;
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
    // keeper plan: where his hands go, and how late
    const kx = keeper.root.position.x;
    let tx = target.x, ty = target.y, delay = 0.06;
    if (outcome === 'goal') {
      const central = Math.abs(target.x - kx) < 1.3;
      // guessed the wrong way: always dives AWAY from the ball (a dive to its side would land on it)
      if (central) { tx = kx + (target.x > kx ? -1 : target.x < kx ? 1 : (Math.random() < 0.5 ? 1 : -1)) * 2.0; ty = 0.7 + Math.random() * 0.6; }
      else { tx = target.x - Math.sign(target.x - kx) * (0.65 + Math.random() * 0.35); ty = Math.max(0.3, target.y - 0.2); delay = 0.12; } // late and short
    } else if (outcome !== 'save') { tx = kx + (target.x - kx) * 0.6; ty = Math.min(target.y, 1.6); delay = 0.14; }
    flight.keeper = { at: V(tx, ty, GOAL_Z - 0.45), delay, catch: outcome === 'save' && (q === 'weak' || Math.abs(target.x - kx) < 0.9) };
  }
  function keeperGo() {
    const k = flight.keeper; const tc = Math.max(0.24, flight.D * 0.93 - k.delay);
    keeper.start(k.at, tc, { catch: k.catch, beaten: flight.outcome === 'goal' });
  }

  function resolve(kind) {
    if (flight.resolved) return; flight.resolved = true; trailFade = 0.999;
    if (S.phase === 'replay') { // the same goal again: only the net and the ball, no second result
      net.x = ballHolder.position.x; net.y = ballHolder.position.y; net.vel = 2.6; sfx('net', 0.6);
      later(0.5, done);
      return;
    }
    const by = flight.by, ours = by !== 'them';
    const goal = kind === 'goal';
    setPhase('resolved');
    on.result({ kind, by, q: flight.q, central: !!S.central, perfect: !!S.perfect });
    if (S.drill) { // a drill ball: no crowd, no celebration, the next ball is waiting
      if (goal) { net.x = ballHolder.position.x; net.y = ballHolder.position.y; net.vel = 2.2; sfx('net', 0.5); }
      else if (kind === 'post') { sfx('post'); shake = reduced ? 0 : 0.08; }
      later(goal ? 0.4 : 0.6, done);
      return;
    }
    if (goal) {
      net.x = ballHolder.position.x; net.y = ballHolder.position.y; net.vel = 2.6; sfx('net');
      camTo(V(ballHolder.position.x * 0.6, 1.5, GOAL_Z - 4.2), V(ballHolder.position.x * 0.8, 1.0, GOAL_Z + 1), 2.6);
      if (ours) {
        sfx('crowd_cheer'); buzz([30, 40, 60]); shake = reduced ? 0 : 0.18;
        burst(V(ballHolder.position.x, 1.2, GOAL_Z + 0.6), 200, 5); fansCheer('us');
        const star = by === 'mate' ? S.mate : null;
        // the scorer starts celebrating now, off camera: the cheer clip opens with the arms
        // down, and a cut to a man standing still for half a second looked like a freeze
        (star ? star.a : hero).play('cheer', { fade: 0.3 });
        // TV cut to the scorer (a swoop across the pitch showed empty grass for half a second)
        later(0.8, () => cutTo(() => {
          setPhase('celebrate'); S.celebrateAt = simTime;
          S.star = star ? star.m : heroM;
          celebrateCam(simTime); camPos.copy(camTarget.pos); camLook.copy(camTarget.look);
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
      const kp = keeper.b.Hips.getWorldPosition(V()), side = flight.p1.x > keeper.root.position.x ? 1 : -1;
      camTo(V(kp.x + side * 2.4, 1.5, GOAL_Z - 5.4), V(kp.x, 0.75, GOAL_Z - 0.3), 2.2);
    } else {
      if (kind === 'post') { sfx('post'); sfx('crowd_groan', 0.6); buzz([20, 30, 20]); shake = reduced ? 0 : 0.1; }
      else sfx(ours ? 'crowd_groan' : 'crowd_cheer', 0.6);
      // back and up, the whole goal in the picture: the chasing camera stopped at the keeper's
      // feet, and he got up into the lens
      const b = ballHolder.position;
      camTo(V(b.x * 0.35, 2.3, GOAL_Z - 7.5), V(b.x * 0.6, 1.0, GOAL_Z), 2.2);
    }
    if (goal && ours) later(3.0, () => cutTo(startReplay)); else later(goal ? 1.9 : kind === 'save' ? 2.2 : 1.8, done);
  }
  // Our goal once more from beside the goal, in slow motion: the same flight and the same
  // dive, run again from the moment the keeper sets off. A tap skips it.
  const REPLAY_SLOW = 0.4;   // real speed until the ball is at the goal, then slow
  function startReplay() {
    if (S.phase !== 'celebrate' && S.phase !== 'resolved') return;
    setPhase('replay');
    keeper.reset(...S.keeperAt);
    flight.active = true; flight.mode = 'curve'; flight.resolved = false; flight.held = false;
    flight.u = clamp(flight.keeper.delay / flight.D, 0, 0.3);
    bez(flight.u, ballHolder.position); trailPts.length = 0; trailFade = 1; net.amp = 0; net.vel = 0;
    keeperGo();
    // from the side the ball is not going to, so it comes across the picture into the far side of the net
    const side = flight.p1.x > 0.2 ? -1 : 1;
    camTo(V(side * 5.2, 1.5, GOAL_Z - 3.9), V(flight.p1.x * 0.3 - side * 0.4, 1.1, GOAL_Z - 0.1), 2);
    camPos.copy(camTarget.pos); camLook.copy(camTarget.look); fovTarget = 46; shake = 0;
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
  // marks one of them. The player picks a side on the ring; the engine says whether the
  // pass found its man (he finishes first time) or was lost.
  const P = { active: false };
  // (close together and well ahead of the ball: a phone held upright sees a narrow strip of the
  // pitch, and with the mates wide apart the camera had to stand so far back they were specks)
  const MATE_SPOTS = { left: V(1.5, 0, 2.0), right: V(-1.5, 0, 2.0) };   // screen left is +x (camera looks down +z)
  const PASS_Z = -3.4;
  // from behind our player and over his head: he is at the bottom of the picture, the two
  // mates across the middle and the goal above them. As far back as both mates need to fit
  function passCam() {
    const half = Math.atan(Math.tan(THREE.MathUtils.degToRad(52 / 2)) * camera.aspect);
    const d = clamp(2.25 / Math.tan(half), 8.4, 11);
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
    Object.assign(P, { active: true, t: 0, open: m.openSide, mates: {}, roll: null, kickIn: undefined, cutIn: undefined, kicked: false, cutKick: false, loose: null, chase: null, side: null, outcome: null, x: null, to: null });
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
    camPos.copy(pc.pos).add(V(0.4, 0.6, -1.2)); camLook.copy(pc.look);
    camTo(pc.pos, pc.look, 2);
    later(1.1, () => { sfx('whistle_start', 0.6); setPhase('pass'); P.t = 0; });
  }
  /** Timing of the pass ring right now (0..1000), the value the screen sends to the engine. */
  const passTiming = () => Math.round(tri(P.t, PASS_PERIOD) * 1000);
  function passTo(side, outcome) {
    if (S.phase !== 'pass') return;
    setPhase('passing');
    const x = P.mates[side]; if (!x) return;
    const open = side === P.open;
    P.side = side; P.outcome = outcome; P.x = x;
    // the ball's end point: the mate's boot, the marker's boot (cut out), or past the mate (overhit)
    const B0 = shot.B0.clone();
    if (outcome === 'assist') P.to = x.spot.clone();
    else if (!open) { // onto the marker's boot: he faces the ball and clears it first time
      const foot = rivalFoot.clone().applyAxisAngle(V(0, 1, 0), rivalM.rotation.y); foot.y = 0;
      P.to = P.marker.clone().add(foot).setY(BALL_R);
    }
    else { P.to = x.spot.clone().add(V(Math.sign(x.spot.x) * 2.6, 0, 4.2)).setY(BALL_R); P.chase = { x, t: 0 }; }   // too long: ahead of him toward the corner, and he goes after it
    const dir = P.to.clone().sub(B0).setY(0).normalize(), yaw = Math.atan2(dir.x, dir.z);
    const off = heroFoot.clone().applyAxisAngle(V(0, 1, 0), yaw); off.y = 0;
    const R = B0.clone().sub(off).setY(0);
    S.stride = Object.assign(lastStride(heroM.position.clone(), dir.clone().multiplyScalar(STRIDE_V), R), { y0: heroM.rotation.y, y1: heroM.rotation.y + wrapAngle(yaw - heroM.rotation.y) });
    hero.play('kick', { fade: 0.08, loop: false, from: KICK_FROM, speed: KICK_STEP, then: 'idle' }); heroFeet.stepNow(STRIDE_A, 0.08, 'Left');
    S.kickT = 0; S.kickAt = STRIDE_T; S.passFrom = B0;
    mateRings.forEach((r) => (r.visible = false)); markRing.visible = false;
    if (P.chase) camTo(B0.clone().add(V(-Math.sign(x.spot.x) * 1.2, 3.4, -4.6)), x.spot.clone().setY(0.6), 2.2);
    else camTo(B0.clone().add(V(-dir.x * 3 + 0.6, 2.4, -dir.z * 3 - 1.5)), P.to.clone().lerp(B0, 0.35).setY(0.6), 2.4);
  }
  function updatePass(dt) {
    if (!P.active) return;
    P.t += dt;
    if (S.phase === 'passing' && S.stride) {
      S.kickT += dt; strideMove(heroM, hero, S.stride, S.kickT);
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
    if (P.loose || P.chase) camTarget.look.lerp(tmp.copy(ballHolder.position).setY(0.5), 1 - Math.exp(-2.5 * dt));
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
  function passArrived() {
    const x = P.x;
    if (P.outcome === 'assist') {
      // first-time finish into the corner away from the keeper; the keeper is beaten
      const from = ballHolder.position.clone(), corner = from.x > 0 ? -1 : 1;
      launch({ from, target: V2(corner * (GW / 2 - 0.55), 0.5 + Math.random() * 0.7), power: 0.82, q: 'good', outcome: 'goal', by: 'mate' });
      keeper.hop();
      startFlight();
      camTo(from.clone().add(V(-corner * 1.2, 1.6, -3.4)), V(from.x * 0.3, 0.9, GOAL_Z), 2.6);
      return;
    }
    setPhase('resolved');
    on.result({ kind: 'lost', by: 'us', marked: P.side !== P.open });
    if (P.side !== P.open) { // the marker cuts it out and clears it back up the pitch
      sfx('kick', 0.6); sfx('crowd_cheer', 0.5); fansCheer('them', 0.5);
      const yaw = rivalM.rotation.y + (Math.random() - 0.5) * 0.3;   // the way he faces: back up the pitch
      P.loose = V(Math.sin(yaw) * 7.5, 2.6, Math.cos(yaw) * 7.5);
      // from outside the mate, looking in (a camera between him and the ball stood on our own player)
      camTo(x.m.position.clone().add(V(Math.sign(x.m.position.x) * 2.4, 2.2, -4.4)), x.m.position.clone().setY(0.7), 2);
    } else { // overhit: past the mate toward the corner
      sfx('crowd_groan', 0.6);
      P.loose = P.to.clone().sub(S.passFrom).setY(0).normalize().multiplyScalar(3.2);
    }
    later(1.9, done);
  }

  // -------------------------------------------------------------- defense moment
  const D = { active: false };
  // the camera looks over our defender's head: from shoulder height his back hid the forward
  // and the shoulder the player has to read
  const DEF_CAM_H = 3.3, DEF_CAM_BACK = 4.7, READ_SLOW = 0.6;
  function setupDefense(m) {
    setPhase('defend-intro');
    const s = m.attackSide === 'left' ? -1 : 1;   // engine attackSide: the forward goes (and drops his shoulder) this way; +1 = screen right (+x)
    const speed = (S.drill && S.drill.speed) || RUN_SPEED;   // omuz oku: he comes faster at a higher tier
    Object.assign(D, { active: true, t: 0, s, lane: (Math.random() - 0.5) * 0.8, speed, z: DEF_Z - ATT_START - 0.9 * speed, x: 0, dip: 0, cut: 0, cutDir: s, tapped: false, side: 0, timing: 0, result: null, after: null, skip: m.skip, phase: 'approach', slideT: -1, past: false, shotQueued: false, touchPhase: 0, contact: false, hurdle: false, yaw: 0, hurdleT: -1, cutT: 0, brake: undefined, free: false, bvel: null, kick: null, shooting: false, slide: null, shot: null, vel: null, ballV: null });
    D.x = D.lane;
    heroM.position.set(0, 0, DEF_Z); heroM.rotation.set(0, Math.PI, 0); hero.snap('jockey', { from: 0 });
    useRival(S.defenses++);
    rivalM.visible = true; rivalM.position.set(D.x, 0, D.z); rivalM.rotation.set(0, 0, 0); rival.snap('run', { speed: RIVAL_RUN, from: rivalRun.touchT });
    ballHolder.position.set(D.x + 0.1, BALL_R, D.z + 0.6);
    keeper.reset(0, GOAL_Z - 0.35, V(0, 0, 0));
    camPos.set(0.4, 3.6, DEF_Z + 6.2); camLook.set(0, 1, DEF_Z - 6);
    camTo(V(0.35, DEF_CAM_H, DEF_Z + DEF_CAM_BACK), V(0, 0.8, DEF_Z - 5), 2.2);
    later(0.9, () => { sfx('whistle_start', 0.6); setPhase('defend'); });
  }
  const defTiming = (d) => clamp(750 * (ATT_START - d) / (ATT_START - 2.4), 0, 1000);

  /** The player's slide: side +1 right, −1 left, at the timing the screen sent, with the engine's outcome. */
  function tackle(side, timing, outcome, auto = false) {
    if (S.phase !== 'defend' || D.tapped) return;
    D.tapped = true; D.side = side; D.timing = timing; D.after = outcome;
    setPhase('tackle');
    const read = side === D.s, timed = Math.abs(D.timing - 750) <= 150;
    D.result = outcome === 'stopped' ? 'stopped' : 'beaten';
    if (!auto) on.grade(timed ? (Math.abs(D.timing - 750) <= 60 ? 'perfect' : 'timed') : D.timing < 600 ? 'early' : 'late');
    // the slide: aim it at where the ball will be when the foot gets there
    const speed = 1.15, tc = SLIDE_CONTACT / speed;
    const ahead = D.z + 0.6 + D.speed * tc;
    const sideX = (read ? D.lane + side * 0.75 : D.lane + side * 1.0);
    const I = V(D.result === 'stopped' ? sideX : sideX + side * 0.25, 0, Math.min(ahead, heroM.position.z - 0.6));
    const yaw = Math.atan2(I.x - heroM.position.x, I.z - heroM.position.z);
    const foot = (side > 0 ? heroSlideFoot.R : heroSlideFoot.L).clone().applyAxisAngle(V(0, 1, 0), yaw); foot.y = 0;
    D.slide = { from: heroM.position.clone(), to: I.clone().sub(foot), yaw0: heroM.rotation.y, yaw: heroM.rotation.y + wrapAngle(yaw - heroM.rotation.y), tc, t: 0, I };
    D.slideT = 0;
    hero.play(side > 0 ? 'slideR' : 'slideL', { fade: 0.1, loop: false, speed, then: 'idle' });
    if (D.result === 'stopped') { D.stopAt = I.clone(); }
    // the forward reacts: cut away (beaten) or carry on into the tackle
    later(D.result === 'stopped' ? 99 : 0.12, () => { if (D.result === 'beaten') { D.cut = 1; D.cutDir = read ? side : D.s; } });
    slowTimer = reduced ? 0 : 0.5;
    if (S.drill && D.result === 'beaten') later(1.5, done);   // a drill ends here: he does not go on to shoot
  }

  function updateDefense(dt) {
    if (!D.active) return;
    D.t += dt;
    const hz = heroM.position.z;
    const d = hz - D.z;
    // forward: run, dip the shoulder, cut
    let vx = 0, vz = D.speed;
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
      if (S.phase === 'defend' || S.phase === 'defend-intro' || D.result) { D.x += vx * dt; D.z += vz * dt; D.vel = V(vx, 0, vz); }
      separate();
      D.yaw += (Math.atan2(vx, vz) * 0.6 - D.yaw) * (1 - Math.exp(-9 * dt));   // turns into a cut, never snaps
      rivalM.position.set(D.x, 0, D.z); rivalM.rotation.y = D.yaw;
    }
    // legs turn over at the speed he actually covers ground
    if (rival.cur === rival.A.run) rival.A.run.timeScale = clamp(Math.hypot(vx, vz) / rivalRun.ground, 0.4, 2.2);
    // shoulder drop toward the side he will go
    if (d < 5.6 && !D.cut) D.dip = Math.min(1, D.dip + dt / 0.32);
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
      ballHolder.position.set(D.x + off.x, BALL_R, D.z + off.z);
      const moved = ballHolder.position.distanceTo(prev);
      if (moved < 0.5) { ball.rotation.x += moved / BALL_R; D.ballV = ballHolder.position.clone().sub(prev).divideScalar(Math.max(dt, 1e-4)); }
    }
    // defender: jockey back a little until the tackle
    if (!D.tapped) {
      if (S.phase === 'defend') { heroM.position.z = Math.min(DEF_Z + 1.2, hz + dt * 0.7); heroM.position.x = lerp(heroM.position.x, D.x * 0.5, dt * 2); }
      if (S.phase === 'defend') on.ring(defTiming(heroM.position.z - D.z) / 1000);
      if (d < 1.7 && S.phase === 'defend' && D.skip === 'stopped') { // never tackled, and the engine says our man wins it anyway: he goes in on his own (the forward used to run past and miss while the commentary said the ball was won)
        on.skipped(); tackle(D.s, 750, 'stopped', true);
      } else if (d < 1.7 && S.phase === 'defend') { // never tackled: he goes past
        D.tapped = true; D.result = 'beaten'; D.after = D.skip === 'conceded' ? 'conceded' : 'survived'; D.cut = 1; D.cutDir = D.s; D.side = 0; D.timing = 1000;
        setPhase('tackle'); on.skipped();
        hero.play('idle', { fade: 0.3 });
        if (S.drill) later(1.2, done);
      }
    } else if (D.slide && D.slideT >= 0) {
      D.slideT += dt; const sl = D.slide; const u = smooth(0, sl.tc * 0.8, D.slideT);
      heroM.position.lerpVectors(sl.from, sl.to, u); heroM.rotation.y = lerp(sl.yaw0, sl.yaw, smooth(0, 0.15, D.slideT));
      // the slide clip carries him forward on its own hips and the idle stands on the model's
      // origin: as one fades into the other the model moves up under him, so he gets up where
      // he came to rest and does not drift back to where the slide began
      if (hero.cur === hero.A.idle && !sl.rest) {
        heroM.updateMatrixWorld(true);
        const home = heroHipsHome.clone().applyAxisAngle(V(0, 1, 0), heroM.rotation.y);
        sl.rest = bone(heroM, 'Hips').getWorldPosition(V()).sub(heroM.position).sub(home).setY(0);
      }
      if (sl.rest) heroM.position.addScaledVector(sl.rest, hero.A.idle.getEffectiveWeight());
      if (D.result === 'stopped' && !D.contact) { // steer the ball onto the boot
        const k = smooth(0, sl.tc, D.slideT); D.free = true;
        ballHolder.position.lerp(V(sl.I.x, BALL_R, sl.I.z), Math.min(1, k * 0.35 + dt * 6));
        if (D.slideT >= sl.tc) {
          D.contact = true; sfx('kick', 0.7); buzz([20, 30]); shake = reduced ? 0 : 0.1;
          D.bvel = V(D.side * 3.5 + (Math.random() - 0.5), 1.6, 2.6);
          rival.play('hurdle', { fade: 0.12, loop: false, speed: 1.4, from: HURDLE_OFF, then: 'idle' });
          defenseStopped();
        }
      }
    }
    if (D.free && D.bvel) looseBall(D.bvel, dt, 2.5);   // loose ball after a tackle
    // beaten: hurdle the slide if it came his way, then run at goal and shoot
    if (D.result === 'beaten' && !D.past && D.z > hz + 0.8) { D.past = true; D.cut = 0; }
    if (D.result === 'beaten' && D.side === D.s && !D.hurdle && d < 1.2) { D.hurdle = true; D.hurdleT = 0; rival.play('hurdle', { fade: 0.1, loop: false, speed: 1.5, from: HURDLE_OFF }); later((HURDLE_LAND - HURDLE_OFF) / 1.5, () => rival.play('run', { fade: 0.15, speed: RIVAL_RUN, from: (rivalRun.touchT + D.touchPhase * 2 * rivalRun.dur) % rivalRun.dur }), true); }
    if (D.past && !D.shotQueued && !S.drill && D.z > GOAL_Z - 8.6) { D.shotQueued = true; rivalShot(); }
    // cue ring over the dropping shoulder
    const sh = bone(rivalM, D.s > 0 ? 'LeftArm' : 'RightArm');
    if (sh) { sh.getWorldPosition(cue.position); cue.position.x += D.s * 0.12; cue.scale.setScalar(0.62 + 0.08 * Math.sin(D.t * 12)); cue.material.opacity = D.tapped ? 0 : D.dip * 0.95; }
    // camera: in front of the defender, looking back up the pitch at the forward. Beaten: it
    // backs away toward our goal ahead of him, so he keeps running at the lens with the
    // defender left behind him (the old cut to a camera behind the forward stood right behind
    // our own player, whose back filled the screen); rivalShot() cuts behind him for the strike
    if (D.contact) { const h = heroBody(), mx = (h.x + D.x) / 2, mz = (h.z + D.z) / 2, d = fitDist(Math.abs(h.x - D.x) / 2 + 1.1, 4.8, 9); camTo(V(mx + D.side * 0.6, 1.3 + d * 0.22, mz + d), V(mx, 0.75, mz), 2.2); }   // both of them, from the front, however narrow the screen
    else if (D.shooting) { /* set by rivalShot */ }
    else if (D.past) camTo(V(D.x + D.cutDir * 0.5, 1.6, D.z + 4.4), V(D.x, 0.95, D.z), 3.2);
    else { const cz = Math.max(heroM.position.z, DEF_Z) + DEF_CAM_BACK, follow = D.result === 'beaten' ? 0.85 : 0.5; camTo(V(0.35 + D.x * 0.2, DEF_CAM_H, cz), V(D.x * follow, 0.8, Math.min(D.z + 1.5, heroM.position.z - 1.2)), D.tapped ? 3 : 2.2); }
  }
  // the defender's body on the ground plane (follows the slide), and the push that keeps the
  // forward outside it; legs are skipped while he hurdles them
  function heroBody() { const h = bone(heroM, 'Hips').getWorldPosition(tmp3); return { x: h.x, z: h.z }; }
  const BODY = [['Hips', 0.68], ['Spine02', 0.66], ['Head', 0.55]], LEGS = [['LeftLeg', 0.5], ['RightLeg', 0.5], ['LeftFoot', 0.46], ['RightFoot', 0.46]];
  function separate() {
    const air = D.hurdleT >= 0 && D.hurdleT < 0.5;
    for (const [n, r] of air ? BODY : BODY.concat(LEGS)) {
      const p = bone(heroM, n).getWorldPosition(tmp3);
      const dx = D.x - p.x, dz = D.z - p.z;
      if (dx * dx + dz * dz >= r * r) continue;
      // slide sideways to the edge (keeps his run line), toward the side he is already on
      const sx = Math.sign(dx) || D.cutDir || 1;
      D.x = p.x + sx * Math.sqrt(Math.max(0, r * r - dz * dz));
    }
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
    on.result({ kind: 'stopped', by: 'us' });
    if (S.drill) { later(1.1, done); return; }
    sfx('crowd_cheer', 0.7); fansCheer('us', 0.8);
    later(2.1, done);
  }
  function rivalShot() {
    // set the forward behind the ball and strike
    D.shooting = true; D.free = true;
    const s = D.cutDir;
    // last stride straight on from his run; the ball rolls on, slowing, onto the striking boot
    const T = STRIDE_T, p0 = rivalM.position.clone(), v0 = (D.vel || V(0, 0, RUN_SPEED)).clone();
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
    // behind him for the strike: a hard cut like TV (swinging round 180° pointed the camera at the grass)
    camTo(from.clone().addScaledVector(dir, -3.4).add(V(-s * 0.5, 1.6, 0)), V(from.x * 0.3, 0.9, GOAL_Z), 2.4);
    camPos.copy(camTarget.pos); camLook.copy(camTarget.look);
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
    S.drill = null; setTargets(null); keeper.root.visible = false; rivalM.visible = false; stroke = null; ghost = null; S.swipe = false;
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
    if (best >= 0) on.swipe({ kind: 'pod', pod: best, t: pdNow() });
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
    if (!(S.drill && S.drill.targets)) later(flight.keeper.delay, keeperGo, true);
  }
  function updateBall(dt) {
    if (!flight.active) return;
    const pos = ballHolder.position;
    if (flight.held) { pos.copy(keeper.handsWorld()); return; }
    if (flight.mode === 'curve') {
      flight.u += dt / flight.D;
      const u = Math.min(flight.u, 1); bez(u, pos);
      if (!slowTimer && (S.drill ? S.drillShot && (S.drillShot.near || S.drillShot.gold) : flight.outcome === 'goal' || flight.outcome === 'save') && pos.z > GOAL_Z - (S.drill ? 0.9 : 2.2) && !reduced) slowTimer = S.drill ? 0.35 : 0.55;
      const hands = keeper.handsWorld();
      if (flight.outcome === 'save' && (pos.distanceTo(hands) < 0.3 || pos.z >= GOAL_Z - 0.4)) {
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
      flight.vel.y -= 9.8 * dt; pos.addScaledVector(flight.vel, dt);
      // target practice: from the targets to the net the ball stays on the camera's line through
      // the point where it crossed their plane, and the net holds it there. Seen from behind the
      // shooter, a ball flying on into the goal, or dropping down the net, would be drawn across
      // a ring it had missed.
      if (flight.through) {
        if (flight.resolved) { pos.z = flight.at.z; flight.spin.multiplyScalar(0.8); }
        const cam = camera.position, k = (pos.z - cam.z) / (flight.p1.z - cam.z);
        const x = cam.x + (flight.p1.x - cam.x) * k, y = cam.y + (flight.p1.y - cam.y) * k;
        const inside = Math.abs(x) <= GW / 2 - BALL_R && y >= BALL_R && y <= GH - BALL_R;
        flight.vel.x = 0; flight.vel.y = 0;
        if (inside) { pos.x = x; pos.y = y; flight.at.copy(pos); }
        else { pos.copy(flight.at); flight.vel.z = 0; resolve('goal'); }   // the side or the roof of the net
      }
      // a beaten keeper lies in the net: the ball rolls round him, never through
      const pushed = keeper.pushOut(pos, BALL_R);
      if (pushed) { const into = flight.vel.dot(pushed); if (into < 0) flight.vel.addScaledVector(pushed, -into * 1.4); flight.vel.multiplyScalar(0.7); }
      if (flight.outcome === 'goal' && !flight.resolved && pos.z >= GOAL_Z + GD - 0.2) { pos.z = GOAL_Z + GD - 0.2; flight.vel.z *= -0.15; flight.vel.x *= 0.3; flight.vel.y *= 0.3; resolve('goal'); }
      if (flight.outcome === 'goal' && flight.resolved) pos.z = Math.min(pos.z, GOAL_Z + GD - 0.15);
      if (pos.z > GOAL_Z + 3.5) { pos.z = GOAL_Z + 3.5; flight.vel.z *= -0.2; }
      if (pos.y < BALL_R) { // a bounce scrubs speed; a rolling ball only slows a little
        pos.y = BALL_R; const impact = -flight.vel.y;
        if (impact > 0.4) { flight.vel.y = impact * 0.45; flight.vel.x *= 0.85; flight.vel.z *= 0.85; }
        else { flight.vel.y = 0; const f = Math.exp(-0.9 * dt); flight.vel.x *= f; flight.vel.z *= f; }
      }
    }
    ball.rotation.x += flight.spin.x * dt * (flight.mode === 'curve' ? 1 : 0.3); ball.rotation.y += flight.spin.y * dt;
    if ((S.phase === 'flight' || D.shooting || (P.active && S.phase === 'passing')) && !flight.resolved) {
      camTarget.look.lerp(tmp.set(pos.x * 0.7, Math.max(0.8, pos.y), GOAL_Z), 0.15);
      const back = flight.p1.clone().sub(flight.p0).setY(0).normalize();
      if (S.drill && S.drill.targets) {
        // target practice: on the ball's own line and near the height it arrives at, so that on
        // the way in it is drawn over the spot it is going to and not over the ring beside it
        if (flight.mode === 'curve') camTarget.pos.copy(pos).addScaledVector(back, -3.2).setY(0.75 + flight.p1.y * 0.5);
      } else { camTarget.pos.copy(pos).addScaledVector(back, -3.2).setY(1.55 + pos.y * 0.15); camTarget.pos.x = camTarget.pos.x * 0.6 + 0.4; }
      if (camTarget.pos.z > GOAL_Z - 4.6) camTarget.pos.z = GOAL_Z - 4.6;
      camTarget.k = 3.2;
    }
    trailPts.unshift(pos.clone()); if (trailPts.length > TRAIL) trailPts.pop();
  }
  function updateTrail(dt) {
    if (trailFade < 1) trailFade = Math.max(0, trailFade - dt * 1.6);
    const lit = flight.active && (flight.mode === 'curve' || trailFade < 1);
    trail.forEach((s, i) => { const p = trailPts[i]; if (!p || !lit) { s.material.opacity = 0; return; } s.position.copy(p); const k = 1 - i / TRAIL; s.scale.setScalar(0.32 * k + 0.05); s.material.opacity = 0.55 * k * (flight.resolved ? trailFade : 1); });
  }

  // -------------------------------------------------------------- loop
  const clock = new THREE.Clock();
  let simTime = 0, worldTime = 0, raf = 0, paused = false, disposed = false;
  const timers = [];
  // later(): game-clock timers so slow motion and test stepping stay in sync
  function later(sec, fn, world = false) { timers.push({ at: (world ? worldTime : simTime) + sec, fn, world }); }
  function runTimers() { const due = timers.filter((t) => (t.world ? worldTime : simTime) >= t.at); if (!due.length) return; for (const t of due) timers.splice(timers.indexOf(t), 1); for (const t of due) if (!t.dead) t.fn(); }
  function frame() {
    if (disposed) return;
    raf = requestAnimationFrame(frame);
    const raw = clock.getDelta(), rdt = Math.min(raw, 1 / 20);
    if (paused) return;
    step(rdt); renderer.info.reset(); composer.render();
    govern(raw);
  }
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
  function step(rdt) {
    simTime += rdt; const time = simTime;
    const drawing = S.phase === 'aim' && S.run;   // swipe controls: the world waits for the stroke in slow motion
    if (S.phase === 'replay') { slowTimer = 0; worldScale = lerp(worldScale, flight.resolved || ballHolder.position.z > GOAL_Z - 1.8 ? REPLAY_SLOW : 1, 0.3); }
    else if (drawing) {
      worldScale = lerp(worldScale, S.run.scale, 0.25);
      if (!S.swiped) { S.run.real += rdt; on.ring(clamp(1 - S.run.real / S.run.win, 0, 1)); if (S.run.real >= S.run.win) expireShot(); }
    } else if (slowTimer > 0) { slowTimer -= rdt; worldScale = lerp(worldScale, 0.3, 0.25); if (slowTimer <= 0) slowTimer = -1; }
    else if (S.phase === 'defend' && D.dip > 0 && !S.drill && !reduced) worldScale = lerp(worldScale, READ_SLOW, 0.12);   // the shoulder has dropped: a breath to read it
    else worldScale = lerp(worldScale, 1, S.phase === 'runup' ? 0.4 : 0.08);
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
    updateKick(dt); updateDefense(dt); updatePass(dt); poseRival();
    if (S.phase === 'pass') on.ring(tri(P.t, PASS_PERIOD));
    keeper.update(dt, time, flight.active ? ballHolder.position : null);
    heroFeet.on = hero.cur !== hero.A.slideR && hero.cur !== hero.A.slideL && !(PD && PD.type !== 'pas');   // he darts and runs on the spot in the other drills
    heroFeet.apply(dt);
    if (rivalM.visible) { rivalFeet.on = rival.cur !== rival.A.hurdle; rivalFeet.apply(dt); }
    for (const x of mates) if (x.m.visible) { x.feet.apply(dt); x.m.position.y = 0; x.ground.apply(); }
    for (const x of wall) if (x.m.visible) x.feet.apply(dt);
    for (const f of fans) f.feet.apply(dt);
    heroM.position.y = 0; heroGround.apply(); if (rivalM.visible) { rivalM.position.y = 0; rivalGround.apply(); }
    updateBall(dt); updateNet(dt); updateConfetti(dt); updateTrail(dt); updateTargets(rdt, time); updateBallMark(rdt);
    if (PD) updateProp(dt, rdt);
    ballShadow.position.set(ballHolder.position.x, 0.005, ballHolder.position.z); ballShadow.material.opacity = 0.4 / (1 + ballHolder.position.y * 1.5);

    if (S.phase === 'celebrate') celebrateCam(time);
    if (S.phase === 'aim') { fovTarget = 46; const c = shotCam(); camTarget.pos.copy(c.pos).add(tmp.set(Math.sin(time * 0.5) * 0.05, Math.sin(time * 0.8) * 0.02, 0)); camTarget.look.copy(c.look); if (!S.swipe) camTarget.look.add(tmp.set((aim.x - shot.B0.x * 0.25) * 0.12, (aim.y - 1.1) * 0.08, 0)); }
    if (S.phase === 'menu') { const a = time * 0.12; camTarget.pos.set(Math.sin(a) * 9, 3.2, GOAL_Z - Math.cos(a) * 9 + 1); camTarget.look.set(0, 1, GOAL_Z - 2); camTarget.k = 1; }
    if (S.phase === 'defend' || S.phase === 'defend-intro') fovTarget = 50;
    if (S.phase === 'pass' || S.phase === 'pass-intro') fovTarget = 52;

    const k = 1 - Math.exp(-camTarget.k * rdt);
    camPos.lerp(camTarget.pos, k); camLook.lerp(camTarget.look, k);
    // the camera never passes through a player: it slides round him
    for (const m of [heroM, rivalM, ...mates.map((x) => x.m)]) if (m.visible) {
      const h = bone(m, 'Hips').getWorldPosition(camAvoid), dx = camPos.x - h.x, dz = camPos.z - h.z, d = Math.hypot(dx, dz);
      if (camPos.y < 2.1 && d < CAM_CLEAR && d > 1e-4) { camPos.x = h.x + (dx * CAM_CLEAR) / d; camPos.z = h.z + (dz * CAM_CLEAR) / d; }
      // chasing the ball past the striker: go over his shoulder, not past his ear
      if (flight.active && !flight.resolved && d < 2.6) camPos.y = Math.max(camPos.y, 1.55 + (1 - Math.max(d, CAM_CLEAR) / 2.6) * 1.2);
    }
    // chasing a free kick: over the wall, not through their faces
    if (S.wall && flight.active && !flight.resolved && S.phase !== 'replay') for (const x of wall) {
      const d = Math.hypot(camPos.x - x.m.position.x, camPos.z - x.m.position.z);
      camPos.y = Math.max(camPos.y, 3.6 - smooth(1.5, 5, d) * 1.9);
    }
    camera.position.copy(camPos); if (shake > 0.001) { camera.position.add(tmp.set((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0)); shake *= Math.pow(0.02, rdt); }
    camera.lookAt(camLook);
    camera.fov += (fovTarget - camera.fov) * Math.min(1, rdt * 4); camera.updateProjectionMatrix();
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

  const api = {
    /** Sets up a moment: { kind, attackSide?, openSide?, skip? }. The first one opens without a cut. */
    start(m) { if (S.phase === 'menu' || (S.drill && S.drill.targets && m.drill && m.drill.targets)) startMoment(m); else cutTo(() => startMoment(m)); },
    phase: () => S.phase,
    /** The aim in engine units: aim −1000 (left post) .. 1000, lift 0 .. 1000 (bar). */
    aim: () => ({ aim: Math.round(clamp(-aim.x / (GW / 2), -1, 1) * 1000), lift: Math.round(clamp(aim.y / GH, 0, 1) * 1000) }),
    setCharging(v) { S.charging = !!v; },
    shoot,
    /** Timing of the defense or pass ring right now, 0..1000. */
    timing: () => (S.phase === 'pass' ? passTiming() : Math.round(defTiming(heroM.position.z - D.z))),
    tackle,
    passTo,
    /** Training pitch: the prop drills (duvar pası, ışık avı, dur kalk). */
    drill: propDrill,
    setPaused(p) { paused = !!p; if (!paused) clock.getDelta(); },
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
      disposed = true; cancelAnimationFrame(raf); ro?.disconnect();
      canvas.removeEventListener('pointerdown', onDown); window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp);
      composer.dispose(); renderer.dispose(); renderer.forceContextLoss();
      canvas.remove(); cutEl.remove(); ink.remove();
    },
  };
  return api;
}
