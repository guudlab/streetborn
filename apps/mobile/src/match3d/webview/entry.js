// The 3D match inside a WebView (iOS and Android). Bundled by scripts/build-match-webview.mjs
// into one HTML file; the app loads it, sends the models and the config, and then drives the
// scene with `call` messages. Everything the screen decides stays in the app: this file only
// hosts scene.js and relays (see bridgeTypes.ts for the protocol).
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as THREE from 'three';
import { MeshoptDecoder } from 'meshoptimizer';

import { tintMaterials } from '../../ui/kitTint.ts';
import { assembleG } from '../assemble.ts';
import { createMatch } from '../scene.js';

// WKWebView's createImageBitmap ignores the options GLTFLoader passes (flipY, premultiply), so
// textures can come out upside down. three.js avoids it on Safari only by sniffing the user
// agent, which an embedded web view does not carry; without it GLTFLoader uses TextureLoader.
window.createImageBitmap = undefined;

const post = (msg) => window.ReactNativeWebView.postMessage(JSON.stringify(msg));
// Until the match is built an error means there is no match (the app plays the 2D one).
// After that it is only reported: the scene ends a moment that went wrong by itself, and
// says `failed` when it cannot draw any more. (One exception in a touch handler used to
// take the whole 3D match down.)
let live = false;
const fail = (e) => post({ t: live ? 'log' : 'error', message: String((e && e.stack) || e).slice(0, 600) });
window.addEventListener('error', (e) => fail(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => fail(e.reason));

const chunks = new Map();   // key -> Uint8Array[]
const models = new Map();   // key -> ArrayBuffer
let scene = null;

function bytesOf(b64) {
  const bin = atob(b64), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function addChunk({ key, i, n, d }) {
  const list = chunks.get(key) || [];
  list[i] = bytesOf(d);
  chunks.set(key, list);
  if (list.filter(Boolean).length < n) return;
  const total = list.reduce((s, c) => s + c.length, 0), all = new Uint8Array(total);
  let at = 0;
  for (const c of list) { all.set(c, at); at += c.length; }
  models.set(key, all.buffer);
  chunks.delete(key);
}

async function go(cfg) {
  await MeshoptDecoder.ready;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const byKey = {};
  let n = 0;
  for (const key of cfg.keys) {
    const data = models.get(key);
    byKey[key] = await new Promise((resolve, reject) => loader.parse(data, '', resolve, reject));
    models.delete(key);
    post({ t: 'progress', p: ++n / cfg.keys.length });
  }
  const tintOf = (root, t) => tintMaterials(THREE, root)(t === undefined ? cfg.tint : t);
  const ev = (name) => (...a) => post({ t: 'ev', name, a });
  const host = document.getElementById('host');
  scene = createMatch({
    host, G: assembleG(byKey), board: cfg.board, kit: cfg.kit, away: cfg.away, training: cfg.training, hud: cfg.hud,
    tint: tintOf,
    sfx: ev('sfx'),
    buzz: cfg.buzz ? ev('buzz') : undefined,
    log: (message) => post({ t: 'log', message }),
    on: { phase: ev('phase'), aimed: ev('aimed'), ring: ev('ring'), swipe: ev('swipe'), grade: ev('grade'), result: ev('result'), skipped: ev('skipped'), done: ev('done'), failed: ev('failed') },
  });
  await scene.ready;
  live = true;
  post({ t: 'ready' });
}

window.__rn = (msg) => {
  try {
    if (msg.t === 'model') addChunk(msg);
    else if (msg.t === 'go') void go(msg.cfg).catch(fail);
    else if (msg.t === 'call' && scene) {
      if (msg.fn === 'dispose') { scene.dispose(); scene = null; } else scene[msg.fn](...msg.args);
    }
  } catch (e) { fail(e); }
};
post({ t: 'hello' });
