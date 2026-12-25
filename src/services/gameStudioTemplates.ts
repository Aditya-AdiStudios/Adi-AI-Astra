import openWorldCover from "../assets/images/game_openworld_city_1798207798934.jpg";
import racingCover from "../assets/images/game_car_racing_1798207797089.jpg";
import voxelCover from "../assets/images/game_voxel_world_1798207800412.jpg";
import footballCover from "../assets/images/game_3d_football_1798207800737.jpg";
import type { GameTemplateSpec, GraphicsQuality } from "../types/gameStudio";

function escHtml(text: string): string {
  return String(text || "Adi Game")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createMetroDriftFiles(projectName: string, quality: GraphicsQuality): Record<string, string> {
  const title = escHtml(projectName || "Metro Drift 3D");
  return {
    "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent;user-select:none}
  html,body{width:100%;height:100%;overflow:hidden;background:#0e1726;font-family:system-ui,-apple-system,sans-serif;color:#fff;touch-action:none}
  canvas#game{display:block;width:100%;height:100%}
  .hud{position:fixed;inset:0;pointer-events:none;z-index:10}
  .top-left{position:absolute;top:14px;left:14px;background:rgba(10,16,30,.68);border:1px solid rgba(255,255,255,.14);border-radius:12px;padding:8px 12px;backdrop-filter:blur(4px)}
  .title{font-weight:700;font-size:13px}
  .sub{font-size:11px;color:#cbd5e1;margin-top:2px;font-variant-numeric:tabular-nums}
  .speed-card{position:absolute;bottom:16px;right:16px;text-align:right;background:rgba(10,16,30,.72);border:1px solid rgba(255,255,255,.14);border-radius:14px;padding:10px 14px;min-width:104px}
  .speed{font-size:30px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums;color:#f8fafc}
  .unit{font-size:10px;color:#94a3b8;letter-spacing:.08em}
  .nitro-bar{margin-top:6px;height:5px;border-radius:99px;background:rgba(255,255,255,.15);overflow:hidden}
  .nitro-fill{height:100%;width:100%;background:linear-gradient(90deg,#f59e0b,#ef4444)}
  .minimap{position:absolute;top:14px;right:14px;width:96px;height:96px;border-radius:12px;background:rgba(10,16,30,.74);border:1px solid rgba(255,255,255,.16)}
  .controls{position:absolute;bottom:16px;left:16px;display:flex;gap:8px;pointer-events:auto}
  .btn{width:48px;height:48px;border-radius:12px;border:1px solid rgba(255,255,255,.22);background:rgba(15,23,42,.66);color:#fff;font-size:16px;font-weight:700;cursor:pointer}
  .btn.active,.btn:active{background:rgba(245,158,11,.9);color:#090d16}
  .btn.nitro{width:auto;padding:0 12px;font-size:11px;background:rgba(239,68,68,.55)}
  .hint{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);font-size:11px;color:rgba(241,245,249,.72);background:rgba(10,16,30,.5);padding:5px 10px;border-radius:8px;white-space:nowrap}
  @media(max-width:720px){.hint{display:none}.minimap{width:76px;height:76px}}
</style>
</head>
<body>
<canvas id="game"></canvas>
<div class="hud">
  <div class="top-left">
    <div class="title">${title}</div>
    <div class="sub">Score <span id="score">0</span> · Rings <span id="cp">0</span> · <span id="qual">${quality.toUpperCase()}</span></div>
  </div>
  <canvas id="mini" class="minimap" width="96" height="96"></canvas>
  <div class="speed-card">
    <div class="speed" id="spd">0</div>
    <div class="unit">KM/H</div>
    <div class="nitro-bar"><div class="nitro-fill" id="nitro"></div></div>
  </div>
  <div class="controls">
    <button class="btn" id="btnL">◀</button>
    <button class="btn" id="btnR">▶</button>
    <button class="btn" id="btnG">▲</button>
    <button class="btn" id="btnB">▼</button>
    <button class="btn nitro" id="btnN">NITRO</button>
  </div>
  <div class="hint">WASD / Arrows Drive · Shift Nitro · R Reset</div>
</div>
<script type="importmap">
{ "imports": { "three": "https://esm.sh/three@0.170.0" } }
</script>
<script type="module">
import * as THREE from 'three';

let quality = '${quality}';
let paused = false;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#f09d6e');
scene.fog = new THREE.Fog('#c87b64', 70, 260);

const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.2, 420);
const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('game'), antialias: quality !== 'low', powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = quality !== 'low';
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const hemi = new THREE.HemisphereLight('#ffd5b0', '#2b3248', 1.05);
scene.add(hemi);
const sun = new THREE.DirectionalLight('#ffcf99', 2.2);
sun.position.set(85, 110, 45);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = sun.shadow.camera.bottom = -95;
sun.shadow.camera.right = sun.shadow.camera.top = 95;
scene.add(sun);

function applyQuality() {
  const pr = quality === 'low' ? 1 : quality === 'medium' ? Math.min(devicePixelRatio, 1.5) : Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(pr);
  renderer.shadowMap.enabled = quality !== 'low';
  document.getElementById('qual').textContent = quality.toUpperCase();
}
window.__GAME_SET_QUALITY__ = (q) => { quality = q; applyQuality(); };
window.__GAME_SET_PAUSED__ = (p) => { paused = Boolean(p); };
applyQuality();

// Ground & avenue grid
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(460, 460),
  new THREE.MeshStandardMaterial({ color: '#1f2633', roughness: 0.92 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const roadMat = new THREE.MeshStandardMaterial({ color: '#2b3342', roughness: 0.85 });
const lineMat = new THREE.MeshBasicMaterial({ color: '#f5b841' });
for (let i = -160; i <= 160; i += 40) {
  const rx = new THREE.Mesh(new THREE.PlaneGeometry(400, 12), roadMat);
  rx.rotation.x = -Math.PI / 2; rx.position.set(0, 0.02, i); scene.add(rx);
  const rz = new THREE.Mesh(new THREE.PlaneGeometry(12, 400), roadMat);
  rz.rotation.x = -Math.PI / 2; rz.position.set(i, 0.025, 0); scene.add(rz);
  for (let d = -180; d <= 180; d += 14) {
    const lx = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.35), lineMat);
    lx.rotation.x = -Math.PI / 2; lx.position.set(d, 0.04, i); scene.add(lx);
  }
}

// Buildings
const bldgColors = ['#2e3a52', '#3a465c', '#253147', '#44526b', '#51445c'];
const winMat = new THREE.MeshStandardMaterial({ color: '#ffd99e', emissive: '#ffaa44', emissiveIntensity: 0.55 });
const colliders = [];
for (let gx = -140; gx <= 140; gx += 40) {
  for (let gz = -140; gz <= 140; gz += 40) {
    const cx = gx + 20, cz = gz + 20;
    const h = 10 + Math.abs(Math.sin(cx * 0.13 + cz * 0.07)) * 38;
    const w = 18, d = 18;
    const b = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshStandardMaterial({ color: bldgColors[Math.abs(gx + gz) % bldgColors.length], roughness: 0.5, metalness: 0.3 })
    );
    b.position.set(cx, h / 2, cz);
    b.castShadow = true; b.receiveShadow = true;
    scene.add(b);
    const crown = new THREE.Mesh(new THREE.BoxGeometry(w - 1.5, 0.8, d - 1.5), winMat);
    crown.position.set(cx, h - 1.6, cz);
    scene.add(crown);
    colliders.push({ x: cx, z: cz, hw: w / 2 + 1.4, hd: d / 2 + 1.4 });
  }
}

// Sports car
const car = new THREE.Group();
const bodyMat = new THREE.MeshStandardMaterial({ color: '#f97316', metalness: 0.68, roughness: 0.25 });
const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.65, 4.4), bodyMat);
chassis.position.y = 0.65; chassis.castShadow = true; car.add(chassis);
const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.58, 2.1), new THREE.MeshStandardMaterial({ color: '#0f172a', metalness: 0.85, roughness: 0.15 }));
cabin.position.set(0, 1.18, -0.25); cabin.castShadow = true; car.add(cabin);
const spoiler = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.12, 0.5), new THREE.MeshStandardMaterial({ color: '#111827' }));
spoiler.position.set(0, 1.25, -1.95); car.add(spoiler);
const wheels = [];
const wGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.36, 16);
wGeo.rotateZ(Math.PI / 2);
const wMat = new THREE.MeshStandardMaterial({ color: '#0b0f19', roughness: 0.9 });
[[-1.08, 0.42, 1.4], [1.08, 0.42, 1.4], [-1.08, 0.42, -1.35], [1.08, 0.42, -1.35]].forEach(([x, y, z]) => {
  const wh = new THREE.Mesh(wGeo, wMat); wh.position.set(x, y, z); car.add(wh); wheels.push(wh);
});
const tailMat = new THREE.MeshBasicMaterial({ color: '#ef4444' });
const tl = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.16, 0.1), tailMat); tl.position.set(-0.7, 0.72, -2.22); car.add(tl);
const tr = tl.clone(); tr.position.x = 0.7; car.add(tr);
scene.add(car);

