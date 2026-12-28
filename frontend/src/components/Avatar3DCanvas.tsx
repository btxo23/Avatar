import { PointerEvent, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import type { AvatarPreset3D } from '../lib/api';
import type { AvatarState } from './AvatarCanvas';

/** Default built-in procedural 3D preset: sleek metallic Robot */
export const DEFAULT_PRESET_3D: AvatarPreset3D = {
  species: 'robot',
  skinColor: '#94a3b8',
  secondaryColor: '#0f172a',
  headWidth: 1.0,
  eyeSize: 1.0,
  eyeStyle: 'visor',
  eyeColor: '#38bdf8',
  blush: false,
  hairStyle: 'none',
  hairColor: '#1e293b',
  headgear: 'antennae',
  glasses: 'none',
  shirtColor: '#1e293b',
  headphones: false,
};

interface RobotRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  leftEye: THREE.Group;
  rightEye: THREE.Group;
  mouthBars: THREE.Mesh[];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createTaperedTubeGeometry(
  points: THREE.Vector3[],
  radiusStart: number,
  radiusMid: number,
  radiusEnd: number,
  tubularSegments = 16,
  radialSegments = 10,
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const vertices: number[] = [];
  const indices: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r =
      t < 0.5
        ? THREE.MathUtils.lerp(radiusStart, radiusMid, smoothstep(0, 0.5, t))
        : THREE.MathUtils.lerp(radiusMid, radiusEnd, smoothstep(0.5, 1, t));

    for (let j = 0; j <= radialSegments; j++) {
      const theta = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = -Math.cos(theta);
      vertices.push(
        p.x + r * (cos * N.x + sin * B.x),
        p.y + r * (cos * N.y + sin * B.y),
        p.z + r * (cos * N.z + sin * B.z),
      );
      uvs.push(j / radialSegments, t);
    }
  }

  const stride = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds the sleek, customizable built-in Robot 3D avatar (metallic chassis,
 * glowing LED visor, reactive equalizer mouth, ear pods, and optional headgear).
 */
export function buildProceduralAvatarGroup(rawPreset: AvatarPreset3D): RobotRig {
  const preset: Required<AvatarPreset3D> = {
    ...DEFAULT_PRESET_3D,
    ...rawPreset,
    species: 'robot',
  } as Required<AvatarPreset3D>;

  const root = new THREE.Group();
  root.name = 'Avatar3D_Robot';

  const chassisMat = new THREE.MeshPhysicalMaterial({
    color: preset.skinColor,
    roughness: 0.22,
    metalness: 0.72,
    clearcoat: 0.55,
    clearcoatRoughness: 0.22,
  });

  const accentMat = new THREE.MeshPhysicalMaterial({
    color: preset.secondaryColor,
    roughness: 0.28,
    metalness: 0.58,
  });

  const armorMat = new THREE.MeshPhysicalMaterial({
    color: preset.shirtColor,
    roughness: 0.3,
    metalness: 0.62,
    clearcoat: 0.3,
  });

  const ledMat = new THREE.MeshStandardMaterial({
    color: preset.eyeColor,
    emissive: new THREE.Color(preset.eyeColor),
    emissiveIntensity: 0.95,
    roughness: 0.12,
  });

  // 1. Sleek Armored Bust & Articulated Neck
  const torsoPts = [
    new THREE.Vector2(0.46, -1.2),
    new THREE.Vector2(0.54, -0.94),
    new THREE.Vector2(0.58, -0.72),
    new THREE.Vector2(0.49, -0.56),
    new THREE.Vector2(0.28, -0.48),
    new THREE.Vector2(0.18, -0.47),
  ];
  const torsoGeo = new THREE.LatheGeometry(new THREE.SplineCurve(torsoPts).getPoints(28), 44);
  torsoGeo.scale(1.12, 1, 0.7);
  torsoGeo.computeVertexNormals();
  root.add(new THREE.Mesh(torsoGeo, armorMat));

  const collarGeo = new THREE.TorusGeometry(0.23, 0.042, 16, 36);
  collarGeo.scale(1.1, 0.85, 1);
  const collar = new THREE.Mesh(collarGeo, accentMat);
  collar.rotation.x = Math.PI / 2 + 0.1;
  collar.position.set(0, -0.48, 0.02);
  root.add(collar);

  // Core chest LED emblem
  const coreLed = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.015, 12, 28), ledMat);
  coreLed.position.set(0, -0.78, 0.38);
  root.add(coreLed);

  // Articulated neck rings
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.175, 0.36, 28), accentMat);
  neck.position.set(0, -0.34, 0);
  root.add(neck);

  // 2. Sculpted Rounded Robot Helmet Head
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.23, 0);
  root.add(headGroup);

  const headW = Math.max(0.86, Math.min(1.16, preset.headWidth));
  const headGeo = new THREE.SphereGeometry(0.52, 56, 44);
  const pos = headGeo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x / 0.52;
    const ny = v.y / 0.52;
    const nz = v.z / 0.52;
    const sx = Math.sign(nx) * Math.pow(Math.abs(nx), 0.86);
    const sy = Math.sign(ny) * Math.pow(Math.abs(ny), 0.9);
    const sz = Math.sign(nz) * Math.pow(Math.abs(nz), 0.86);
    v.x = sx * 0.51 * headW;
    v.y = sy * 0.51;
    v.z = sz * 0.49;
    if (ny < -0.1) {
      const taper = smoothstep(-0.1, -0.95, ny);
      v.x *= 1 - taper * 0.16;
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  headGeo.computeVertexNormals();
  headGroup.add(new THREE.Mesh(headGeo, chassisMat));

  // Side Ear Pods with Glowing Rings
  const podGeo = new THREE.CylinderGeometry(0.115, 0.125, 0.08, 28);
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(podGeo, accentMat);
    pod.rotation.z = Math.PI / 2;
    pod.position.set(side * 0.515 * headW, 0.01, 0);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.078, 0.015, 12, 28), ledMat);
    ring.rotation.y = Math.PI / 2;
    ring.position.set(side * 0.56 * headW, 0.01, 0);
    headGroup.add(pod, ring);
  }

  // 3. Glossy Dark Visor + Glowing LED Eyes
  const eyeScale = Math.max(0.78, Math.min(1.28, preset.eyeSize));
  const visorGeo = new THREE.CylinderGeometry(
    0.512 * headW,
    0.512 * headW,
    0.22 * eyeScale,
    40,
    1,
    true,
    -Math.PI * 0.32,
    Math.PI * 0.64,
  );
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: '#060c18',
    roughness: 0.06,
    metalness: 0.85,
    clearcoat: 1.0,
    side: THREE.DoubleSide,
  });
  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.position.set(0, 0.05, 0.012);
  headGroup.add(visor);

  const leftEye = new THREE.Group();
  const rightEye = new THREE.Group();
  const eyeGeo = new THREE.SphereGeometry(0.044 * eyeScale, 20, 16);
  eyeGeo.scale(1.65, 0.68, 0.52);

  leftEye.add(new THREE.Mesh(eyeGeo, ledMat));
  leftEye.position.set(-0.165 * headW, 0.055, 0.506);
  rightEye.add(new THREE.Mesh(eyeGeo, ledMat));
  rightEye.position.set(0.165 * headW, 0.055, 0.506);
  headGroup.add(leftEye, rightEye);

  // 4. Reactive 5-Bar LED Equalizer Mouth
  const mouthBars: THREE.Mesh[] = [];
  const barGeo = new THREE.BoxGeometry(0.032, 0.04, 0.022);
  for (let i = -2; i <= 2; i++) {
    const bar = new THREE.Mesh(barGeo, ledMat);
    bar.position.set(i * 0.048, -0.175, 0.485 - Math.abs(i) * 0.01);
    headGroup.add(bar);
    mouthBars.push(bar);
  }

  // 5. Optional Headgear
  if (preset.headgear === 'antennae') {
    for (const side of [-1, 1]) {
      const stemGeo = createTaperedTubeGeometry(
        [
          new THREE.Vector3(side * 0.2 * headW, 0.47, 0.02),
          new THREE.Vector3(side * 0.28 * headW, 0.66, 0.04),
          new THREE.Vector3(side * 0.34 * headW, 0.82, 0.07),
        ],
        0.022,
        0.015,
        0.01,
      );
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.052, 20, 16), ledMat);
      bulb.position.set(side * 0.34 * headW, 0.84, 0.08);
      headGroup.add(new THREE.Mesh(stemGeo, accentMat), bulb);
    }
  } else if (preset.headgear === 'halo') {
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.024, 16, 48), ledMat);
    halo.rotation.x = Math.PI / 2 - 0.1;
    halo.position.set(0, 0.78, -0.04);
    headGroup.add(halo);
  } else if (preset.headgear === 'crown') {
    const goldMat = new THREE.MeshPhysicalMaterial({
      color: '#facc15',
      roughness: 0.2,
      metalness: 0.88,
      clearcoat: 0.6,
    });
    const crownGroup = new THREE.Group();
    crownGroup.position.set(0, 0.56, 0.02);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.028, 14, 36), goldMat);
    band.rotation.x = Math.PI / 2;
    crownGroup.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.15, 12), goldMat);
      tip.position.set(Math.cos(a) * 0.24, 0.085, Math.sin(a) * 0.24);
      crownGroup.add(tip);
    }
    headGroup.add(crownGroup);
  } else if (preset.headgear === 'horns') {
    for (const side of [-1, 1]) {
      const hornGeo = createTaperedTubeGeometry(
        [
          new THREE.Vector3(side * 0.24 * headW, 0.44, 0.04),
          new THREE.Vector3(side * 0.42 * headW, 0.62, 0.02),
          new THREE.Vector3(side * 0.44 * headW, 0.82, -0.06),
        ],
        0.072,
        0.048,
        0.012,
      );
      headGroup.add(new THREE.Mesh(hornGeo, accentMat));
    }
  }

  // 6. Optional Headphones
  if (preset.headphones) {
    const hpMat = new THREE.MeshPhysicalMaterial({
      color: preset.eyeColor,
      roughness: 0.25,
      metalness: 0.6,
      clearcoat: 0.5,
    });
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.58 * headW, 0.034, 16, 40, Math.PI),
      hpMat,
    );
    band.position.set(0, 0.05, 0);
    headGroup.add(band);
  }

  return { root, headGroup, leftEye, rightEye, mouthBars };
}

