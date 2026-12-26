import type { GameAssetManifestEntry, GameEngineId } from "../types/gameStudio";

/**
 * Generates an honest baseline asset manifest describing procedural materials,
 * geometry, and audio synthesis for a game. Never fabricates external .glb URLs.
 */
export function buildBaselineAssetManifest(
  engine: GameEngineId,
  genre: string
): GameAssetManifestEntry[] {
  const is3D = engine === "threejs" || engine === "babylonjs";
  const g = genre.toLowerCase();

  if (!is3D) {
    return [
      {
        id: "proc-2d-atlas",
        name: "Procedural 2D Sprite & Tile Canvas",
        path: "procedural://canvas/sprites",
        type: "texture",
        source: "procedural",
        license: "CC0 / Generated",
        sizeBytes: 0,
        status: "loaded",
        notes: "Generated at runtime via HTML5 Canvas API",
      },
      {
        id: "proc-webaudio-sfx",
        name: "Synthesized Web Audio SFX",
        path: "procedural://audio/synth",
        type: "audio",
        source: "procedural",
        license: "CC0 / Generated",
        sizeBytes: 0,
        status: "loaded",
        notes: "Zero-download Web Audio API oscillator sound effects",
      },
    ];
  }

  const entries: GameAssetManifestEntry[] = [
    {
      id: "proc-env-ibl",
      name: "Procedural IBL Room Environment",
      path: "procedural://lighting/room-environment",
      type: "environment",
      source: "procedural",
      license: "CC0 / Generated",
      sizeBytes: 0,
      status: "loaded",
      notes: "Generated via PMREMGenerator + RoomEnvironment for PBR reflections",
    },
    {
      id: "proc-pbr-textures",
      name: "Procedural PBR Canvas Textures",
      path: "procedural://textures/pbr-city-set",
      type: "texture",
      source: "procedural",
      license: "CC0 / Generated",
      sizeBytes: 0,
      status: "loaded",
      notes: "Tiled asphalt, sidewalk, facade albedo/roughness/bump maps",
    },
  ];

  if (/open world|gta|rac|car|drift/.test(g)) {
    entries.push(
      {
        id: "proc-vehicle-composite",
        name: "Multi-Part 3D Sports Vehicle",
        path: "procedural://models/sports-car",
        type: "vehicle",
        source: "procedural",
        license: "CC0 / Generated",
        sizeBytes: 0,
        status: "loaded",
        notes: "Composite chassis, cabin, glass, wheels, rims, lights & suspension",
      },
      {
        id: "proc-character-rig",
        name: "Articulated 3D Character Rig",
        path: "procedural://models/character-rig",
        type: "model",
        source: "procedural",
        license: "CC0 / Generated",
        sizeBytes: 0,
        status: "loaded",
        notes: "Hierarchical torso/head/arms/legs with idle, walk, run & jump cycles",
      },
      {
        id: "proc-foliage-instanced",
        name: "Instanced Palm Trees & Street Props",
        path: "procedural://models/instanced-props",
        type: "model",
        source: "procedural",
        license: "CC0 / Generated",
        sizeBytes: 0,
        status: "loaded",
        notes: "GPU InstancedMesh foliage, streetlights, traffic signs & curbs",
      }
    );
  } else {
    entries.push({
      id: "proc-scene-actors",
      name: "Procedural 3D Models & Props",
      path: "procedural://models/scene-actors",
      type: "model",
      source: "procedural",
      license: "CC0 / Generated",
      sizeBytes: 0,
      status: "loaded",
      notes: "Composite multi-part PBR meshes built directly in WebGL",
    });
  }

  entries.push({
    id: "ext-gltf-pipeline",
    name: "Optional GLTF / DRACO / KTX2 Loader",
    path: "assets/models/custom.glb",
    type: "model",
    source: "library",
    license: "Bring Your Own (CC0 / CC-BY)",
    sizeBytes: 0,
    status: "pending",
    notes: "Drop real .glb files from Kenney, Poly Pizza, or Quaternius to override procedural models",
  });

  return entries;
}

/**
 * Reusable Three.js ES module helper supporting GLTFLoader, DRACOLoader, KTX2Loader,
 * MeshoptDecoder, AnimationMixer, honest manifest reporting, and automatic procedural fallbacks.
 */
export const THREE_ADVANCED_LOADER_SNIPPET = `import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";

/**
 * Creates a configured GLTF asset loader with DRACO, KTX2, and Meshopt support.
 * Reports honest load/fallback/failure statuses to the Game Studio Asset Manifest.
 */
export function createAssetLoader(renderer, options = {}) {
  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath(
    options.dracoPath || "https://www.gstatic.com/draco/versioned/decoders/1.5.7/"
  );

  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);
  gltfLoader.setMeshoptDecoder(MeshoptDecoder);

  let ktx2Loader = null;
  if (renderer && options.transcoderPath) {
    ktx2Loader = new KTX2Loader();
    ktx2Loader.setTranscoderPath(options.transcoderPath);
    ktx2Loader.detectSupport(renderer);
    gltfLoader.setKTX2Loader(ktx2Loader);
  }

  function report(entry) {
    if (typeof window !== "undefined" && typeof window.__GAME_REPORT_ASSET__ === "function") {
      window.__GAME_REPORT_ASSET__(entry);
    }
  }

  async function loadModelWithFallback({ id, name, url, license = "CC0", createFallback }) {
    if (!url) {
      const fallback = createFallback ? createFallback() : new THREE.Group();
      report({
        id,
        name,
        path: "procedural://" + id,
        type: "model",
        source: "procedural",
        license: "CC0 / Generated",
        sizeBytes: 0,
        status: "fallback",
        notes: "No external URL provided — using procedural 3D model.",
      });
      return { scene: fallback, animations: [], mixer: null, usedFallback: true };
    }

    report({ id, name, path: url, type: "model", source: "library", license, sizeBytes: 0, status: "pending" });

    try {
      const gltf = await gltfLoader.loadAsync(url);
      const mixer = gltf.animations && gltf.animations.length > 0 ? new THREE.AnimationMixer(gltf.scene) : null;
      gltf.scene.traverse((obj) => {
        if (obj.isMesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      report({ id, name, path: url, type: "model", source: "library", license, sizeBytes: 0, status: "loaded" });
      return { scene: gltf.scene, animations: gltf.animations || [], mixer, usedFallback: false };
    } catch (err) {
      const fallback = createFallback ? createFallback() : new THREE.Group();
      report({
        id,
        name,
        path: url,
        type: "model",
        source: "procedural",
        license: "CC0 / Generated",
        sizeBytes: 0,
        status: createFallback ? "fallback" : "failed",
        notes: String(err && err.message ? err.message : err),
      });
      return { scene: fallback, animations: [], mixer: null, usedFallback: true };
    }
  }

  function dispose() {
    dracoLoader.dispose();
    if (ktx2Loader) ktx2Loader.dispose();
  }

  return { gltfLoader, loadModelWithFallback, dispose };
}
`;
