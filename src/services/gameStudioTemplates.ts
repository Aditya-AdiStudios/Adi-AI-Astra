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
  const title = escHtml(projectName || "Metro Drift Ultra 3D");
  return {
    "index.html": `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>${title}</title>
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.172.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.172.0/examples/jsm/"
  }
}
</script>
<style>
  *{box-sizing:border-box;margin:0;padding:0;-webkit-tap-highlight-color:transparent;user-select:none}
  html,body{width:100%;height:100%;overflow:hidden;background:#0e1726;font-family:system-ui,-apple-system,sans-serif;color:#fff;touch-action:none}
  canvas#game{display:block;width:100%;height:100%}
  .hud{position:fixed;inset:0;pointer-events:none;z-index:10}
  .top-left{position:absolute;top:14px;left:14px;background:rgba(10,16,30,.76);border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:8px 12px}
  .title{font-weight:700;font-size:13px}
  .sub{font-size:11px;color:#cbd5e1;margin-top:2px;font-variant-numeric:tabular-nums}
  .mode-tag{margin-top:4px;font-size:10px;color:#fbbf24;font-weight:600}
  .speed-card{position:absolute;bottom:16px;right:16px;text-align:right;background:rgba(10,16,30,.76);border:1px solid rgba(255,255,255,.16);border-radius:14px;padding:10px 14px;min-width:110px}
  .speed{font-size:28px;font-weight:800;line-height:1;font-variant-numeric:tabular-nums;color:#f8fafc}
  .unit{font-size:10px;color:#94a3b8;letter-spacing:.08em}
  .nitro-bar{margin-top:6px;height:5px;border-radius:99px;background:rgba(255,255,255,.16);overflow:hidden}
  .nitro-fill{height:100%;width:100%;background:linear-gradient(90deg,#f59e0b,#ef4444)}
  .minimap{position:absolute;top:14px;right:14px;width:96px;height:96px;border-radius:12px;background:rgba(10,16,30,.78);border:1px solid rgba(255,255,255,.18)}
  .controls{position:fixed;bottom:16px;left:16px;display:flex;gap:8px;pointer-events:auto;z-index:12;flex-wrap:wrap;max-width:260px}
  .btn{width:46px;height:46px;border-radius:12px;border:1px solid rgba(255,255,255,.24);background:rgba(15,23,42,.74);color:#fff;font-size:15px;font-weight:700;cursor:pointer}
  .btn:active,.btn.active{background:#f59e0b;color:#090d16}
  .btn.wide{width:auto;padding:0 12px;font-size:11px;letter-spacing:.03em}
  .btn.nitro{background:rgba(220,38,38,.72)}
  .btn.action{background:rgba(37,99,235,.78)}
  .prompt{position:fixed;bottom:76px;left:50%;transform:translateX(-50%);background:rgba(10,16,30,.84);border:1px solid rgba(251,191,36,.5);color:#fde68a;font-size:12px;font-weight:600;padding:6px 14px;border-radius:10px;display:none;z-index:14}
  .hint{position:fixed;bottom:14px;left:50%;transform:translateX(-50%);font-size:11px;color:rgba(241,245,249,.78);background:rgba(10,16,30,.6);padding:5px 10px;border-radius:8px;white-space:nowrap;z-index:11}
  @media(max-width:760px){.hint{display:none}.minimap{width:76px;height:76px}}
</style>
</head>
<body>
<canvas id="game"></canvas>
<div class="hud">
  <div class="top-left">
    <div class="title">${title}</div>
    <div class="sub">ADI ULTRA 3D · Score <span id="score">0</span> · <span id="tier">${quality.toUpperCase()}</span></div>
    <div class="mode-tag" id="modeTag">Driving Sports GT</div>
  </div>
  <canvas class="minimap" id="mm" width="96" height="96"></canvas>
  <div class="speed-card">
    <div class="speed" id="spd">0</div>
    <div class="unit" id="spdUnit">KM/H</div>
    <div class="nitro-bar"><div class="nitro-fill" id="nfill"></div></div>
  </div>
</div>
<div class="prompt" id="prompt">Press E or tap ENTER to drive Sports GT</div>
<div class="controls">
  <button class="btn" id="btnL" aria-label="Left">◀</button>
  <button class="btn" id="btnR" aria-label="Right">▶</button>
  <button class="btn" id="btnU" aria-label="Forward">▲</button>
  <button class="btn" id="btnD" aria-label="Reverse">▼</button>
  <button class="btn wide nitro" id="btnN">NITRO</button>
  <button class="btn wide action" id="btnE">EXIT</button>
</div>
<div class="hint">WASD / Arrows move · Shift Nitro / Run · Space Jump / Brake · E Enter/Exit Car · R Reset</div>
<script type="module">
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";

const reportLoad = (pct, label) => { if (window.__GAME_LOADING__) window.__GAME_LOADING__(pct, label); };
const reportAsset = (entry) => { if (window.__GAME_REPORT_ASSET__) window.__GAME_REPORT_ASSET__(entry); };
reportLoad(10, "Initializing WebGL2 renderer...");

function normalizeTier(raw) {
  const s = String(raw || "").toLowerCase();
  if (s === "low" || s === "performance") return "performance";
  if (s === "medium" || s === "balanced") return "balanced";
  if (s === "ultra") return "ultra";
  return "high";
}

const TIERS = {
  performance: { dpr: 1.0, shadows: false, shadowSize: 0, bloom: false, aniso: 1, fogFar: 175, radius: 1 },
  balanced: { dpr: 1.4, shadows: true, shadowSize: 1024, bloom: false, aniso: 4, fogFar: 240, radius: 2 },
  high: { dpr: 1.85, shadows: true, shadowSize: 2048, bloom: false, aniso: 8, fogFar: 320, radius: 2 },
  ultra: { dpr: 2.0, shadows: true, shadowSize: 2048, bloom: true, aniso: 16, fogFar: 410, radius: 3 }
};

let currentTier = normalizeTier("${quality}");
let paused = false;
const canvas = document.getElementById("game");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: currentTier !== "performance", powerPreference: "high-performance" });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.setSize(innerWidth, innerHeight);

let rendererName = "WebGL";
let isSoftwareGl = false;
try {
  const gl = renderer.getContext();
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  rendererName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  isSoftwareGl = /swiftshader|llvmpipe|software|subzero/i.test(rendererName);
} catch {}

reportLoad(28, "Building IBL environment & sunset sky...");
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xd8a384, 55, TIERS[currentTier].fogFar);

const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
scene.environment = envRT.texture;
reportAsset({
  id: "ibl-room", name: "Procedural IBL RoomEnvironment", path: "procedural://ibl/room-environment",
  type: "environment", source: "procedural", license: "CC0 / Generated", sizeBytes: 0, status: "loaded"
});

const skyGeo = new THREE.SphereGeometry(520, 24, 16);
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    topColor: { value: new THREE.Color(0x1f3566) },
    midColor: { value: new THREE.Color(0xd96f52) },
    bottomColor: { value: new THREE.Color(0xf6be8a) }
  },
  vertexShader: "varying vec3 vW; void main(){ vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }",
  fragmentShader: "uniform vec3 topColor; uniform vec3 midColor; uniform vec3 bottomColor; varying vec3 vW; void main(){ float h = normalize(vW).y; vec3 c = mix(bottomColor, midColor, smoothstep(-0.08, 0.22, h)); c = mix(c, topColor, smoothstep(0.18, 0.72, h)); gl_FragColor = vec4(c, 1.0); }"
});
scene.add(new THREE.Mesh(skyGeo, skyMat));

const hemi = new THREE.HemisphereLight(0xffdfb8, 0x2a3142, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffe1b8, 2.2);
sun.position.set(70, 95, 55);
sun.castShadow = true;
sun.shadow.camera.left = -80; sun.shadow.camera.right = 80;
sun.shadow.camera.top = 80; sun.shadow.camera.bottom = -80;
sun.shadow.camera.near = 10; sun.shadow.camera.far = 260;
sun.shadow.bias = -0.0006;
scene.add(sun);

const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.2, 620);

let composer = null;
function configureComposer() {
  const wantBloom = TIERS[currentTier].bloom && !isSoftwareGl;
  if (wantBloom && !composer) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.22, 0.5, 0.88));
  } else if (!wantBloom) {
    composer = null;
  }
}

reportLoad(45, "Generating procedural PBR textures...");
const maxAniso = Math.min(renderer.capabilities.getMaxAnisotropy(), TIERS[currentTier].aniso);
function makeTex(w, h, draw, repeatX = 1, repeatY = 1) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeatX, repeatY);
  t.anisotropy = maxAniso;
  return t;
}

const roadTex = makeTex(512, 512, (x, w, h) => {
  x.fillStyle = "#262b35"; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 4000; i++) {
    const v = 32 + Math.floor(Math.random() * 24);
    x.fillStyle = "rgb(" + v + "," + v + "," + (v + 6) + ")";
    x.fillRect(Math.random() * w, Math.random() * h, 2, 2);
  }
  x.fillStyle = "rgba(255,212,92,0.88)"; x.fillRect(w/2 - 5, 0, 10, h);
  x.fillStyle = "rgba(255,255,255,0.65)"; x.fillRect(14, 0, 6, h); x.fillRect(w - 20, 0, 6, h);
}, 1, 1);

const sidewalkTex = makeTex(256, 256, (x, w, h) => {
  x.fillStyle = "#8a919e"; x.fillRect(0, 0, w, h);
  x.strokeStyle = "rgba(40,48,60,0.4)"; x.lineWidth = 3;
  for (let p = 0; p <= w; p += 64) { x.beginPath(); x.moveTo(p,0); x.lineTo(p,h); x.stroke(); x.beginPath(); x.moveTo(0,p); x.lineTo(w,p); x.stroke(); }
}, 3, 3);

const facadeTex = [0, 1, 2].map((variant) => makeTex(256, 512, (x, w, h) => {
  const baseColors = ["#2c3647", "#3d3a45", "#2d3b42"];
  x.fillStyle = baseColors[variant]; x.fillRect(0, 0, w, h);
  for (let r = 0; r < 14; r++) {
    for (let c = 0; c < 6; c++) {
      const lit = (r * 7 + c * 3 + variant) % 4 === 0;
      const warm = (r + c + variant) % 2 === 0;
      x.fillStyle = lit ? (warm ? "#ffd79a" : "#9ad8ff") : "#161d29";
      x.fillRect(14 + c * 39, 14 + r * 35, 25, 22);
    }
  }
}, 1, 1));

reportAsset({
  id: "pbr-city-textures", name: "Procedural PBR City Texture Set", path: "procedural://textures/pbr-city-set",
  type: "texture", source: "procedural", license: "CC0 / Generated", sizeBytes: 0, status: "loaded"
});

const baseGround = new THREE.Mesh(
  new THREE.PlaneGeometry(1400, 1400),
  new THREE.MeshStandardMaterial({ color: 0x1f2530, roughness: 0.94, metalness: 0.04 })
);
baseGround.rotation.x = -Math.PI / 2;
baseGround.position.y = -0.05;
baseGround.receiveShadow = true;
scene.add(baseGround);

reportLoad(62, "Streaming city blocks & instanced props...");
const CHUNK_SIZE = 54;
const ROAD_W = 14;
const chunkMap = new Map();
const colliders = [];

const roadMat = new THREE.MeshStandardMaterial({ map: roadTex, roughness: 0.86, metalness: 0.05 });
const sidewalkMat = new THREE.MeshStandardMaterial({ map: sidewalkTex, roughness: 0.92, metalness: 0.04 });
const roofMat = new THREE.MeshStandardMaterial({ color: 0x3b4250, roughness: 0.85 });
const poleMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.72, roughness: 0.35 });
const lampGlowMat = new THREE.MeshStandardMaterial({ color: 0xffe4a8, emissive: 0xffc86b, emissiveIntensity: 1.8 });
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4f35, roughness: 0.92 });
const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f8f4e, roughness: 0.78 });
const signMat = new THREE.MeshStandardMaterial({ color: 0xd9383a, roughness: 0.5 });
const buildingMats = facadeTex.map((t) => new THREE.MeshStandardMaterial({ map: t, roughness: 0.42, metalness: 0.25 }));

const sharedGeo = {
  roadNS: new THREE.PlaneGeometry(ROAD_W, CHUNK_SIZE),
  roadEW: new THREE.PlaneGeometry(ROAD_W, CHUNK_SIZE),
  sidewalk: new THREE.BoxGeometry(CHUNK_SIZE - ROAD_W, 0.24, CHUNK_SIZE - ROAD_W),
  pole: new THREE.CylinderGeometry(0.11, 0.14, 6.2, 6),
  lamp: new THREE.SphereGeometry(0.28, 6, 6),
  trunk: new THREE.CylinderGeometry(0.2, 0.34, 6.4, 6),
  frond: new THREE.ConeGeometry(2.1, 1.3, 6),
  signPost: new THREE.CylinderGeometry(0.06, 0.06, 2.8, 5),
  signPlate: new THREE.OctahedronGeometry(0.42, 0)
};

function chunkHash(cx, cz) {
  let n = Math.imul(cx, 374761393) + Math.imul(cz, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function buildChunk(cx, cz) {
  const key = cx + "," + cz;
  if (chunkMap.has(key)) return;
  const g = new THREE.Group();
  const ox = cx * CHUNK_SIZE;
  const oz = cz * CHUNK_SIZE;
  g.position.set(ox, 0, oz);

  const roadA = new THREE.Mesh(sharedGeo.roadNS, roadMat);
  roadA.rotation.x = -Math.PI / 2;
  roadA.position.set(CHUNK_SIZE / 2 - ROAD_W / 2, 0.02, 0);
  roadA.receiveShadow = true;
  g.add(roadA);

  const roadB = new THREE.Mesh(sharedGeo.roadEW, roadMat);
  roadB.rotation.x = -Math.PI / 2;
  roadB.rotation.z = Math.PI / 2;
  roadB.position.set(0, 0.03, CHUNK_SIZE / 2 - ROAD_W / 2);
  roadB.receiveShadow = true;
  g.add(roadB);

  const sw = new THREE.Mesh(sharedGeo.sidewalk, sidewalkMat);
  sw.position.set(-ROAD_W / 2, 0.12, -ROAD_W / 2);
  sw.receiveShadow = true;
  g.add(sw);

  const hSeed = chunkHash(cx, cz);
  const bxBase = -ROAD_W / 2;
  const bzBase = -ROAD_W / 2;

  const isPark = hSeed < 0.14 && !(cx === 0 && cz === 0);
  if (!isPark) {
    const bw = 13 + hSeed * 8;
    const bd = 13 + ((hSeed * 7) % 1) * 7;
    const bh = 16 + ((hSeed * 19) % 1) * 34;
    const bMat = buildingMats[Math.abs(cx * 3 + cz) % buildingMats.length];
    const bMesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), bMat);
    bMesh.position.set(bxBase, bh / 2 + 0.24, bzBase);
    bMesh.castShadow = true;
    bMesh.receiveShadow = true;
    g.add(bMesh);

    const cap = new THREE.Mesh(new THREE.BoxGeometry(bw * 0.62, 2.4, bd * 0.62), roofMat);
    cap.position.set(bxBase, bh + 1.44, bzBase);
    g.add(cap);
    colliders.push({ key, minX: ox + bxBase - bw/2, maxX: ox + bxBase + bw/2, minZ: oz + bzBase - bd/2, maxZ: oz + bzBase + bd/2 });
  }

  const palmCount = isPark ? 5 : 2;
  const trunks = new THREE.InstancedMesh(sharedGeo.trunk, trunkMat, palmCount);
  const fronds = new THREE.InstancedMesh(sharedGeo.frond, leafMat, palmCount);
  const m = new THREE.Matrix4();
  for (let i = 0; i < palmCount; i++) {
    const px = -20 + i * 7 + (i % 2 === 0 ? -2 : 2);
    const pz = i % 2 === 0 ? 11.5 : -20.5;
    m.makeTranslation(px, 3.2, pz);
    trunks.setMatrixAt(i, m);
    m.makeTranslation(px, 6.7, pz);
    fronds.setMatrixAt(i, m);
  }
  trunks.castShadow = true; fronds.castShadow = true;
  g.add(trunks, fronds);

  const corners = [[10.5, 10.5], [-19.5, 10.5]];
  for (const [lx, lz] of corners) {
    const pole = new THREE.Mesh(sharedGeo.pole, poleMat);
    pole.position.set(lx, 3.1, lz);
    const lamp = new THREE.Mesh(sharedGeo.lamp, lampGlowMat);
    lamp.position.set(lx, 6.3, lz);
    g.add(pole, lamp);
  }
  if ((Math.abs(cx + cz) % 2) === 0) {
    const sp = new THREE.Mesh(sharedGeo.signPost, poleMat);
    sp.position.set(11, 1.4, -18);
    const sg = new THREE.Mesh(sharedGeo.signPlate, signMat);
    sg.position.set(11, 2.9, -18);
    g.add(sp, sg);
  }

  scene.add(g);
  chunkMap.set(key, g);
}

function updateChunks(px, pz) {
  const ccx = Math.round(px / CHUNK_SIZE);
  const ccz = Math.round(pz / CHUNK_SIZE);
  const rad = TIERS[currentTier].radius;
  const keep = new Set();
  for (let dx = -rad; dx <= rad; dx++) {
    for (let dz = -rad; dz <= rad; dz++) {
      const k = (ccx + dx) + "," + (ccz + dz);
      keep.add(k);
      buildChunk(ccx + dx, ccz + dz);
    }
  }
  for (const [k, grp] of chunkMap.entries()) {
    if (!keep.has(k)) {
      scene.remove(grp);
      chunkMap.delete(k);
      for (let i = colliders.length - 1; i >= 0; i--) {
        if (colliders[i].key === k) colliders.splice(i, 1);
      }
    }
  }
}

reportLoad(78, "Assembling multi-part Sports GT & character rig...");

const car = new THREE.Group();
const carBodyGroup = new THREE.Group();
car.add(carBodyGroup);

const paintMat = new THREE.MeshPhysicalMaterial({ color: 0xf97316, metalness: 0.65, roughness: 0.22, clearcoat: 0.9, clearcoatRoughness: 0.14 });
const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x111827, metalness: 0.3, roughness: 0.08, transmission: 0.2 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.5, metalness: 0.4 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0xe5e7eb, metalness: 0.9, roughness: 0.2 });
const headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3c4, emissiveIntensity: 2.2 });
const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xef4444, emissiveIntensity: 2.0 });

const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.58, 4.6), paintMat);
chassis.position.y = 0.62; chassis.castShadow = true;
const hood = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.22, 1.55), paintMat);
hood.position.set(0, 0.92, 1.25); hood.rotation.x = 0.08;
const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.56, 2.05), glassMat);
cabin.position.set(0, 1.18, -0.2); cabin.castShadow = true;
const roof = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.1, 1.55), paintMat);
roof.position.set(0, 1.48, -0.22);
const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.1, 0.36), trimMat);
spoiler.position.set(0, 1.18, -2.18);
const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.24, 0.3), trimMat);
diffuser.position.set(0, 0.42, -2.28);
const headL = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.16, 0.12), headMat);
headL.position.set(-0.68, 0.72, 2.31);
const headR = headL.clone(); headR.position.x = 0.68;
const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.16, 0.12), tailMat);
tailL.position.set(-0.66, 0.74, -2.31);
const tailR = tailL.clone(); tailR.position.x = 0.66;
const mirL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.16), paintMat);
mirL.position.set(-1.05, 1.05, 0.55);
const mirR = mirL.clone(); mirR.position.x = 1.05;
carBodyGroup.add(chassis, hood, cabin, roof, spoiler, diffuser, headL, headR, tailL, tailR, mirL, mirR);

const wheels = [];
const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.32, 16);
wheelGeo.rotateZ(Math.PI / 2);
const rimGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.34, 10);
rimGeo.rotateZ(Math.PI / 2);
[[-1.08, 0.42, 1.42], [1.08, 0.42, 1.42], [-1.08, 0.42, -1.42], [1.08, 0.42, -1.42]].forEach(([wx, wy, wz]) => {
  const wg = new THREE.Group();
  wg.position.set(wx, wy, wz);
  wg.add(new THREE.Mesh(wheelGeo, trimMat), new THREE.Mesh(rimGeo, rimMat));
  car.add(wg);
  wheels.push(wg);
});
car.position.set(20, 0, 20);
scene.add(car);

reportAsset({
  id: "vehicle-sports-gt", name: "Multi-Part Sports GT Vehicle", path: "procedural://models/sports-car",
  type: "vehicle", source: "procedural", license: "CC0 / Generated", sizeBytes: 0, status: "loaded"
});

const player = new THREE.Group();
const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.72 });
const jacketMat = new THREE.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.65 });
const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.72, 0.32), jacketMat);
torso.position.y = 1.2; torso.castShadow = true;
const head = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.38, 0.38), skinMat);
head.position.y = 1.78; head.castShadow = true;
const armL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.62, 0.18), jacketMat);
armL.position.set(-0.39, 1.18, 0);
const armR = armL.clone(); armR.position.x = 0.39;
const legL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.78, 0.22), pantsMat);
legL.position.set(-0.15, 0.42, 0);
const legR = legL.clone(); legR.position.x = 0.15;
player.add(torso, head, armL, armR, legL, legR);
player.visible = false;
scene.add(player);

reportAsset({
  id: "char-rig", name: "Articulated 3D Character Rig", path: "procedural://models/character-rig",
  type: "model", source: "procedural", license: "CC0 / Generated", sizeBytes: 0, status: "loaded"
});

const cpMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 1.5, transparent: true, opacity: 0.8 });
const checkpoint = new THREE.Mesh(new THREE.TorusGeometry(2.8, 0.22, 10, 24), cpMat);
checkpoint.position.set(20, 3.0, -34);
scene.add(checkpoint);

let inCar = true, score = 0, nitro = 100;
let carSpeed = 0, carHeading = Math.PI, carSteer = 0;
let pHeading = Math.PI, pVelY = 0, pOnGround = true, walkTime = 0;
const keys = { l: false, r: false, u: false, d: false, n: false, j: false };

function toggleVehicle() {
  if (inCar) {
    inCar = false;
    player.visible = true;
    player.position.set(car.position.x - Math.cos(carHeading) * 2.6, 0, car.position.z + Math.sin(carHeading) * 2.6);
    pHeading = carHeading;
    document.getElementById("btnE").textContent = "ENTER";
    document.getElementById("modeTag").textContent = "On Foot · Exploring";
    document.getElementById("spdUnit").textContent = "M/S";
  } else if (player.position.distanceTo(car.position) < 6.0) {
    inCar = true;
    player.visible = false;
    document.getElementById("btnE").textContent = "EXIT";
    document.getElementById("modeTag").textContent = "Driving Sports GT";
    document.getElementById("spdUnit").textContent = "KM/H";
  }
}

addEventListener("keydown", (e) => {
  if (e.code === "ArrowLeft" || e.code === "KeyA") keys.l = true;
  if (e.code === "ArrowRight" || e.code === "KeyD") keys.r = true;
  if (e.code === "ArrowUp" || e.code === "KeyW") keys.u = true;
  if (e.code === "ArrowDown" || e.code === "KeyS") keys.d = true;
  if (e.code === "ShiftLeft" || e.code === "ShiftRight") keys.n = true;
  if (e.code === "Space") keys.j = true;
  if (e.code === "KeyE") toggleVehicle();
  if (e.code === "KeyR") { car.position.set(20, 0, 20); carSpeed = 0; carHeading = Math.PI; }
});
addEventListener("keyup", (e) => {
  if (e.code === "ArrowLeft" || e.code === "KeyA") keys.l = false;
  if (e.code === "ArrowRight" || e.code === "KeyD") keys.r = false;
  if (e.code === "ArrowUp" || e.code === "KeyW") keys.u = false;
  if (e.code === "ArrowDown" || e.code === "KeyS") keys.d = false;
  if (e.code === "ShiftLeft" || e.code === "ShiftRight") keys.n = false;
  if (e.code === "Space") keys.j = false;
});
const bindBtn = (id, key) => {
  const el = document.getElementById(id);
  el.onpointerdown = (e) => { e.preventDefault(); keys[key] = true; };
  el.onpointerup = el.onpointerleave = el.onpointercancel = () => { keys[key] = false; };
};
bindBtn("btnL", "l"); bindBtn("btnR", "r"); bindBtn("btnU", "u"); bindBtn("btnD", "d"); bindBtn("btnN", "n");
document.getElementById("btnE").onclick = toggleVehicle;

function applyQuality(raw) {
  currentTier = normalizeTier(raw);
  const cfg = TIERS[currentTier];
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, cfg.dpr));
  renderer.shadowMap.enabled = cfg.shadows;
  sun.castShadow = cfg.shadows;
  if (cfg.shadows && cfg.shadowSize > 0) {
    sun.shadow.mapSize.set(cfg.shadowSize, cfg.shadowSize);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  scene.fog.far = cfg.fogFar;
  configureComposer();
  document.getElementById("tier").textContent = currentTier.toUpperCase();
  const focus = inCar ? car.position : player.position;
  updateChunks(focus.x, focus.z);
}
window.__GAME_SET_QUALITY__ = applyQuality;
window.__GAME_SET_PAUSED__ = (p) => { paused = Boolean(p); };
window.__GAME_DEBUG__ = { webgl: true, hasControls: true, hasTouchControls: true, cameraReady: true, renderer: rendererName };

applyQuality(currentTier);
updateChunks(car.position.x, car.position.z);

const tmpTarget = new THREE.Vector3();
const tmpCamPos = new THREE.Vector3();
const mmCtx = document.getElementById("mm").getContext("2d");

let lastT = performance.now();
function hitsBuilding(x, z, r) {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) return true;
  }
  return false;
}

function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min((now - lastT) / 1000, 0.05);
  lastT = now;

  if (!paused) {
    const focus = inCar ? car.position : player.position;
    if (inCar) {
      const accel = keys.u ? 32 : keys.d ? -26 : 0;
      const boost = keys.n && nitro > 2 && keys.u ? 1.55 : 1.0;
      if (boost > 1) nitro = Math.max(0, nitro - 30 * dt); else nitro = Math.min(100, nitro + 14 * dt);
      carSpeed += accel * boost * dt;
      if (!keys.u && !keys.d) carSpeed *= Math.pow(0.28, dt);
      if (keys.j) carSpeed *= Math.pow(0.08, dt);
      carSpeed = Math.max(-18, Math.min(48 * boost, carSpeed));
      const steerTarget = (keys.l ? 1 : 0) - (keys.r ? 1 : 0);
      carSteer += (steerTarget - carSteer) * Math.min(1, dt * 8);
      if (Math.abs(carSpeed) > 0.35) {
        carHeading += carSteer * 2.1 * dt * Math.sign(carSpeed);
      }
      const nx = car.position.x + Math.sin(carHeading) * carSpeed * dt;
      const nz = car.position.z + Math.cos(carHeading) * carSpeed * dt;
      if (!hitsBuilding(nx, car.position.z, 1.8)) car.position.x = nx; else carSpeed *= -0.35;
      if (!hitsBuilding(car.position.x, nz, 1.8)) car.position.z = nz; else carSpeed *= -0.35;
      car.rotation.y = carHeading;
      carBodyGroup.rotation.z = THREE.MathUtils.lerp(carBodyGroup.rotation.z, -carSteer * Math.min(1, Math.abs(carSpeed) / 30) * 0.07, dt * 8);
      carBodyGroup.rotation.x = THREE.MathUtils.lerp(carBodyGroup.rotation.x, accel * -0.0018, dt * 6);
      for (let i = 0; i < 4; i++) wheels[i].rotation.x += carSpeed * dt * 2.2;
      document.getElementById("spd").textContent = String(Math.round(Math.abs(carSpeed) * 3.6));
      document.getElementById("prompt").style.display = "none";
    } else {
      const moveX = (keys.r ? 1 : 0) - (keys.l ? 1 : 0);
      const moveF = (keys.u ? 1 : 0) - (keys.d ? 1 : 0);
      const spd = keys.n ? 11.5 : 6.2;
      pHeading -= moveX * 2.6 * dt;
      const nx = player.position.x + Math.sin(pHeading) * moveF * spd * dt;
      const nz = player.position.z + Math.cos(pHeading) * moveF * spd * dt;
      if (!hitsBuilding(nx, player.position.z, 0.45)) player.position.x = nx;
      if (!hitsBuilding(player.position.x, nz, 0.45)) player.position.z = nz;
      if (keys.j && pOnGround) { pVelY = 7.4; pOnGround = false; }
      pVelY -= 19.6 * dt;
      player.position.y += pVelY * dt;
      if (player.position.y <= 0) { player.position.y = 0; pVelY = 0; pOnGround = true; }
      player.rotation.y = pHeading;
      const moving = Math.abs(moveF) > 0.05;
      walkTime += dt * (moving ? (keys.n ? 13 : 8) : 2);
      const swing = moving ? Math.sin(walkTime) * 0.55 : Math.sin(walkTime) * 0.06;
      legL.rotation.x = swing; legR.rotation.x = -swing;
      armL.rotation.x = -swing * 0.85; armR.rotation.x = swing * 0.85;
      document.getElementById("spd").textContent = String(moving ? Math.round(spd) : 0);
      document.getElementById("prompt").style.display = player.position.distanceTo(car.position) < 6 ? "block" : "none";
    }

    checkpoint.rotation.y += dt * 1.4;
    if (focus.distanceTo(checkpoint.position) < 5.5) {
      score += 100;
      document.getElementById("score").textContent = String(score);
      const ang = Math.random() * Math.PI * 2;
      checkpoint.position.set(
        Math.round((focus.x + Math.cos(ang) * 70) / CHUNK_SIZE) * CHUNK_SIZE + 20,
        3.0,
        Math.round((focus.z + Math.sin(ang) * 70) / CHUNK_SIZE) * CHUNK_SIZE + 20
      );
    }

    updateChunks(focus.x, focus.z);
    sun.position.set(focus.x + 70, 95, focus.z + 55);
    sun.target.position.set(focus.x, 0, focus.z);
    sun.target.updateMatrixWorld();

    const h = inCar ? carHeading : pHeading;
    const dist = inCar ? 10.5 : 5.8;
    const ht = inCar ? 4.4 : 2.9;
    tmpCamPos.set(focus.x - Math.sin(h) * dist, focus.y + ht, focus.z - Math.cos(h) * dist);
    camera.position.lerp(tmpCamPos, 1 - Math.exp(-7 * dt));
    tmpTarget.set(focus.x, focus.y + (inCar ? 1.4 : 1.5), focus.z);
    camera.lookAt(tmpTarget);

    document.getElementById("nfill").style.width = nitro + "%";

    mmCtx.fillStyle = "#0b1220"; mmCtx.fillRect(0, 0, 96, 96);
    mmCtx.fillStyle = "#f59e0b";
    mmCtx.beginPath();
    mmCtx.arc(48 + Math.max(-38, Math.min(38, (checkpoint.position.x - focus.x) * 0.35)),
              48 + Math.max(-38, Math.min(38, (checkpoint.position.z - focus.z) * 0.35)), 4, 0, Math.PI * 2);
    mmCtx.fill();
    mmCtx.fillStyle = "#38bdf8"; mmCtx.fillRect(45, 45, 6, 6);
  }

  if (composer) composer.render();
  else renderer.render(scene, camera);
}

addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  if (composer) composer.setSize(innerWidth, innerHeight);
});

reportLoad(96, "First frame ready");
renderer.render(scene, camera);
if (window.__GAME_MARK_READY__) window.__GAME_MARK_READY__(rendererName + (isSoftwareGl ? " (Software GL)" : ""));
requestAnimationFrame(animate);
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
  .hud{position:fixed;top:14px;left:14px;background:rgba(10,16,32,.78);border:1px solid rgba(255,255,255,.16);border-radius:12px;padding:8px 12px;pointer-events:none}
  .hud b{font-size:13px}.hud div{font-size:11px;color:#cbd5e1;font-variant-numeric:tabular-nums}
  .controls{position:fixed;bottom:16px;left:16px;display:flex;gap:8px}
  .btn{width:48px;height:48px;border-radius:12px;border:1px solid rgba(255,255,255,.22);background:rgba(15,23,42,.74);color:#fff;font-weight:700;cursor:pointer}
  .btn:active{background:#ef4444}
</style>
<script src="https://cdn.babylonjs.com/babylon.js"></script>
</head>
<body>
<canvas id="renderCanvas"></canvas>
<div class="hud"><b>${title}</b><div>Babylon.js PBR · Speed <span id="spd">0</span> km/h · Lap <span id="lap">1</span> · <span id="q">${quality.toUpperCase()}</span></div></div>
<div class="controls">
  <button class="btn" id="l">◀</button><button class="btn" id="r">▶</button><button class="btn" id="g">▲</button><button class="btn" id="b">▼</button>
</div>
<script>
const reportLoad = (pct, label) => { if (window.__GAME_LOADING__) window.__GAME_LOADING__(pct, label); };
reportLoad(20, "Initializing Babylon.js WebGL...");
const canvas = document.getElementById('renderCanvas');
const engine = new BABYLON.Engine(canvas, true, { preserveDrawingBuffer: false });
let paused = false, quality = '${quality}';
const normQ = (q) => q === 'low' || q === 'performance' ? 'performance' : q === 'medium' || q === 'balanced' ? 'balanced' : q === 'ultra' ? 'ultra' : 'high';
window.__GAME_SET_PAUSED__ = (p) => { paused = Boolean(p); };
window.__GAME_SET_QUALITY__ = (q) => {
  quality = normQ(q);
  engine.setHardwareScalingLevel(quality === 'performance' ? 1.5 : quality === 'balanced' ? 1.15 : 1);
  document.getElementById('q').textContent = quality.toUpperCase();
};

const scene = new BABYLON.Scene(engine);
scene.clearColor = new BABYLON.Color4(0.06, 0.08, 0.16, 1);
scene.fogMode = BABYLON.Scene.FOGMODE_EXP2;
scene.fogDensity = 0.0055;
scene.fogColor = new BABYLON.Color3(0.08, 0.11, 0.22);

const hemi = new BABYLON.HemisphericLight('h', new BABYLON.Vector3(0, 1, 0), scene);
hemi.intensity = 1.25;
const dir = new BABYLON.DirectionalLight('d', new BABYLON.Vector3(-0.6, -1, 0.4), scene);
dir.intensity = 1.8;

const ground = BABYLON.MeshBuilder.CreateGround('g', { width: 320, height: 320 }, scene);
const gm = new BABYLON.PBRMaterial('gm', scene);
gm.albedoColor = new BABYLON.Color3(0.11, 0.14, 0.2); gm.roughness = 0.9; gm.metallic = 0.05;
ground.material = gm;

const trackR = 48;
const road = BABYLON.MeshBuilder.CreateTorus('road', { diameter: trackR * 2, thickness: 18, tessellation: 64 }, scene);
road.scaling.y = 0.015; road.position.y = 0.04;
const rm = new BABYLON.PBRMaterial('rm', scene);
rm.albedoColor = new BABYLON.Color3(0.16, 0.18, 0.23); rm.roughness = 0.8; rm.metallic = 0.05;
road.material = rm;

const curbRed = new BABYLON.StandardMaterial('cr', scene); curbRed.emissiveColor = new BABYLON.Color3(0.95, 0.18, 0.22);
const curbCyan = new BABYLON.StandardMaterial('cc', scene); curbCyan.emissiveColor = new BABYLON.Color3(0.14, 0.72, 1);
for (let i = 0; i < 48; i++) {
  const a = (i / 48) * Math.PI * 2;
  const p1 = BABYLON.MeshBuilder.CreateBox('p1_' + i, { width: 0.9, height: 0.35, depth: 2.2 }, scene);
  p1.position.set(Math.cos(a) * (trackR + 9.2), 0.2, Math.sin(a) * (trackR + 9.2));
  p1.rotation.y = -a; p1.material = i % 2 === 0 ? curbRed : curbCyan;
  const p2 = p1.clone('p2_' + i);
  p2.position.set(Math.cos(a) * (trackR - 9.2), 0.2, Math.sin(a) * (trackR - 9.2));
}
const archMat = new BABYLON.PBRMaterial('am', scene);
archMat.albedoColor = new BABYLON.Color3(0.9, 0.93, 0.98); archMat.metallic = 0.6; archMat.roughness = 0.3;
const postL = BABYLON.MeshBuilder.CreateBox('pl', { width: 1.2, height: 10, depth: 1.2 }, scene);
postL.position.set(trackR - 10, 5, 0); postL.material = archMat;
const postR = postL.clone('pr'); postR.position.set(trackR + 10, 5, 0);
const cross = BABYLON.MeshBuilder.CreateBox('crb', { width: 22, height: 1.6, depth: 1.4 }, scene);
cross.position.set(trackR, 10, 0); cross.material = curbCyan;

const car = new BABYLON.TransformNode('carRoot', scene);
car.position.set(trackR, 0, 0);
const bodyMat = new BABYLON.PBRMaterial('bm', scene);
bodyMat.albedoColor = new BABYLON.Color3(0.95, 0.22, 0.24); bodyMat.metallic = 0.7; bodyMat.roughness = 0.22;
const glassMat = new BABYLON.PBRMaterial('glm', scene);
glassMat.albedoColor = new BABYLON.Color3(0.08, 0.12, 0.18); glassMat.metallic = 0.4; glassMat.roughness = 0.08;
const wheelMat = new BABYLON.StandardMaterial('wm', scene); wheelMat.diffuseColor = new BABYLON.Color3(0.12, 0.14, 0.18);
const chassis = BABYLON.MeshBuilder.CreateBox('ch', { width: 2.2, height: 0.62, depth: 4.5 }, scene);
chassis.position.y = 0.62; chassis.material = bodyMat; chassis.parent = car;
const cabin = BABYLON.MeshBuilder.CreateBox('cab', { width: 1.8, height: 0.56, depth: 2.1 }, scene);
cabin.position.set(0, 1.18, -0.25); cabin.material = glassMat; cabin.parent = car;
const wing = BABYLON.MeshBuilder.CreateBox('wg', { width: 2.0, height: 0.12, depth: 0.4 }, scene);
wing.position.set(0, 1.18, -2.1); wing.material = wheelMat; wing.parent = car;
const wheels = [];
[[-1.12,0.4,1.35],[1.12,0.4,1.35],[-1.12,0.4,-1.35],[1.12,0.4,-1.35]].forEach(([x,y,z], idx) => {
  const w = BABYLON.MeshBuilder.CreateCylinder('w' + idx, { diameter: 0.8, height: 0.34 }, scene);
  w.rotation.z = Math.PI / 2; w.position.set(x,y,z); w.material = wheelMat; w.parent = car;
  wheels.push(w);
});

const cam = new BABYLON.FollowCamera('cam', new BABYLON.Vector3(trackR, 8, -14), scene);
cam.radius = 12; cam.heightOffset = 5.2; cam.rotationOffset = 180; cam.cameraAcceleration = 0.08; cam.maxCameraSpeed = 24;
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
window.__GAME_DEBUG__ = { webgl: true, hasControls: true, hasTouchControls: true, cameraReady: true, renderer: 'Babylon.js' };
if (window.__GAME_REPORT_ASSET__) {
  window.__GAME_REPORT_ASSET__({ id: 'babylon-pbr-gt', name: 'Babylon.js PBR GT Car & Circuit', path: 'procedural://babylon/gt-circuit', type: 'vehicle', source: 'procedural', license: 'CC0 / Generated', sizeBytes: 0, status: 'loaded' });
}

engine.runRenderLoop(() => {
  if (!paused) {
    const dt = Math.min(engine.getDeltaTime() / 1000, 0.05);
    if (keys.g) spd += 30 * dt; else if (keys.b) spd -= 32 * dt; else spd *= Math.pow(0.35, dt);
    spd = Math.max(-14, Math.min(48, spd));
    if (Math.abs(spd) > 0.4) heading += ((keys.r ? 1 : 0) - (keys.l ? 1 : 0)) * 2.1 * dt * Math.sign(spd);
    car.rotation.y = heading;
    car.position.x += Math.sin(heading) * spd * dt;
    car.position.z += Math.cos(heading) * spd * dt;
    wheels.forEach((w) => { w.rotation.x += spd * dt * 2.2; });
    if (lastZ < 0 && car.position.z >= 0 && car.position.x > 30) { lap++; document.getElementById('lap').textContent = lap; }
    lastZ = car.position.z;
    document.getElementById('spd').textContent = Math.round(Math.abs(spd) * 4.0);
  }
  scene.render();
});
addEventListener('resize', () => engine.resize());
window.__GAME_SET_QUALITY__(quality);
if (window.__GAME_MARK_READY__) window.__GAME_MARK_READY__('Babylon.js WebGL');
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
    title: "Metro Drift Ultra 3D",
    genre: "3D Open World",
    engine: "threejs",
    graphicsProfile: "adi_ultra_3d",
    description: "ADI ULTRA 3D open-world city with chunk streaming, IBL reflections, articulated character rig, multi-part Sports GT with E/touch entry & exit, and mobile controls.",
    coverImage: openWorldCover,
    accentFrom: "#f97316",
    accentTo: "#7c3aed",
    recommendedQuality: "high",
    controlsHint: "WASD / Arrows move · Shift Nitro/Run · Space Jump/Brake · E Enter/Exit Car · R Reset.",
    entryFile: "index.html",
    createFiles: createMetroDriftFiles,
  },
  {
    id: "tpl-apex-horizon",
    title: "Apex Horizon Racing",
    genre: "3D Racing",
    engine: "babylonjs",
    graphicsProfile: "adi_ultra_3d",
    description: "Neon twilight PBR circuit racer built on Babylon.js with multi-part GT car, curbs, start gantry, chase camera, lap counter, and touch steering.",
    coverImage: racingCover,
    accentFrom: "#ef4444",
    accentTo: "#2563eb",
    recommendedQuality: "balanced",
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
    recommendedQuality: "balanced",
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
    recommendedQuality: "balanced",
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