// Checkpoints
let score = 0, rings = 0;
const cpRing = new THREE.Mesh(
  new THREE.TorusGeometry(3.6, 0.32, 12, 32),
  new THREE.MeshStandardMaterial({ color: '#38bdf8', emissive: '#0284c7', emissiveIntensity: 1.4 })
);
cpRing.position.set(0, 3.2, 40);
scene.add(cpRing);
function moveCheckpoint() {
  const rx = (Math.floor(Math.random() * 5) - 2) * 40;
  const rz = (Math.floor(Math.random() * 5) - 2) * 40;
  cpRing.position.set(rx, 3.2, rz);
}

// Controls
const keys = { left: false, right: false, up: false, down: false, nitro: false };
const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', ShiftLeft: 'nitro', ShiftRight: 'nitro' };
addEventListener('keydown', (e) => {
  if (map[e.code]) { keys[map[e.code]] = true; e.preventDefault(); }
  if (e.code === 'KeyR') { car.position.set(0, 0, 0); car.rotation.set(0, 0, 0); speed = 0; }
});
addEventListener('keyup', (e) => { if (map[e.code]) keys[map[e.code]] = false; });
function bindBtn(id, k) {
  const el = document.getElementById(id);
  const on = (e) => { e.preventDefault(); keys[k] = true; el.classList.add('active'); };
  const off = (e) => { e.preventDefault(); keys[k] = false; el.classList.remove('active'); };
  el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off);
  el.addEventListener('pointerleave', off); el.addEventListener('pointercancel', off);
}
bindBtn('btnL', 'left'); bindBtn('btnR', 'right'); bindBtn('btnG', 'up'); bindBtn('btnB', 'down'); bindBtn('btnN', 'nitro');

let speed = 0, nitro = 100, heading = 0;
const miniCtx = document.getElementById('mini').getContext('2d');
const clock = new THREE.Clock();