export function exportProceduralAvatarToGlb(preset: AvatarPreset3D, filename: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const { root } = buildProceduralAvatarGroup(preset);
    const exporter = new GLTFExporter();
    exporter.parse(
      root,
      (result) => {
        const blob =
          result instanceof ArrayBuffer
            ? new Blob([result], { type: 'model/gltf-binary' })
            : new Blob([JSON.stringify(result)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${filename.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'robot-avatar'}.glb`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        resolve();
      },
      (err) => reject(err),
      { binary: true },
    );
  });
}

// ---------------------------------------------------------------------------
// Avatar3DCanvas Component (VRM 0.x / 1.0 + GLB + Built-in Robot)
// ---------------------------------------------------------------------------

export interface AvatarCameraConfig {
  zoom: number;
  offsetY: number;
  rotY: number;
  rotX: number;
}

export const DEFAULT_CAMERA_CONFIG: AvatarCameraConfig = {
  zoom: 1.0,
  offsetY: 0,
  rotY: 0,
  rotX: 0,
};

interface Avatar3DCanvasProps {
  mode: '3d-custom' | '3d-file';
  preset3d: AvatarPreset3D;
  modelBuffer: ArrayBuffer | null;
  state: AvatarState;
  audioLevel: number;
  sizeClass?: string;
  interactive?: boolean;
  frameless?: boolean;
  onCameraChange?: (cam: AvatarCameraConfig) => void;
}

const MOUTH_MORPH_NAMES = [
  'jawopen',
  'mouthopen',
  'mouth_open',
  'aa',
  'fcl_mth_a',
  'vrc.v_aa',
  'viseme_aa',
  'a',
  'mouth_a',
];

const BLINK_MORPH_NAMES = [
  'eyeblinkleft',
  'eyeblinkright',
  'blink',
  'fcl_eye_close',
  'eye_close',
];

export function Avatar3DCanvas({
  mode,
  preset3d,
  modelBuffer,
  state,
  audioLevel,
  sizeClass = 'h-44 w-44 sm:h-48 sm:w-48',
  interactive = false,
  frameless = false,
  onCameraChange,
}: Avatar3DCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef(audioLevel);
  const stateRef = useRef(state);
  const onCameraChangeRef = useRef(onCameraChange);

  const initCam = preset3d.camera ?? DEFAULT_CAMERA_CONFIG;
  const camZoomRef = useRef(initCam.zoom || 1.0);
  const camOffsetYRef = useRef(initCam.offsetY || 0);
  const dragRotYRef = useRef(initCam.rotY || 0);
  const dragRotXRef = useRef(initCam.rotX || 0);

  const draggingRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    audioRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    onCameraChangeRef.current = onCameraChange;
  }, [onCameraChange]);

  // Live-sync camera sliders and per-avatar saved angle without rebuilding the 3D scene
  useEffect(() => {
    const cam = preset3d.camera ?? DEFAULT_CAMERA_CONFIG;
    camZoomRef.current = cam.zoom ?? 1.0;
    camOffsetYRef.current = cam.offsetY ?? 0;
    if (!draggingRef.current) {
      dragRotYRef.current = cam.rotY ?? 0;
      dragRotXRef.current = cam.rotX ?? 0;
    }
  }, [
    preset3d.camera?.zoom,
    preset3d.camera?.offsetY,
    preset3d.camera?.rotY,
    preset3d.camera?.rotX,
    modelBuffer,
  ]);

  // Serialize non-camera robot appearance so camera slider changes don't trigger WebGL reload
  const robotAppearanceKey =
    mode === '3d-custom'
      ? JSON.stringify({
          skinColor: preset3d.skinColor,
          secondaryColor: preset3d.secondaryColor,
          eyeColor: preset3d.eyeColor,
          shirtColor: preset3d.shirtColor,
          headgear: preset3d.headgear,
          headphones: preset3d.headphones,
          headWidth: preset3d.headWidth,
          eyeSize: preset3d.eyeSize,
        })
      : 'vrm';

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const initW = container.clientWidth || 220;
    const initH = container.clientHeight || 220;
    const camera = new THREE.PerspectiveCamera(32, initW / initH, 0.05, 50);

    let baseCamZ = 2.65;
    let baseCamY = 0.14;
    let baseLookY = 0.12;
    camera.position.set(0, baseCamY, baseCamZ);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(initW, initH);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const resizeObserver = new ResizeObserver(() => {
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.48;

    scene.add(new THREE.HemisphereLight(0xfff7ed, 0x334155, 0.85));
    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.35);
    keyLight.position.set(2.0, 2.8, 3.2);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xbae6fd, 0.55);
    fillLight.position.set(-2.4, 1.2, 2.0);
    scene.add(fillLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-1.8, 2.0, -2.5);
    scene.add(rimLight);

    let robotRig: RobotRig | null = null;
    let uploadedPivot: THREE.Group | null = null;
    let loadedVrm: VRM | null = null;
    const mouthMorphTargets: Array<{ mesh: THREE.Mesh; idx: number }> = [];
    const blinkMorphTargets: Array<{ mesh: THREE.Mesh; idx: number }> = [];

    if (mode === '3d-file' && modelBuffer) {
      const loader = new GLTFLoader();
      loader.register((parser) => new VRMLoaderPlugin(parser));

      loader.parse(
        modelBuffer.slice(0),
        '',
        (gltf) => {
          const vrm = gltf.userData.vrm as VRM | undefined;

          if (vrm) {
            VRMUtils.rotateVRM0(vrm);

            // Natural relaxed resting pose: arms hanging DOWN at the sides (correct sign for VRM 0.x vs 1.0)
            const isVrm0 = vrm.meta?.metaVersion === '0';
            const armSign = isVrm0 ? 1 : -1;
            const leftArm = vrm.humanoid?.getNormalizedBoneNode('leftUpperArm');
            const rightArm = vrm.humanoid?.getNormalizedBoneNode('rightUpperArm');
            const leftFore = vrm.humanoid?.getNormalizedBoneNode('leftLowerArm');
            const rightFore = vrm.humanoid?.getNormalizedBoneNode('rightLowerArm');
            if (leftArm) {
              leftArm.rotation.z = 1.22 * armSign;
              leftArm.rotation.x = 0.06;
            }
            if (rightArm) {
              rightArm.rotation.z = -1.22 * armSign;
              rightArm.rotation.x = 0.06;
            }
            if (leftFore) leftFore.rotation.y = 0.14 * armSign;
            if (rightFore) rightFore.rotation.y = -0.14 * armSign;

            vrm.update(0);
            vrm.scene.updateMatrixWorld(true);

            // Normalize scale FIRST so any VRM (meters, cm, chibi, tall) is 1.65 units tall
            const rawBox = new THREE.Box3().setFromObject(vrm.scene);
            const rawSize = rawBox.getSize(new THREE.Vector3());
            const height = rawSize.y > 0.001 ? rawSize.y : Math.max(rawSize.x, rawSize.z, 1);
            vrm.scene.scale.multiplyScalar(1.65 / height);
            vrm.scene.updateMatrixWorld(true);

            const scaledBox = new THREE.Box3().setFromObject(vrm.scene);
            const scaledSize = scaledBox.getSize(new THREE.Vector3());
            const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

            const rawHead =
              vrm.humanoid?.getRawBoneNode('head') ||
              vrm.humanoid?.getNormalizedBoneNode('head');

            const faceTarget = new THREE.Vector3(
              scaledCenter.x,
              scaledBox.max.y - scaledSize.y * 0.12,
              scaledCenter.z,
            );

            if (rawHead) {
              const bonePos = new THREE.Vector3();
              rawHead.getWorldPosition(bonePos);
              if (
                bonePos.y > scaledBox.min.y + scaledSize.y * 0.55 &&
                bonePos.y <= scaledBox.max.y + 0.1
              ) {
                faceTarget.set(bonePos.x, bonePos.y + 0.095, bonePos.z);
              }
            }

            const pivot = new THREE.Group();
            vrm.scene.position.sub(faceTarget);
            pivot.add(vrm.scene);

            // Default crisp face portrait framing
            baseCamZ = frameless ? 0.96 : 0.78;
            baseCamY = 0.01;
            baseLookY = 0.0;

            vrm.scene.traverse((child) => {
              if (child instanceof THREE.Mesh) {
                child.frustumCulled = false;
                if (child.morphTargetDictionary && child.morphTargetInfluences) {
                  for (const [k, idx] of Object.entries(child.morphTargetDictionary)) {
                    const low = k.toLowerCase();
                    if (MOUTH_MORPH_NAMES.some((n) => low === n || low.includes(n))) {
                      mouthMorphTargets.push({ mesh: child, idx });
                    }
                    if (BLINK_MORPH_NAMES.some((n) => low === n || low.includes(n))) {
                      blinkMorphTargets.push({ mesh: child, idx });
                    }
                  }
                }
              }
            });

            loadedVrm = vrm;
            uploadedPivot = pivot;
            scene.add(pivot);
            return;
          }

          // Standard GLB / GLTF
          const obj = gltf.scene;
          const box = new THREE.Box3().setFromObject(obj);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          const scale = 1.65 / maxDim;
          obj.scale.setScalar(scale);
          obj.position.sub(center.multiplyScalar(scale));
          if (size.y > size.x * 1.55) {
            obj.position.y -= 0.48;
            baseCamZ = 1.25;
            baseCamY = 0.28;
            baseLookY = 0.24;
          }
          obj.traverse((child) => {
            if (child instanceof THREE.Mesh && child.morphTargetDictionary && child.morphTargetInfluences) {
              for (const [k, idx] of Object.entries(child.morphTargetDictionary)) {
                const low = k.toLowerCase();
                if (MOUTH_MORPH_NAMES.some((n) => low === n || low.includes(n))) {
                  mouthMorphTargets.push({ mesh: child, idx });
                }
                if (BLINK_MORPH_NAMES.some((n) => low === n || low.includes(n))) {
                  blinkMorphTargets.push({ mesh: child, idx });
                }
              }
            }
          });
          const pivot = new THREE.Group();
          pivot.add(obj);
          uploadedPivot = pivot;
          scene.add(pivot);
        },
        () => {
          robotRig = buildProceduralAvatarGroup(preset3d);
          scene.add(robotRig.root);
        },
      );
    } else {
      robotRig = buildProceduralAvatarGroup(preset3d);
      scene.add(robotRig.root);
    }

    let rafId = 0;
    const clock = new THREE.Clock();
    let elapsed = 0;
    let nextBlink = 2.4;
    let blinkProgress = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(clock.getDelta(), 0.05);
      elapsed += dt;
      const lvl = Math.max(0, Math.min(1, audioRef.current));
      const curState = stateRef.current;

      // Apply live user-locked camera distance & vertical focus
      const zoom = Math.max(0.45, Math.min(2.4, camZoomRef.current));
      const offY = Math.max(-0.5, Math.min(0.5, camOffsetYRef.current));
      camera.position.set(0, baseCamY + offY, baseCamZ / zoom);
      camera.lookAt(0, baseLookY + offY, 0);

      if (elapsed > nextBlink) {
        blinkProgress = 1;
        nextBlink = elapsed + 2.6 + Math.random() * 3.2;
      }
      if (blinkProgress > 0) {
        blinkProgress = Math.max(0, blinkProgress - dt * 8.5);
      }
      const blinkAmt = Math.sin(blinkProgress * Math.PI);

      // 1. Animate Built-in Robot
      if (robotRig) {
        robotRig.root.rotation.y = dragRotYRef.current;
        robotRig.root.rotation.x = dragRotXRef.current;
        robotRig.headGroup.rotation.y = Math.sin(elapsed * 0.85) * 0.09;
        robotRig.headGroup.rotation.x =
          Math.sin(elapsed * 1.35) * 0.035 + (curState === 'speaking' ? -lvl * 0.05 : 0);
        robotRig.root.position.y = Math.sin(elapsed * 1.8) * 0.022;

        const eyeY = Math.max(0.12, 1 - blinkAmt * 0.88);
        robotRig.leftEye.scale.y = eyeY;
        robotRig.rightEye.scale.y = eyeY;

        const speaking = curState === 'speaking';
        robotRig.mouthBars.forEach((bar, i) => {
          const weight = i === 2 ? 1.0 : i === 1 || i === 3 ? 0.75 : 0.5;
          const wave = 0.55 + 0.45 * Math.sin(elapsed * 18 + i * 1.4);
          bar.scale.y = speaking ? Math.max(0.35, lvl * 2.8 * weight * wave) : 0.25;
        });
      }

      // 2. Animate Loaded VRM (ExpressionManager + Humanoid Bones + SpringBones)
      if (loadedVrm && uploadedPivot) {
        uploadedPivot.rotation.y = dragRotYRef.current;
        uploadedPivot.rotation.x = dragRotXRef.current;

        const headBone = loadedVrm.humanoid?.getNormalizedBoneNode('head');
        const neckBone = loadedVrm.humanoid?.getNormalizedBoneNode('neck');
        const spineBone = loadedVrm.humanoid?.getNormalizedBoneNode('spine');

        if (headBone) {
          headBone.rotation.y = Math.sin(elapsed * 0.85) * 0.07;
          headBone.rotation.x =
            Math.sin(elapsed * 1.3) * 0.028 + (curState === 'speaking' ? -lvl * 0.05 : 0);
          headBone.rotation.z = Math.sin(elapsed * 0.6) * 0.02;
        }
        if (neckBone) neckBone.rotation.y = Math.sin(elapsed * 0.85) * 0.035;
        if (spineBone) spineBone.rotation.x = Math.sin(elapsed * 1.6) * 0.015;

        const expr = loadedVrm.expressionManager;
        const speaking = curState === 'speaking';
        if (expr) {
          const aaVal = speaking ? Math.min(1, lvl * 1.05) : 0;
          const ohVal = speaking
            ? Math.min(0.45, lvl * 0.4 * (0.5 + 0.5 * Math.sin(elapsed * 15)))
            : 0;
          const ihVal = speaking
            ? Math.min(0.35, lvl * 0.32 * (0.5 + 0.5 * Math.cos(elapsed * 11)))
            : 0;
          expr.setValue('aa', aaVal);
          expr.setValue('oh', ohVal);
          expr.setValue('ih', ihVal);
          expr.setValue('blink', blinkAmt);
          expr.setValue('happy', speaking ? Math.min(0.28, lvl * 0.3) : 0.12);
        } else {
          const mouthVal = speaking ? Math.min(1, lvl * 1.2) : 0;
          for (const t of mouthMorphTargets) {
            if (t.mesh.morphTargetInfluences) t.mesh.morphTargetInfluences[t.idx] = mouthVal;
          }
          for (const t of blinkMorphTargets) {
            if (t.mesh.morphTargetInfluences) t.mesh.morphTargetInfluences[t.idx] = blinkAmt;
          }
        }

        loadedVrm.update(dt);
      } else if (uploadedPivot) {
        uploadedPivot.rotation.y = dragRotYRef.current + Math.sin(elapsed * 0.8) * 0.1;
        uploadedPivot.rotation.x = dragRotXRef.current;
        const mouthVal = curState === 'speaking' ? Math.min(1, lvl * 1.25) : 0;
        for (const t of mouthMorphTargets) {
          if (t.mesh.morphTargetInfluences) t.mesh.morphTargetInfluences[t.idx] = mouthVal;
        }
        for (const t of blinkMorphTargets) {
          if (t.mesh.morphTargetInfluences) t.mesh.morphTargetInfluences[t.idx] = blinkAmt;
        }
      }

      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      envRT.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [mode, robotAppearanceKey, modelBuffer, frameless]);

  function emitCamera() {
    onCameraChangeRef.current?.({
      zoom: Math.round(camZoomRef.current * 100) / 100,
      offsetY: Math.round(camOffsetYRef.current * 100) / 100,
      rotY: Math.round(dragRotYRef.current * 100) / 100,
      rotX: Math.round(dragRotXRef.current * 100) / 100,
    });
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!interactive) return;
    draggingRef.current = true;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!interactive || !draggingRef.current) return;
    const dx = e.clientX - lastPointerRef.current.x;
    const dy = e.clientY - lastPointerRef.current.y;
    lastPointerRef.current = { x: e.clientX, y: e.clientY };
    dragRotYRef.current += dx * 0.012;
    dragRotXRef.current = Math.max(-0.5, Math.min(0.5, dragRotXRef.current + dy * 0.008));
  }

  function onPointerUp() {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    emitCamera();
  }

  return (
    <div
      ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onWheel={(e) => {
        if (!interactive) return;
        const next = Math.max(0.5, Math.min(2.2, camZoomRef.current - e.deltaY * 0.001));
        camZoomRef.current = next;
        emitCamera();
      }}
      className={`${sizeClass} overflow-hidden ${frameless ? '' : 'rounded-full'} ${
        interactive ? 'cursor-grab touch-none active:cursor-grabbing' : ''
      }`}
    />
  );
}