function drawMinimap() {
  miniCtx.fillStyle = '#0f172a'; miniCtx.fillRect(0, 0, 96, 96);
  miniCtx.strokeStyle = '#334155'; miniCtx.lineWidth = 2;
  for (let i = -160; i <= 160; i += 40) {
    const p = 48 + i * 0.25;
    miniCtx.beginPath(); miniCtx.moveTo(0, p); miniCtx.lineTo(96, p); miniCtx.stroke();
    miniCtx.beginPath(); miniCtx.moveTo(p, 0); miniCtx.lineTo(p, 96); miniCtx.stroke();
  }
  miniCtx.fillStyle = '#38bdf8';
  miniCtx.beginPath(); miniCtx.arc(48 + cpRing.position.x * 0.25, 48 + cpRing.position.z * 0.25, 4, 0, Math.PI * 2); miniCtx.fill();
  miniCtx.fillStyle = '#f97316';
  miniCtx.beginPath(); miniCtx.arc(48 + car.position.x * 0.25, 48 + car.position.z * 0.25, 3.5, 0, Math.PI * 2); miniCtx.fill();
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (paused) return;

  const boosting = keys.nitro && nitro > 2 && keys.up;
  const maxSpd = boosting ? 58 : 38;
  const accel = boosting ? 42 : 24;
  if (keys.up) speed += accel * dt;
  else if (keys.down) speed -= 28 * dt;
  else speed *= Math.pow(0.28, dt);
  speed = Math.max(-14, Math.min(maxSpd, speed));
  if (boosting) nitro = Math.max(0, nitro - 36 * dt);
  else nitro = Math.min(100, nitro + 14 * dt);

  const steerDir = (keys.left ? 1 : 0) - (keys.right ? 1 : 0);
  if (Math.abs(speed) > 0.4) {
    heading += steerDir * 2.15 * dt * Math.sign(speed) * Math.min(1, Math.abs(speed) / 10);
  }
  const nx = car.position.x + Math.sin(heading) * speed * dt;
  const nz = car.position.z + Math.cos(heading) * speed * dt;
  let hit = false;
  for (const c of colliders) {
    if (Math.abs(nx - c.x) < c.hw && Math.abs(nz - c.z) < c.hd) { hit = true; break; }
  }
  if (hit) { speed *= -0.35; }
  else { car.position.x = Math.max(-180, Math.min(180, nx)); car.position.z = Math.max(-180, Math.min(180, nz)); }
  car.rotation.y = heading;
  wheels.forEach((w) => { w.rotation.x += speed * dt * 1.4; });

  cpRing.rotation.y += dt * 1.8;
  if (car.position.distanceTo(cpRing.position) < 6) {
    rings++; score += 150; nitro = Math.min(100, nitro + 35); moveCheckpoint();
    document.getElementById('score').textContent = score;
    document.getElementById('cp').textContent = rings;
  }

  const camTarget = new THREE.Vector3(
    car.position.x - Math.sin(heading) * 11,
    car.position.y + 5.2,
    car.position.z - Math.cos(heading) * 11
  );
  camera.position.lerp(camTarget, 1 - Math.pow(0.002, dt));
  camera.lookAt(car.position.x + Math.sin(heading) * 5, car.position.y + 1.4, car.position.z + Math.cos(heading) * 5);

  document.getElementById('spd').textContent = Math.round(Math.abs(speed) * 3.4);
  document.getElementById('nitro').style.width = nitro + '%';
  drawMinimap();
  renderer.render(scene, camera);
}
animate();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
</script>
</body>
</html>`,
  };
}

function createApexHorizonFiles(projectName: string, quality: GraphicsQuality): Record<string, string> {
  const title = escHtml(projectName || "Apex Horizon");
  return {
    "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;user-select:none}
  html,body,#renderCanvas{width:100%;height:100%;overflow:hidden;background:#0b1020;font-family:system-ui,sans-serif;color:#fff;touch-action:none}
  .hud{position:fixed;top:14px;left:14px;background:rgba(10,16,32,.72);border:1px solid rgba(255,255,255,.15);border-radius:12px;padding:8px 12px;pointer-events:none}
  .hud b{font-size:13px}.hud div{font-size:11px;color:#cbd5e1;font-variant-numeric:tabular-nums}
  .controls{position:fixed;bottom:16px;left:16px;display:flex;gap:8px}
  .btn{width:50px;height:50px;border-radius:12px;border:1px solid rgba(255,255,255,.2);background:rgba(15,23,42,.7);color:#fff;font-weight:700;cursor:pointer}
</style>
<script src="https://cdn.babylonjs.com/babylon.js"></script>
</head>
<body>
<canvas id="renderCanvas"></canvas>
<div class="hud"><b>${title}</b><div>Babylon.js · Speed <span id="spd">0</span> km/h · Lap <span id="lap">1</span> · <span id="q">${quality.toUpperCase()}</span></div></div>
<div class="controls">
  <button class="btn" id="l">◀</button><button class="btn" id="r">▶</button><button class="btn" id="g">▲</button><button class="btn" id="b">▼</button>
</div>
<script>
const canvas = document.getElementById('renderCanvas');
const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: false });
let paused = false, quality = '${quality}';
window.__GAME_SET_PAUSED__ = (p) => { paused = Boolean(p); };
window.__GAME_SET_QUALITY__ = (q) => {
  quality = q;
  engine.setHardwareScalingLevel(q === 'low' ? 1.5 : q === 'medium' ? 1.15 : 1);
  document.getElementById('q').textContent = q.toUpperCase();
};

const scene = new BABYLON.Scene(engine);
scene.clearColor = new BABYLON.Color4(0.07, 0.09, 0.18, 1);
scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
scene.fogDensity = 0.008;
scene.fogColor = new BABYLON.Color3(0.08, 0.1, 0.22);

const hemi = new BABYLON.HemisphericLight('h', new BABYLON.Vector3(0, 1, 0), scene);
hemi.intensity = 1.15;
const dir = new BABYLON.DirectionalLight('d', new BABYLON.Vector3(-0.6, -1, 0.4), scene);
dir.intensity = 1.4;

const ground = BABYLON.MeshBuilder.CreateGround('g', { width: 280, height: 280 }, scene);
const gm = new BABYLON.StandardMaterial('gm', scene); gm.diffuseColor = new BABYLON.Color3(0.11, 0.14, 0.2); ground.material = gm;

// Oval neon track markers
const trackMat = new BABYLON.StandardMaterial('tm', scene);
trackMat.emissiveColor = new BABYLON.Color3(0.2, 0.72, 1);
const trackR = 48;
for (let i = 0; i < 40; i++) {
  const a = (i / 40) * Math.PI * 2;
  const p1 = BABYLON.MeshBuilder.CreateBox('p1_' + i, { width: 0.7, height: 1.2, depth: 0.7 }, scene);
  p1.position.set(Math.cos(a) * (trackR + 8), 0.6, Math.sin(a) * (trackR + 8)); p1.material = trackMat;
  const p2 = p1.clone('p2_' + i);
  p2.position.set(Math.cos(a) * (trackR - 8), 0.6, Math.sin(a) * (trackR - 8));
}

const car = BABYLON.MeshBuilder.CreateBox('car', { width: 2.2, height: 0.9, depth: 4.4 }, scene);
car.position.set(trackR, 0.65, 0);
const cm = new BABYLON.StandardMaterial('cm', scene); cm.diffuseColor = new BABYLON.Color3(0.95, 0.2, 0.22); car.material = cm;

const cam = new BABYLON.FollowCamera('cam', new BABYLON.Vector3(trackR, 8, -14), scene);
cam.radius = 12; cam.heightOffset = 5.5; cam.rotationOffset = 180; cam.cameraAcceleration = 0.08; cam.maxCameraSpeed = 24;
cam.lockedTarget = car;

const keys = { l: false, r: false, g: false, b: false };
addEventListener('keydown', (e) => { if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.l = true; if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.r = true; if (e.code === 'ArrowUp' || e.code === 'KeyW') keys.g = true; if (e.code === 'ArrowDown' || e.code === 'KeyS') keys.b = true; });
addEventListener('keyup', (e) => { if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.l = false; if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.r = false; if (e.code === 'ArrowUp' || e.code === 'KeyW') keys.g = false; if (e.code === 'ArrowDown' || e.code === 'KeyS') keys.b = false; });
['l', 'r', 'g', 'b'].forEach((id) => {
  const el = document.getElementById(id);
  el.onpointerdown = (e) => { e.preventDefault(); keys[id] = true; };
  el.onpointerup = el.onpointerleave = el.onpointercancel = () => { keys[id] = false; };
});

let spd = 0, heading = Math.PI, lap = 1, lastZ = 0;
engine.runRenderLoop(() => {
  if (!paused) {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    if (keys.g) spd += 28 * dt; else if (keys.b) spd -= 32 * dt; else spd *= Math.pow(0.35, dt);
    spd = Math.max(-14, Math.min(46, spd));
    if (Math.abs(spd) > 0.4) heading += ((keys.r ? 1 : 0) - (keys.l ? 1 : 0)) * 2.1 * dt * Math.sign(spd);
    car.rotation.y = heading;
    car.position.x += Math.sin(heading) * spd * dt;
    car.position.z += Math.cos(heading) * spd * dt;
    if (lastZ < 0 && car.position.z >= 0 && car.position.x > 30) { lap++; document.getElementById('lap').textContent = lap; }
    lastZ = car.position.z;
    document.getElementById('spd').textContent = Math.round(Math.abs(spd) * 4.2);
  }
  scene.render();
});
addEventListener('resize', () => engine.resize());
window.__GAME_SET_QUALITY__(quality);
</script>
</body>
</html>`,
  };
}

function createVoxelCraftFiles(projectName: string, quality: GraphicsQuality): Record<string, string> {
  const title = escHtml(projectName || "Voxel Craft 3D");
  return {
    "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;user-select:none}
  html,body,#c{width:100%;height:100%;overflow:hidden;background:#7ec8f2;font-family:system-ui,sans-serif;touch-action:none}
  .hud{position:fixed;top:12px;left:12px;background:rgba(15,23,42,.68);color:#fff;padding:8px 12px;border-radius:10px;font-size:12px}
  .bar{position:fixed;bottom:14px;left:50%;transform:translateX(-50%);display:flex;gap:8px;background:rgba(15,23,42,.74);padding:8px;border-radius:14px}
  .sw{width:34px;height:34px;border-radius:8px;border:2px solid transparent;cursor:pointer}
  .sw.on{border-color:#fff;transform:scale(1.08)}
  .mode{padding:0 10px;border-radius:8px;border:1px solid rgba(255,255,255,.25);background:#1e293b;color:#fff;font-size:11px;font-weight:700;cursor:pointer}
</style>
<script type="importmap">{ "imports": { "three": "https://esm.sh/three@0.170.0" } }</script>
</head>
<body>
<canvas id="c"></canvas>
<div class="hud"><b>${title}</b> · Click/Tap blocks to Place or Mine · Drag to Orbit · Blocks: <span id="cnt">0</span></div>
<div class="bar" id="bar">
  <button class="sw on" data-col="#4ea84f" style="background:#4ea84f" title="Grass"></button>
  <button class="sw" data-col="#9d6b43" style="background:#9d6b43" title="Wood"></button>
  <button class="sw" data-col="#7a848e" style="background:#7a848e" title="Stone"></button>
  <button class="sw" data-col="#d97745" style="background:#d97745" title="Brick"></button>
  <button class="sw" data-col="#38bdf8" style="background:#38bdf8" title="Water"></button>
  <button class="mode" id="modeBtn">PLACE</button>
</div>
<script type="module">
import * as THREE from 'three';
let paused = false, quality = '${quality}', buildColor = '#4ea84f', mineMode = false;
window.__GAME_SET_PAUSED__ = (p) => { paused = Boolean(p); };
window.__GAME_SET_QUALITY__ = (q) => { quality = q; renderer.setPixelRatio(q === 'low' ? 1 : Math.min(devicePixelRatio, 1.8)); };

const scene = new THREE.Scene();
scene.background = new THREE.Color('#86cef5');
scene.fog = new THREE.Fog('#86cef5', 28, 70);
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 160);
const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: quality !== 'low' });
renderer.setSize(innerWidth, innerHeight);
scene.add(new THREE.HemisphereLight('#ffffff', '#3d6644', 1.25));
const sun = new THREE.DirectionalLight('#fff6df', 1.4); sun.position.set(16, 26, 12); scene.add(sun);

const geo = new THREE.BoxGeometry(1, 1, 1);
const blocks = [];
function addBlock(x, y, z, color) {
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: 0.78 }));
  m.position.set(x, y, z); scene.add(m); blocks.push(m);
  document.getElementById('cnt').textContent = blocks.length;
}
for (let x = -5; x <= 5; x++) for (let z = -5; z <= 5; z++) addBlock(x, 0, z, (x + z) % 2 ? '#59b355' : '#4fa44b');
for (let y = 1; y <= 2; y++) { addBlock(2, y, 2, '#9d6b43'); addBlock(-2, y, -1, '#7a848e'); }
addBlock(2, 3, 2, '#3d8e40'); addBlock(1, 3, 2, '#3d8e40'); addBlock(3, 3, 2, '#3d8e40');

document.querySelectorAll('.sw').forEach((el) => {
  el.onclick = () => { document.querySelectorAll('.sw').forEach((b) => b.classList.remove('on')); el.classList.add('on'); buildColor = el.dataset.col; };
});
document.getElementById('modeBtn').onclick = (e) => { mineMode = !mineMode; e.target.textContent = mineMode ? 'MINE' : 'PLACE'; };

let yaw = 0.7, pitch = 0.55, dist = 16, dragging = false, moved = false, lx = 0, ly = 0;
const ray = new THREE.Raycaster(), ptr = new THREE.Vector2();
const cv = renderer.domElement;
cv.addEventListener('pointerdown', (e) => { dragging = true; moved = false; lx = e.clientX; ly = e.clientY; });
cv.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - lx, dy = e.clientY - ly;
  if (Math.abs(dx) + Math.abs(dy) > 4) moved = true;
  yaw -= dx * 0.008; pitch = Math.max(0.18, Math.min(1.25, pitch + dy * 0.006));
  lx = e.clientX; ly = e.clientY;
});
cv.addEventListener('pointerup', (e) => {
  dragging = false;
  if (moved) return;
  ptr.x = (e.clientX / innerWidth) * 2 - 1; ptr.y = -(e.clientY / innerHeight) * 2 + 1;
  ray.setFromCamera(ptr, camera);
  const hits = ray.intersectObjects(blocks);
  if (!hits.length) return;
  const h = hits[0];
  if (mineMode) {
    if (h.object.position.y > 0) { scene.remove(h.object); blocks.splice(blocks.indexOf(h.object), 1); document.getElementById('cnt').textContent = blocks.length; }
  } else {
    const p = h.object.position.clone().add(h.face.normal);
    addBlock(Math.round(p.x), Math.round(p.y), Math.round(p.z), buildColor);
  }
});

function animate() {
  requestAnimationFrame(animate);
  if (!paused) {
    camera.position.set(Math.sin(yaw) * Math.cos(pitch) * dist, Math.sin(pitch) * dist, Math.cos(yaw) * Math.cos(pitch) * dist);
    camera.lookAt(0, 1, 0);
  }
  renderer.render(scene, camera);
}
animate();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
</script>
</body>
</html>`,
  };
}

function createFootballFiles(projectName: string, quality: GraphicsQuality): Record<string, string> {
  const title = escHtml(projectName || "Striker Football 3D");
  return {
    "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;user-select:none}
  html,body,#c{width:100%;height:100%;overflow:hidden;background:#09111f;font-family:system-ui,sans-serif;color:#fff;touch-action:none}
  .hud{position:fixed;top:14px;left:50%;transform:translateX(-50%);background:rgba(9,17,31,.76);border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:8px 18px;font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
  .controls{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);display:flex;gap:8px}
  .btn{padding:10px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.22);background:rgba(15,23,42,.72);color:#fff;font-size:13px;font-weight:700;cursor:pointer}
  .btn.kick{background:#16a34a;border-color:#22c55e}
</style>
<script type="importmap">{ "imports": { "three": "https://esm.sh/three@0.170.0" } }</script>
</head>
<body>
<canvas id="c"></canvas>
<div class="hud">YOU <span id="sc">0</span> : <span id="ai">0</span> AI · ${title}</div>
<div class="controls">
  <button class="btn" id="l">◀</button><button class="btn" id="u">▲</button><button class="btn" id="d">▼</button><button class="btn" id="r">▶</button><button class="btn kick" id="k">KICK</button>
</div>
<script type="module">
import * as THREE from 'three';
let paused = false, quality = '${quality}';
window.__GAME_SET_PAUSED__ = (p) => { paused = Boolean(p); };
window.__GAME_SET_QUALITY__ = (q) => { quality = q; renderer.setPixelRatio(q === 'low' ? 1 : Math.min(devicePixelRatio, 1.8)); };

const scene = new THREE.Scene();
scene.background = new THREE.Color('#0a1529');
const camera = new THREE.PerspectiveCamera(56, innerWidth / innerHeight, 0.2, 160);
camera.position.set(0, 18, 22); camera.lookAt(0, 0, -2);
const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: quality !== 'low' });
renderer.setSize(innerWidth, innerHeight);
scene.add(new THREE.HemisphereLight('#ffffff', '#14532d', 1.35));
const flood = new THREE.DirectionalLight('#fff8e6', 1.6); flood.position.set(14, 28, 12); scene.add(flood);

const pitch = new THREE.Mesh(new THREE.PlaneGeometry(34, 48), new THREE.MeshStandardMaterial({ color: '#1b7a3d', roughness: 0.9 }));
pitch.rotation.x = -Math.PI / 2; scene.add(pitch);
const lineMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
const mid = new THREE.Mesh(new THREE.PlaneGeometry(34, 0.25), lineMat); mid.rotation.x = -Math.PI / 2; mid.position.y = 0.02; scene.add(mid);

const goalMat = new THREE.MeshStandardMaterial({ color: '#f8fafc' });
function makeGoal(z) {
  const g = new THREE.Group();
  const bar = new THREE.Mesh(new THREE.BoxGeometry(10, 0.3, 0.3), goalMat); bar.position.set(0, 3.2, z); g.add(bar);
  const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3.2, 0.3), goalMat); p1.position.set(-5, 1.6, z); g.add(p1);
  const p2 = p1.clone(); p2.position.x = 5; g.add(p2);
  scene.add(g);
}
makeGoal(-23); makeGoal(23);

const player = new THREE.Mesh(new THREE.CapsuleGeometry(0.55, 1.1, 6, 12), new THREE.MeshStandardMaterial({ color: '#2563eb' }));
player.position.set(0, 1.1, 8); scene.add(player);
const keeper = new THREE.Mesh(new THREE.CapsuleGeometry(0.55, 1.1, 6, 12), new THREE.MeshStandardMaterial({ color: '#f97316' }));
keeper.position.set(0, 1.1, -20); scene.add(keeper);
const ball = new THREE.Mesh(new THREE.SphereGeometry(0.5, 18, 18), new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.4 }));
ball.position.set(0, 0.5, 0); scene.add(ball);

const keys = { l: false, r: false, u: false, d: false, k: false };
addEventListener('keydown', (e) => { if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.l = true; if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.r = true; if (e.code === 'ArrowUp' || e.code === 'KeyW') keys.u = true; if (e.code === 'ArrowDown' || e.code === 'KeyS') keys.d = true; if (e.code === 'Space') keys.k = true; });
addEventListener('keyup', (e) => { if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.l = false; if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.r = false; if (e.code === 'ArrowUp' || e.code === 'KeyW') keys.u = false; if (e.code === 'ArrowDown' || e.code === 'KeyS') keys.d = false; if (e.code === 'Space') keys.k = false; });
['l', 'r', 'u', 'd', 'k'].forEach((id) => {
  const el = document.getElementById(id);
  el.onpointerdown = (e) => { e.preventDefault(); keys[id] = true; };
  el.onpointerup = el.onpointerleave = el.onpointercancel = () => { keys[id] = false; };
});

let bx = 0, bz = 0, sc = 0, ai = 0;
function resetBall() { ball.position.set(0, 0.5, 0); bx = 0; bz = 0; player.position.set(0, 1.1, 8); }
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (!paused) {
    player.position.x = Math.max(-15, Math.min(15, player.position.x + ((keys.r ? 1 : 0) - (keys.l ? 1 : 0)) * 12 * dt));
    player.position.z = Math.max(-21, Math.min(21, player.position.z + ((keys.d ? 1 : 0) - (keys.u ? 1 : 0)) * 12 * dt));
    const dx = ball.position.x - player.position.x, dz = ball.position.z - player.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.8) { const pwr = keys.k ? 24 : 9; bx = (dx / Math.max(0.1, dist)) * pwr; bz = (dz / Math.max(0.1, dist)) * pwr; }
    keeper.position.x += Math.max(-8 * dt, Math.min(8 * dt, (ball.position.x - keeper.position.x) * 2.5));
    keeper.position.x = Math.max(-5, Math.min(5, keeper.position.x));
    if (Math.hypot(ball.position.x - keeper.position.x, ball.position.z - keeper.position.z) < 1.4 && bz < 0) { bz = Math.abs(bz) * 0.85 + 6; }
    ball.position.x += bx * dt; ball.position.z += bz * dt;
    bx *= Math.pow(0.45, dt); bz *= Math.pow(0.45, dt);
    if (Math.abs(ball.position.x) > 16) bx *= -0.8;
    if (ball.position.z < -23 && Math.abs(ball.position.x) < 5) { sc++; document.getElementById('sc').textContent = sc; resetBall(); }
    else if (ball.position.z > 23 && Math.abs(ball.position.x) < 5) { ai++; document.getElementById('ai').textContent = ai; resetBall(); }
    else if (Math.abs(ball.position.z) > 23.5) bz *= -0.8;
  }
  renderer.render(scene, camera);
}
animate();
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
</script>
</body>
</html>`,
  };
}

function createSkyboundDashFiles(projectName: string, _quality: GraphicsQuality): Record<string, string> {
  const title = escHtml(projectName || "Skybound Dash");
  return {
    "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${title}</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0;user-select:none}
  html,body,canvas{width:100%;height:100%;overflow:hidden;background:#0f172a;font-family:system-ui,sans-serif;touch-action:none}
  .hud{position:fixed;top:12px;left:12px;color:#fff;font-size:13px;font-weight:700;background:rgba(15,23,42,.65);padding:6px 12px;border-radius:10px}
  .ctl{position:fixed;bottom:16px;left:16px;display:flex;gap:8px}.ctl2{position:fixed;bottom:16px;right:16px}
  .btn{width:54px;height:54px;border-radius:14px;border:1px solid rgba(255,255,255,.2);background:rgba(30,41,59,.75);color:#fff;font-size:18px;font-weight:700}
</style>
</head>
<body>
<canvas id="c"></canvas>
<div class="hud">${title} · Score <span id="sc">0</span></div>
<div class="ctl"><button class="btn" id="l">◀</button><button class="btn" id="r">▶</button></div>
<div class="ctl2"><button class="btn" id="j">▲</button></div>
<script>
const c = document.getElementById('c'), ctx = c.getContext('2d');
let paused = false;
window.__GAME_SET_PAUSED__ = (p) => { paused = Boolean(p); };
window.__GAME_SET_QUALITY__ = () => {};
function resize() { c.width = innerWidth; c.height = innerHeight; } resize(); addEventListener('resize', resize);
const p = { x: 80, y: 120, vx: 0, vy: 0, onGround: false };
let score = 0;
const keys = { l: false, r: false, j: false };
addEventListener('keydown', (e) => { if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.l = true; if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.r = true; if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') keys.j = true; });
addEventListener('keyup', (e) => { if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.l = false; if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.r = false; if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') keys.j = false; });
['l', 'r', 'j'].forEach((id) => { const el = document.getElementById(id); el.onpointerdown = (e) => { e.preventDefault(); keys[id] = true; }; el.onpointerup = el.onpointerleave = () => { keys[id] = false; }; });
const coins = Array.from({ length: 8 }, (_, i) => ({ x: 180 + i * 110, y: 200 + (i % 2) * -60, got: false }));
function loop() {
  requestAnimationFrame(loop);
  if (paused) return;
  const H = c.height, W = c.width;
  const floorY = H - 70;
  p.vx = ((keys.r ? 1 : 0) - (keys.l ? 1 : 0)) * 5.2;
  if (keys.j && p.onGround) { p.vy = -12.5; p.onGround = false; }
  p.vy += 0.55; p.x += p.vx; p.y += p.vy;
  if (p.y >= floorY - 34) { p.y = floorY - 34; p.vy = 0; p.onGround = true; }
  p.x = Math.max(0, Math.min(W - 34, p.x));
  ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#1e293b'; ctx.fillRect(0, floorY, W, 70);
  ctx.fillStyle = '#38bdf8'; ctx.fillRect(p.x, p.y, 34, 34);
  coins.forEach((cn) => {
    const cx = cn.x % Math.max(300, W - 40);
    if (!cn.got && Math.hypot(p.x + 17 - cx, p.y + 17 - (floorY - 120)) < 28) { cn.got = true; score += 100; document.getElementById('sc').textContent = score; setTimeout(() => { cn.got = false; }, 1600); }
    if (!cn.got) { ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(cx, floorY - 120, 11, 0, Math.PI * 2); ctx.fill(); }
  });
}
loop();
</script>
</body>
</html>`,
  };
}

function createUnitySolaraFiles(projectName: string): Record<string, string> {
  return {
    "ProjectSettings/ProjectVersion.txt": "m_EditorVersion: 2022.3.42f1\nm_EditorVersionWithRevision: 2022.3.42f1\n",
    "Assets/Scripts/PlayerController.cs": `using UnityEngine;

[RequireComponent(typeof(CharacterController))]
public class PlayerController : MonoBehaviour
{
    public float moveSpeed = 7.5f;
    public float jumpHeight = 2.0f;
    public float gravity = -19.6f;

    private CharacterController _controller;
    private Vector3 _velocity;

    void Awake()
    {
        _controller = GetComponent<CharacterController>();
    }

    void Update()
    {
        float h = Input.GetAxis("Horizontal");
        float v = Input.GetAxis("Vertical");
        Vector3 move = transform.right * h + transform.forward * v;
        _controller.Move(move * moveSpeed * Time.deltaTime);

        if (_controller.isGrounded && _velocity.y < 0) _velocity.y = -2f;
        if (Input.GetButtonDown("Jump") && _controller.isGrounded)
            _velocity.y = Mathf.Sqrt(jumpHeight * -2f * gravity);

        _velocity.y += gravity * Time.deltaTime;
        _controller.Move(_velocity * Time.deltaTime);
    }
}
`,
    "Assets/Scripts/GameManager.cs": `using UnityEngine;

public class GameManager : MonoBehaviour
{
    public static GameManager Instance { get; private set; }
    public int Score { get; private set; }

    void Awake()
    {
        if (Instance == null) Instance = this;
        else Destroy(gameObject);
    }

    public void AddScore(int amount)
    {
        Score += amount;
        Debug.Log($"Score updated: {Score}");
    }
}
`,
    "UNITY_BUILD_GUIDE.md": `# ${projectName} — Unity 2022.3 LTS+ Scaffold\n\n1. Export this project using the **Unity ZIP** option in Game Studio.\n2. Extract and open the folder inside **Unity Hub** (Unity 2022.3 LTS or newer).\n3. Attach \`PlayerController.cs\` to a Capsule with a \`CharacterController\` component.\n4. To build WebGL or Android APK/AAB, install the matching Unity Build Support modules.\n`,
  };
}

function createGodotSolaraFiles(projectName: string): Record<string, string> {
  return {
    "project.godot": `; Generated by Adi Codex Game Studio\nconfig_version=5\n\n[application]\nconfig/name="${projectName.replace(/"/g, "")}"\nrun/main_scene="res://Main.tscn"\nconfig/features=PackedStringArray("4.2", "Mobile")\n`,
    "Main.tscn": `[gd_scene load_steps=2 format=3]\n\n[ext_resource type="Script" path="res://scripts/player.gd" id="1"]\n\n[node name="Main" type="Node3D"]\n\n[node name="Player" type="CharacterBody3D" parent="."]\nscript = ExtResource("1")\n`,
    "scripts/player.gd": `extends CharacterBody3D

@export var move_speed: float = 7.0
@export var jump_velocity: float = 5.2

var gravity: float = ProjectSettings.get_setting("physics/3d/default_gravity")

func _physics_process(delta: float) -> void:
\tif not is_on_floor():
\t\tvelocity.y -= gravity * delta

\tif Input.is_action_just_pressed("ui_accept") and is_on_floor():
\t\tvelocity.y = jump_velocity

\tvar input_dir := Input.get_vector("ui_left", "ui_right", "ui_up", "ui_down")
\tvar direction := (transform.basis * Vector3(input_dir.x, 0, input_dir.y)).normalized()
\tif direction:
\t\tvelocity.x = direction.x * move_speed
\t\tvelocity.z = direction.z * move_speed
\telse:
\t\tvelocity.x = move_toward(velocity.x, 0, move_speed)
\t\tvelocity.z = move_toward(velocity.z, 0, move_speed)

\tmove_and_slide()
`,
    "GODOT_BUILD_GUIDE.md": `# ${projectName} — Godot 4.2+ Scaffold\n\n1. Export this project using the **Godot ZIP** option in Game Studio.\n2. Open Godot 4.2+ and click **Import**, selecting \`project.godot\`.\n3. Press **F5** to run the scene.\n4. To export for **HTML5** or **Android APK/AAB**, install Godot Export Templates via **Editor -> Manage Export Templates**.\n`,
  };
}

export const GAME_TEMPLATES: GameTemplateSpec[] = [
  {
    id: "tpl-metro-drift",
    title: "Metro Drift 3D",
    genre: "3D Open World",
    engine: "threejs",
    description: "GTA-inspired sunset city driving with drift physics, nitro boost, minimap, checkpoints, and mobile touch controls.",
    coverImage: openWorldCover,
    accentFrom: "#f97316",
    accentTo: "#7c3aed",
    recommendedQuality: "medium",
    controlsHint: "WASD / Arrows to drive · Shift for Nitro · R to reset.",
    entryFile: "index.html",
    createFiles: createMetroDriftFiles,
  },
  {
    id: "tpl-apex-horizon",
    title: "Apex Horizon Racing",
    genre: "3D Racing",
    engine: "babylonjs",
    description: "Neon twilight circuit racer built on Babylon.js with chase camera, lap counter, fog atmosphere, and touch steering.",
    coverImage: racingCover,
    accentFrom: "#ef4444",
    accentTo: "#2563eb",
    recommendedQuality: "medium",
    controlsHint: "WASD / Arrows or on-screen buttons to race around the circuit.",
    entryFile: "index.html",
    createFiles: createApexHorizonFiles,
  },
  {
    id: "tpl-voxel-craft",
    title: "Voxel Craft Sandbox",
    genre: "Voxel Sandbox",
    engine: "threejs",
    description: "Minecraft-inspired 3D block-building sandbox with palette switching, place/mine modes, and touch orbit camera.",
    coverImage: voxelCover,
    accentFrom: "#22c55e",
    accentTo: "#0284c7",
    recommendedQuality: "medium",
    controlsHint: "Drag to orbit · Tap/Click to place or mine blocks.",
    entryFile: "index.html",
    createFiles: createVoxelCraftFiles,
  },
  {
    id: "tpl-striker-football",
    title: "Striker Football 3D",
    genre: "3D Sports",
    engine: "threejs",
    description: "Night stadium 3D soccer match with floodlights, AI goalkeeper, kick physics, and responsive mobile controls.",
    coverImage: footballCover,
    accentFrom: "#10b981",
    accentTo: "#1e3a8a",
    recommendedQuality: "medium",
    controlsHint: "WASD / Arrows to run · Space / KICK to shoot.",
    entryFile: "index.html",
    createFiles: createFootballFiles,
  },
  {
    id: "tpl-skybound-dash",
    title: "Skybound Dash 2D",
    genre: "2D Platformer",
    engine: "html5-canvas",
    description: "Ultra-fast zero-dependency HTML5 2D platformer tuned for steady 60 FPS on mobile devices.",
    accentFrom: "#0ea5e9",
    accentTo: "#6366f1",
    recommendedQuality: "high",
    controlsHint: "Arrows / A & D to move · Space / Up to jump.",
    entryFile: "index.html",
    createFiles: createSkyboundDashFiles,
  },
  {
    id: "tpl-unity-solara",
    title: "Unity 3D Starter",
    genre: "Action Adventure",
    engine: "unity",
    description: "Unity 2022.3 LTS+ C# starter scaffold with PlayerController, GameManager, and WebGL/Android build guide.",
    accentFrom: "#334155",
    accentTo: "#0f172a",
    recommendedQuality: "high",
    controlsHint: "Export Unity ZIP and open in Unity Hub.",
    entryFile: "Assets/Scripts/PlayerController.cs",
    createFiles: (name) => createUnitySolaraFiles(name),
  },
  {
    id: "tpl-godot-solara",
    title: "Godot 4 Mobile Starter",
    genre: "Action Adventure",
    engine: "godot",
    description: "Valid Godot 4.2+ project with project.godot, Main.tscn scene, GDScript character controller & export guide.",
    accentFrom: "#0284c7",
    accentTo: "#1e293b",
    recommendedQuality: "high",
    controlsHint: "Export Godot ZIP and import project.godot in Godot 4.2+.",
    entryFile: "project.godot",
    createFiles: (name) => createGodotSolaraFiles(name),
  },
];
