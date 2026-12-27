import { PointerEvent, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { VRM, VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import type { AvatarPreset3D, AvatarSpecies } from '../lib/api';
import type { AvatarState } from './AvatarCanvas';

export const DEFAULT_PRESET_3D: AvatarPreset3D = {
  species: 'human',
  skinColor: '#f3c6a5',
  secondaryColor: '#f9a8d4',
  headWidth: 1.0,
  eyeSize: 1.0,
  eyeStyle: 'anime',
  eyeColor: '#38bdf8',
  blush: true,
  hairStyle: 'short',
  hairColor: '#241c1a',
  headgear: 'none',
  glasses: 'none',
  shirtColor: '#0ea5e9',
  headphones: false,
};

export const SPECIES_PRESETS: Record<AvatarSpecies, Partial<AvatarPreset3D>> = {
  human: {
    species: 'human',
    skinColor: '#f3c6a5',
    secondaryColor: '#fca5a5',
    eyeStyle: 'anime',
    eyeColor: '#2563eb',
    hairStyle: 'short',
    hairColor: '#241c1a',
    headgear: 'none',
    blush: true,
  },
  elf: {
    species: 'elf',
    skinColor: '#fde2cc',
    secondaryColor: '#f9a8d4',
    eyeStyle: 'anime',
    eyeColor: '#10b981',
    hairStyle: 'long',
    hairColor: '#e2e8f0',
    headgear: 'crown',
    blush: true,
  },
  cat: {
    species: 'cat',
    skinColor: '#f59e0b',
    secondaryColor: '#fef3c7',
    eyeStyle: 'cat',
    eyeColor: '#10b981',
    hairStyle: 'none',
    headgear: 'none',
    blush: true,
  },
  fox: {
    species: 'fox',
    skinColor: '#ea580c',
    secondaryColor: '#fff7ed',
    eyeStyle: 'cat',
    eyeColor: '#facc15',
    hairStyle: 'spiky',
    hairColor: '#ea580c',
    headgear: 'none',
    blush: true,
  },
  robot: {
    species: 'robot',
    skinColor: '#94a3b8',
    secondaryColor: '#0f172a',
    eyeStyle: 'visor',
    eyeColor: '#38bdf8',
    hairStyle: 'none',
    headgear: 'antennae',
    blush: false,
  },
  alien: {
    species: 'alien',
    skinColor: '#4ade80',
    secondaryColor: '#a78bfa',
    eyeStyle: 'star',
    eyeColor: '#c084fc',
    hairStyle: 'none',
    headgear: 'antennae',
    blush: false,
  },
  demon: {
    species: 'demon',
    skinColor: '#dc2626',
    secondaryColor: '#1e1b4b',
    eyeStyle: 'cat',
    eyeColor: '#facc15',
    hairStyle: 'spiky',
    hairColor: '#18181b',
    headgear: 'horns',
    blush: false,
  },
  spirit: {
    species: 'spirit',
    skinColor: '#a5f3fc',
    secondaryColor: '#e0f2fe',
    eyeStyle: 'star',
    eyeColor: '#38bdf8',
    hairStyle: 'none',
    headgear: 'halo',
    blush: true,
  },
};

interface ProceduralRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  leftEye: THREE.Group;
  rightEye: THREE.Group;
  mouthGroup: THREE.Group;
  mouthCavity: THREE.Mesh;
  lowerLip: THREE.Mesh;
  upperLip: THREE.Mesh;
  isSpirit: boolean;
}

// ---------------------------------------------------------------------------
// Smooth Sculpted Geometry Helpers
// ---------------------------------------------------------------------------

/** Smoothstep helper for organic vertex sculpting */
function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Sculpts a high-resolution organic stylized head mesh (tapered chin, soft cheeks,
 * gentle eye sockets, integrated nose or smooth animal muzzle) with smooth vertex normals.
 */
function createSculptedHeadGeometry(
  headW: number,
  species: AvatarSpecies,
): THREE.BufferGeometry {
  const isRobot = species === 'robot';
  const isFeline = species === 'cat' || species === 'fox';
  const isAlien = species === 'alien';
  const isSpirit = species === 'spirit';

  const geo = new THREE.SphereGeometry(0.52, 64, 48);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);

    // Normalized coordinates in [-1, 1]
    const nx = v.x / 0.52;
    const ny = v.y / 0.52;
    const nz = v.z / 0.52;

    if (isRobot) {
      // Sleek rounded helmet-like organic robot head
      const sx = Math.sign(nx) * Math.pow(Math.abs(nx), 0.88);
      const sy = Math.sign(ny) * Math.pow(Math.abs(ny), 0.92);
      const sz = Math.sign(nz) * Math.pow(Math.abs(nz), 0.88);
      v.x = sx * 0.5 * headW;
      v.y = sy * 0.51;
      v.z = sz * 0.49;
      // Slight jaw taper
      if (ny < -0.1) {
        const taper = smoothstep(-0.1, -0.95, ny);
        v.x *= 1 - taper * 0.16;
      }
      pos.setXYZ(i, v.x, v.y, v.z);
      continue;
    }

    if (isSpirit) {
      // Soft rounded floating wisp head
      v.x *= headW * (1 + smoothstep(-0.2, -0.8, ny) * 0.06);
      v.y *= 0.96;
      v.z *= 0.96;
      pos.setXYZ(i, v.x, v.y, v.z);
      continue;
    }

    // Base proportions: slightly taller cranium, softer face width
    let x = v.x * headW * 0.98;
    let y = v.y * (isAlien ? 1.12 : 1.04);
    let z = v.z * 0.96;

    // 1. Cranium fullness on top/back
    if (ny > 0.1) {
      const topFactor = smoothstep(0.1, 0.85, ny);
      x *= 1 + topFactor * (isAlien ? 0.12 : 0.04);
      z *= 1 + topFactor * 0.03;
    }

    // 2. Smooth jawline & tapered chin
    if (ny < 0.05) {
      const jawFactor = smoothstep(0.05, -0.92, ny);
      const chinTaper = isAlien ? 0.36 : isFeline ? 0.24 : 0.29;
      x *= 1 - jawFactor * chinTaper;
      // Pull chin gently forward and slightly downward for an anime/stylized silhouette
      if (nz > 0) {
        const frontFactor = smoothstep(0.0, 0.75, nz);
        const chinTip = smoothstep(-0.45, -0.95, ny) * frontFactor;
        z += chinTip * 0.045;
        y -= chinTip * 0.035;
      }
    }

    // 3. Soft rounded cheeks
    if (nz > 0.15) {
      const cheekY = Math.exp(-Math.pow((ny + 0.18) / 0.24, 2));
      const cheekX = Math.exp(-Math.pow((Math.abs(nx) - 0.52) / 0.28, 2));
      const cheekZ = smoothstep(0.15, 0.7, nz);
      const cheekPush = cheekY * cheekX * cheekZ * (isFeline ? 0.055 : 0.032);
      x += Math.sign(x) * cheekPush * 0.8;
      z += cheekPush;
    }

    // 4. Gentle eye sockets so eyes sit naturally inside the face
    if (nz > 0.4) {
      const eyeY = Math.exp(-Math.pow((ny - 0.05) / 0.16, 2));
      const eyeX = Math.exp(-Math.pow((Math.abs(nx) - 0.34) / 0.17, 2));
      const socket = eyeY * eyeX * smoothstep(0.4, 0.85, nz);
      z -= socket * 0.032;
    }

    // 5. Integrated smooth nose OR sculpted feline/fox muzzle
    if (nz > 0.55) {
      if (isFeline) {
        const muzzleY = Math.exp(-Math.pow((ny + 0.22) / 0.2, 2));
        const muzzleX = Math.exp(-Math.pow(nx / 0.34, 2));
        const muzzlePush = muzzleY * muzzleX * smoothstep(0.55, 0.9, nz);
        z += muzzlePush * (species === 'fox' ? 0.15 : 0.11);
      } else {
        const noseY = Math.exp(-Math.pow((ny + 0.1) / 0.11, 2));
        const noseX = Math.exp(-Math.pow(nx / 0.1, 2));
        const nosePush = noseY * noseX * smoothstep(0.65, 0.95, nz);
        z += nosePush * 0.042;
        y -= nosePush * 0.008;
      }
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a smooth tapered tube along a 3D CatmullRomCurve3 (for flowing hair locks,
 * curved horns, soft eyelashes, and eyebrows).
 */
function createTaperedTubeGeometry(
  points: THREE.Vector3[],
  radiusStart: number,
  radiusMid: number,
  radiusEnd: number,
  tubularSegments = 20,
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

    // Smooth quadratic interpolation of radius along the strand
    const r =
      t < 0.5
        ? THREE.MathUtils.lerp(radiusStart, radiusMid, smoothstep(0, 0.5, t))
        : THREE.MathUtils.lerp(radiusMid, radiusEnd, smoothstep(0.5, 1, t));

    for (let j = 0; j <= radialSegments; j++) {
      const theta = (j / radialSegments) * Math.PI * 2;
      const sin = Math.sin(theta);
      const cos = -Math.cos(theta);
      const vx = p.x + r * (cos * N.x + sin * B.x);
      const vy = p.y + r * (cos * N.y + sin * B.y);
      const vz = p.z + r * (cos * N.z + sin * B.z);
      vertices.push(vx, vy, vz);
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
 * Smooth organic bust (continuous waist -> torso -> rounded shoulders -> neck)
 * using LatheGeometry with a spline profile.
 */
function createSmoothBustGeometry(isSpirit: boolean): {
  torsoGeo: THREE.BufferGeometry;
  neckGeo: THREE.BufferGeometry | null;
} {
  if (isSpirit) {
    const pts = [
      new THREE.Vector2(0.0, -1.25),
      new THREE.Vector2(0.12, -1.05),
      new THREE.Vector2(0.32, -0.78),
      new THREE.Vector2(0.42, -0.52),
      new THREE.Vector2(0.28, -0.34),
      new THREE.Vector2(0.0, -0.28),
    ];
    const spline = new THREE.SplineCurve(pts);
    const torsoGeo = new THREE.LatheGeometry(spline.getPoints(32), 40);
    torsoGeo.computeVertexNormals();
    return { torsoGeo, neckGeo: null };
  }

  // Sculpted upper torso & rounded shoulders (slightly flattened front-to-back)
  const torsoPts = [
    new THREE.Vector2(0.46, -1.2),
    new THREE.Vector2(0.52, -0.96),
    new THREE.Vector2(0.56, -0.74),
    new THREE.Vector2(0.48, -0.57),
    new THREE.Vector2(0.28, -0.49),
    new THREE.Vector2(0.18, -0.48),
  ];
  const torsoSpline = new THREE.SplineCurve(torsoPts);
  const torsoGeo = new THREE.LatheGeometry(torsoSpline.getPoints(28), 44);
  torsoGeo.scale(1.12, 1, 0.68);
  torsoGeo.computeVertexNormals();

  // Smooth organic neck flaring softly into clavicles
  const neckPts = [
    new THREE.Vector2(0.22, -0.54),
    new THREE.Vector2(0.165, -0.44),
    new THREE.Vector2(0.15, -0.32),
    new THREE.Vector2(0.16, -0.18),
  ];
  const neckSpline = new THREE.SplineCurve(neckPts);
  const neckGeo = new THREE.LatheGeometry(neckSpline.getPoints(16), 32);
  neckGeo.scale(1.0, 1.0, 0.94);
  neckGeo.computeVertexNormals();

  return { torsoGeo, neckGeo };
}

/** Smooth organic curved animal ear (cat or fox) */
function createSmoothAnimalEar(isFox: boolean): THREE.BufferGeometry {
  const h = isFox ? 0.56 : 0.42;
  const w = isFox ? 0.21 : 0.2;
  const geo = new THREE.ConeGeometry(w, h, 24, 12);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const t = (v.y + h / 2) / h; // 0 at base, 1 at tip
    // Flatten slightly front-to-back and curve gently backward
    v.z *= 0.52;
    v.z -= Math.pow(t, 1.6) * 0.08;
    // Soften tip rounding
    if (t > 0.85) {
      v.y -= (t - 0.85) * 0.14;
    }
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Smooth swept-back pointed ear for elf / demon */
function createSmoothPointedEar(length: number): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(length * 0.35, 0.03, -0.05),
    new THREE.Vector3(length * 0.72, 0.09, -0.12),
    new THREE.Vector3(length, 0.16, -0.18),
  ];
  const geo = createTaperedTubeGeometry(pts, 0.075, 0.055, 0.008, 16, 12);
  geo.scale(1, 0.72, 0.6);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------------------
// Main Sculpted Procedural Character Builder
// ---------------------------------------------------------------------------

export function buildProceduralAvatarGroup(rawPreset: AvatarPreset3D): ProceduralRig {
  const preset: Required<AvatarPreset3D> = {
    ...DEFAULT_PRESET_3D,
    ...rawPreset,
  } as Required<AvatarPreset3D>;

  const species = preset.species;
  const isRobot = species === 'robot';
  const isSpirit = species === 'spirit';
  const isFeline = species === 'cat' || species === 'fox';
  const isElf = species === 'elf';
  const isDemon = species === 'demon';
  const isAlien = species === 'alien';

  const root = new THREE.Group();
  root.name = `Avatar3D_${species}`;

  // Rich soft PBR materials (silky skin sheen, clearcoat eyes, soft hair)
  const skinMat = new THREE.MeshPhysicalMaterial({
    color: preset.skinColor,
    roughness: isRobot ? 0.24 : isSpirit ? 0.18 : 0.56,
    metalness: isRobot ? 0.68 : 0.02,
    sheen: isRobot ? 0 : 0.38,
    sheenRoughness: 0.75,
    sheenColor: new THREE.Color(isSpirit ? '#ffffff' : '#ffece0'),
    clearcoat: isRobot ? 0.45 : isSpirit ? 0.6 : 0.04,
    clearcoatRoughness: 0.35,
    transparent: isSpirit,
    opacity: isSpirit ? 0.84 : 1,
    emissive: isSpirit ? new THREE.Color(preset.skinColor) : new THREE.Color(0x000000),
    emissiveIntensity: isSpirit ? 0.26 : 0,
  });

  const secondaryMat = new THREE.MeshPhysicalMaterial({
    color: preset.secondaryColor,
    roughness: isRobot ? 0.28 : 0.62,
    metalness: isRobot ? 0.55 : 0.02,
    sheen: isRobot ? 0 : 0.3,
    sheenRoughness: 0.8,
  });

  const hairMat = new THREE.MeshPhysicalMaterial({
    color: preset.hairColor,
    roughness: 0.44,
    metalness: 0.06,
    sheen: 0.48,
    sheenRoughness: 0.55,
    sheenColor: new THREE.Color('#ffffff'),
    clearcoat: 0.12,
    clearcoatRoughness: 0.5,
  });

  const shirtMat = new THREE.MeshPhysicalMaterial({
    color: preset.shirtColor,
    roughness: isRobot ? 0.3 : 0.72,
    metalness: isRobot ? 0.58 : 0.02,
    sheen: isRobot ? 0 : 0.35,
    sheenRoughness: 0.85,
    transparent: isSpirit,
    opacity: isSpirit ? 0.68 : 1,
  });

  const eyeWhiteMat = new THREE.MeshPhysicalMaterial({
    color: '#fbfdff',
    roughness: 0.12,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
  });

  const irisMat = new THREE.MeshPhysicalMaterial({
    color: preset.eyeColor,
    roughness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    emissive: new THREE.Color(preset.eyeColor),
    emissiveIntensity: isRobot || isAlien || isSpirit ? 0.7 : 0.16,
  });

  const pupilMat = new THREE.MeshStandardMaterial({ color: '#0b1120', roughness: 0.08 });
  const lashMat = new THREE.MeshStandardMaterial({
    color: isRobot ? '#0f172a' : '#1b1414',
    roughness: 0.55,
  });
  const highlightMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const darkMouthMat = new THREE.MeshStandardMaterial({ color: '#3b111c', roughness: 0.85 });

  // Slightly deeper/warmer lip shade derived from skin
  const lipColor = new THREE.Color(preset.skinColor).lerp(
    new THREE.Color(isRobot ? '#38bdf8' : '#c95c6b'),
    isRobot ? 0.75 : 0.42,
  );
  const lipMat = new THREE.MeshPhysicalMaterial({
    color: lipColor,
    roughness: 0.38,
    clearcoat: 0.18,
    clearcoatRoughness: 0.4,
  });

  // 1. Smooth Bust (Torso + Collar + Neck)
  const { torsoGeo, neckGeo } = createSmoothBustGeometry(isSpirit);
  const torso = new THREE.Mesh(torsoGeo, shirtMat);
  root.add(torso);

  if (!isSpirit) {
    // Smooth collar rim
    const collarGeo = new THREE.TorusGeometry(0.225, 0.042, 16, 36);
    collarGeo.scale(1.12, 0.82, 1);
    const collar = new THREE.Mesh(collarGeo, secondaryMat);
    collar.rotation.x = Math.PI / 2 + 0.12;
    collar.position.set(0, -0.49, 0.02);
    root.add(collar);
  }

  if (neckGeo) {
    const neck = new THREE.Mesh(neckGeo, isRobot ? secondaryMat : skinMat);
    root.add(neck);
  }

  // 2. Head Group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.23, 0);
  root.add(headGroup);

  const headW = Math.max(0.84, Math.min(1.18, preset.headWidth));
  const headGeo = createSculptedHeadGeometry(headW, species);
  const head = new THREE.Mesh(headGeo, skinMat);
  headGroup.add(head);

  // Subtle sculpted feline/fox muzzle highlight & button nose
  if (isFeline) {
    const muzzlePatch = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 24, 20),
      secondaryMat,
    );
    muzzlePatch.scale.set(1.18, 0.78, 0.72);
    muzzlePatch.position.set(0, -0.145, 0.46);
    headGroup.add(muzzlePatch);

    const noseMat = new THREE.MeshPhysicalMaterial({
      color: '#1e1b24',
      roughness: 0.25,
      clearcoat: 0.6,
    });
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.046, 20, 16), noseMat);
    nose.scale.set(1.2, 0.8, 0.75);
    nose.position.set(0, -0.09, species === 'fox' ? 0.595 : 0.565);
    headGroup.add(nose);

    // Smooth curved whiskers
    const whiskerMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.5 });
    for (const side of [-1, 1]) {
      for (const offset of [-0.032, 0, 0.032]) {
        const wGeo = createTaperedTubeGeometry(
          [
            new THREE.Vector3(side * 0.14, -0.13 + offset * 0.7, 0.5),
            new THREE.Vector3(side * 0.26, -0.14 + offset * 1.1, 0.47),
            new THREE.Vector3(side * 0.36, -0.16 + offset * 1.6, 0.41),
          ],
          0.0055,
          0.004,
          0.0015,
          8,
          6,
        );
        headGroup.add(new THREE.Mesh(wGeo, whiskerMat));
      }
    }
  }

  // 3. Species Ears
  if (isFeline) {
    const isFox = species === 'fox';
    const outerGeo = createSmoothAnimalEar(isFox);
    const innerGeo = createSmoothAnimalEar(isFox);
    innerGeo.scale(0.62, 0.7, 0.55);

    for (const side of [-1, 1]) {
      const earGrp = new THREE.Group();
      const outer = new THREE.Mesh(outerGeo, skinMat);
      const inner = new THREE.Mesh(innerGeo, secondaryMat);
      inner.position.set(0, -0.02, 0.048);
      earGrp.add(outer, inner);
      earGrp.position.set(side * 0.34 * headW, 0.48, -0.02);
      earGrp.rotation.z = -side * (isFox ? 0.32 : 0.38);
      earGrp.rotation.x = 0.08;
      headGroup.add(earGrp);
    }
  } else if (isElf || isDemon) {
    const earGeo = createSmoothPointedEar(isElf ? 0.34 : 0.26);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, skinMat);
      ear.scale.x = side;
      ear.position.set(side * 0.47 * headW, 0.01, -0.02);
      headGroup.add(ear);
    }
  } else if (isRobot) {
    const podGeo = new THREE.CylinderGeometry(0.11, 0.12, 0.075, 28);
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(podGeo, secondaryMat);
      pod.rotation.z = Math.PI / 2;
      pod.position.set(side * 0.51 * headW, 0.0, 0);
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.075, 0.014, 12, 24),
        irisMat,
      );
      ring.rotation.y = Math.PI / 2;
      ring.position.set(side * 0.55 * headW, 0.0, 0);
      headGroup.add(pod, ring);
    }
  } else if (!isSpirit && !isAlien) {
    // Smooth organic human ears
    const earGeo = new THREE.SphereGeometry(0.088, 20, 16);
    earGeo.scale(0.55, 1.18, 0.72);
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, skinMat);
      ear.position.set(side * 0.485 * headW, -0.01, -0.02);
      ear.rotation.z = -side * 0.12;
      headGroup.add(ear);
    }
  }

  // 4. Eyes (Sculpted, Glossy, with Curved Lashes & Brows)
  const eyeScale = Math.max(0.76, Math.min(1.3, preset.eyeSize));
  const leftEye = new THREE.Group();
  const rightEye = new THREE.Group();

  if (preset.eyeStyle === 'visor') {
    const visorGeo = new THREE.CylinderGeometry(
      0.51 * headW,
      0.51 * headW,
      0.17 * eyeScale,
      36,
      1,
      true,
      -Math.PI * 0.3,
      Math.PI * 0.6,
    );
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: '#0b1120',
      roughness: 0.08,
      metalness: 0.82,
      clearcoat: 1.0,
      side: THREE.DoubleSide,
    });
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 0.04, 0.015);
    headGroup.add(visor);

    const glowGeo = new THREE.SphereGeometry(0.042 * eyeScale, 20, 16);
    glowGeo.scale(1.65, 0.62, 0.55);
    const lGlow = new THREE.Mesh(glowGeo, irisMat);
    leftEye.add(lGlow);
    leftEye.position.set(-0.16 * headW, 0.04, 0.505);

    const rGlow = new THREE.Mesh(glowGeo, irisMat);
    rightEye.add(rGlow);
    rightEye.position.set(0.16 * headW, 0.04, 0.505);
    headGroup.add(leftEye, rightEye);
  } else {
    const buildEye = (side: -1 | 1) => {
      const grp = new THREE.Group();
      const s = eyeScale;
      const isAnime = preset.eyeStyle === 'anime';
      const isCat = preset.eyeStyle === 'cat';
      const isStar = preset.eyeStyle === 'star';

      // Smooth sclera conforming slightly to face
      const white = new THREE.Mesh(new THREE.SphereGeometry(0.088 * s, 28, 22), eyeWhiteMat);
      white.scale.set(isAnime ? 1.14 : 1.06, isAnime ? 1.18 : 0.96, 0.52);
      grp.add(white);

      // Glossy iris
      const iris = new THREE.Mesh(new THREE.SphereGeometry(0.06 * s, 24, 20), irisMat);
      iris.scale.set(1.0, isAnime ? 1.12 : 1.0, 0.45);
      iris.position.set(-side * 0.005, -0.004, 0.032 * s);
      grp.add(iris);

      // Deep pupil
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.031 * s, 18, 14), pupilMat);
      pupil.scale.set(isCat ? 0.42 : 1.0, isCat ? 1.48 : 1.08, 0.45);
      pupil.position.set(-side * 0.005, -0.004, 0.05 * s);
      grp.add(pupil);

      // Dual anime catchlights
      const hl1 = new THREE.Mesh(
        new THREE.SphereGeometry((isStar ? 0.022 : 0.017) * s, 12, 10),
        highlightMat,
      );
      hl1.position.set(0.022 * s, 0.024 * s, 0.062 * s);
      const hl2 = new THREE.Mesh(new THREE.SphereGeometry(0.009 * s, 10, 8), highlightMat);
      hl2.position.set(-0.018 * s, -0.018 * s, 0.06 * s);
      grp.add(hl1, hl2);

      // Smooth curved upper eyelash arch
      const lashPts = [
        new THREE.Vector3(-0.095 * s, 0.025 * s, 0.028 * s),
        new THREE.Vector3(0, 0.092 * s, 0.048 * s),
        new THREE.Vector3(0.098 * s, 0.03 * s, 0.024 * s),
      ];
      if (side === -1) lashPts.forEach((p) => (p.x *= -1));
      const lashGeo = createTaperedTubeGeometry(lashPts, 0.008 * s, 0.016 * s, 0.006 * s, 14, 8);
      grp.add(new THREE.Mesh(lashGeo, lashMat));

      return grp;
    };

    leftEye.add(buildEye(-1));
    leftEye.position.set(-0.175 * headW, 0.035, 0.445);
    leftEye.rotation.y = -0.22;

    rightEye.add(buildEye(1));
    rightEye.position.set(0.175 * headW, 0.035, 0.445);
    rightEye.rotation.y = 0.22;

    headGroup.add(leftEye, rightEye);

    // Smooth curved eyebrows
    const browMat = new THREE.MeshStandardMaterial({
      color: preset.hairStyle === 'none' ? preset.secondaryColor : preset.hairColor,
      roughness: 0.6,
    });
    for (const side of [-1, 1]) {
      const browPts = [
        new THREE.Vector3(side * 0.09 * headW, 0.165, 0.46),
        new THREE.Vector3(side * 0.175 * headW, 0.188, 0.445),
        new THREE.Vector3(side * 0.26 * headW, 0.168, 0.405),
      ];
      const browGeo = createTaperedTubeGeometry(browPts, 0.011, 0.015, 0.007, 12, 8);
      headGroup.add(new THREE.Mesh(browGeo, browMat));
    }
  }

  // Soft cheek blush
  if (preset.blush && !isRobot) {
    const blushMat = new THREE.MeshBasicMaterial({
      color: '#fb7185',
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    const blushGeo = new THREE.CircleGeometry(0.072, 24);
    for (const side of [-1, 1]) {
      const b = new THREE.Mesh(blushGeo, blushMat);
      b.position.set(side * 0.26 * headW, -0.075, 0.448);
      b.rotation.y = side * 0.42;
      headGroup.add(b);
    }
  }

  // 5. Sculpted Mouth (Upper Lip, Lower Lip & Inner Cavity)
  const mouthZ = isFeline ? (species === 'fox' ? 0.555 : 0.525) : 0.462;
  const mouthY = isFeline ? -0.205 : -0.195;

  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, mouthY, mouthZ);
  headGroup.add(mouthGroup);

  const upperLipGeo = createTaperedTubeGeometry(
    [
      new THREE.Vector3(-0.078, 0.01, -0.012),
      new THREE.Vector3(-0.03, 0.018, 0.006),
      new THREE.Vector3(0, 0.013, 0.01),
      new THREE.Vector3(0.03, 0.018, 0.006),
      new THREE.Vector3(0.078, 0.01, -0.012),
    ],
    0.006,
    0.012,
    0.006,
    14,
    8,
  );
  const upperLip = new THREE.Mesh(upperLipGeo, lipMat);
  mouthGroup.add(upperLip);

  const lowerLipGeo = createTaperedTubeGeometry(
    [
      new THREE.Vector3(-0.072, 0.005, -0.012),
      new THREE.Vector3(0, -0.012, 0.008),
      new THREE.Vector3(0.072, 0.005, -0.012),
    ],
    0.005,
    0.013,
    0.005,
    12,
    8,
  );
  const lowerLip = new THREE.Mesh(lowerLipGeo, lipMat);
  mouthGroup.add(lowerLip);

  const mouthCavity = new THREE.Mesh(
    new THREE.SphereGeometry(0.058, 20, 14),
    darkMouthMat,
  );
  mouthCavity.scale.set(1.15, 0.14, 0.42);
  mouthCavity.position.set(0, -0.002, -0.006);
  mouthGroup.add(mouthCavity);

  // 6. Flowing Sculpted Hair (Curved Locks + Smooth Scalp Cap)
  if (preset.hairStyle !== 'none') {
    const hairGroup = new THREE.Group();
    headGroup.add(hairGroup);

    // Smooth scalp cap hugging the upper/back cranium
    const capGeo = new THREE.SphereGeometry(0.555, 40, 32, 0, Math.PI * 2, 0, Math.PI * 0.56);
    capGeo.scale(headW * 0.99, 1.05, 0.99);
    const cap = new THREE.Mesh(capGeo, hairMat);
    cap.position.set(0, 0.025, -0.02);
    cap.rotation.x = -0.18;
    hairGroup.add(cap);

    // Helper to add a smooth tapered hair lock
    const addLock = (
      pts: Array<[number, number, number]>,
      r0: number,
      r1: number,
      r2: number,
    ) => {
      const geo = createTaperedTubeGeometry(
        pts.map(([x, y, z]) => new THREE.Vector3(x * headW, y, z)),
        r0,
        r1,
        r2,
        16,
        10,
      );
      hairGroup.add(new THREE.Mesh(geo, hairMat));
    };

    // Soft layered bangs framing the forehead (for short, long, bun, curly)
    if (preset.hairStyle !== 'mohawk' && preset.hairStyle !== 'spiky') {
      const bangOffsets = [-0.34, -0.19, -0.05, 0.1, 0.24, 0.36];
      bangOffsets.forEach((bx, idx) => {
        const drop = idx === 2 || idx === 3 ? 0.24 : 0.18;
        addLock(
          [
            [bx * 0.6, 0.52, 0.18],
            [bx * 0.92, 0.42, 0.43],
            [bx * 1.02, drop, 0.48 - Math.abs(bx) * 0.18],
          ],
          0.065,
          0.075,
          0.015,
        );
      });
    }

    if (preset.hairStyle === 'short') {
      // Smooth cheek-framing side locks + tapered back volume
      for (const side of [-1, 1]) {
        addLock(
          [
            [side * 0.34, 0.44, 0.12],
            [side * 0.51, 0.18, 0.18],
            [side * 0.49, -0.12, 0.15],
          ],
          0.07,
          0.085,
          0.02,
        );
        addLock(
          [
            [side * 0.38, 0.34, -0.15],
            [side * 0.52, 0.04, -0.18],
            [side * 0.44, -0.24, -0.16],
          ],
          0.08,
          0.095,
          0.025,
        );
      }
      for (const bx of [-0.26, -0.09, 0.09, 0.26]) {
        addLock(
          [
            [bx, 0.32, -0.4],
            [bx * 1.06, -0.02, -0.52],
            [bx * 0.9, -0.34, -0.42],
          ],
          0.09,
          0.11,
          0.03,
        );
      }
    } else if (preset.hairStyle === 'long') {
      // Flowing long waves cascading past the shoulders
      for (const side of [-1, 1]) {
        addLock(
          [
            [side * 0.34, 0.44, 0.16],
            [side * 0.52, 0.1, 0.22],
            [side * 0.54, -0.34, 0.16],
            [side * 0.5, -0.78, 0.1],
          ],
          0.075,
          0.095,
          0.025,
        );
        addLock(
          [
            [side * 0.4, 0.36, -0.08],
            [side * 0.56, -0.05, -0.12],
            [side * 0.58, -0.52, -0.16],
            [side * 0.52, -0.92, -0.12],
          ],
          0.085,
          0.11,
          0.03,
        );
      }
      for (const bx of [-0.34, -0.17, 0, 0.17, 0.34]) {
        addLock(
          [
            [bx, 0.36, -0.36],
            [bx * 1.08, -0.08, -0.54],
            [bx * 1.04, -0.56, -0.52],
            [bx * 0.96, -0.98, -0.42],
          ],
          0.095,
          0.12,
          0.035,
        );
      }
    } else if (preset.hairStyle === 'bun') {
      // Sleek high bun with ribbon tie + delicate side wisps
      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.24, 32, 24), hairMat);
      bun.position.set(0, 0.67, -0.16);
      const tie = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.024, 12, 28), secondaryMat);
      tie.rotation.x = Math.PI / 2 - 0.3;
      tie.position.set(0, 0.53, -0.14);
      hairGroup.add(bun, tie);

      for (const side of [-1, 1]) {
        addLock(
          [
            [side * 0.36, 0.36, 0.18],
            [side * 0.48, 0.1, 0.24],
            [side * 0.45, -0.16, 0.22],
          ],
          0.04,
          0.045,
          0.012,
        );
      }
    } else if (preset.hairStyle === 'curly') {
      // Soft voluminous sculpted curls framing the head
      for (let i = 0; i < 16; i++) {
        const angle = (i / 16) * Math.PI * 2;
        const r = 0.52;
        const cx = Math.cos(angle) * r;
        const cz = Math.sin(angle) * r - 0.04;
        if (cz > 0.32 && Math.abs(cx) < 0.26) continue;
        const puff = new THREE.Mesh(
          new THREE.SphereGeometry(0.15 + (i % 3) * 0.025, 22, 18),
          hairMat,
        );
        puff.position.set(cx * headW, 0.32 - Math.abs(Math.sin(angle * 2)) * 0.18, cz);
        hairGroup.add(puff);
      }
      for (let i = 0; i < 8; i++) {
        const angle = (i / 8) * Math.PI * 2;
        const topPuff = new THREE.Mesh(new THREE.SphereGeometry(0.16, 22, 18), hairMat);
        topPuff.position.set(Math.cos(angle) * 0.26 * headW, 0.54, Math.sin(angle) * 0.24 - 0.04);
        hairGroup.add(topPuff);
      }
    } else if (preset.hairStyle === 'spiky') {
      // Dynamic anime-style curved swept spikes
      const spikes: Array<Array<[number, number, number]>> = [
        [[0, 0.5, 0.18], [0.04, 0.72, 0.34], [0.08, 0.84, 0.44]],
        [[-0.22, 0.48, 0.14], [-0.36, 0.7, 0.24], [-0.46, 0.82, 0.3]],
        [[0.22, 0.48, 0.14], [0.36, 0.7, 0.24], [0.46, 0.82, 0.3]],
        [[-0.36, 0.32, 0.02], [-0.56, 0.46, 0.06], [-0.66, 0.54, 0.02]],
        [[0.36, 0.32, 0.02], [0.56, 0.46, 0.06], [0.66, 0.54, 0.02]],
        [[0, 0.48, -0.14], [0, 0.74, -0.26], [0, 0.86, -0.42]],
        [[-0.24, 0.42, -0.22], [-0.4, 0.62, -0.36], [-0.5, 0.72, -0.48]],
        [[0.24, 0.42, -0.22], [0.4, 0.62, -0.36], [0.5, 0.72, -0.48]],
      ];
      spikes.forEach((pts) => addLock(pts, 0.11, 0.08, 0.012));
    } else if (preset.hairStyle === 'mohawk') {
      // Sleek curved cyber-mohawk crest
      for (let i = 0; i < 6; i++) {
        const z0 = 0.32 - i * 0.14;
        addLock(
          [
            [0, 0.48, z0],
            [0, 0.72, z0 - 0.04],
            [0, 0.86, z0 - 0.12],
          ],
          0.09,
          0.075,
          0.015,
        );
      }
    }
  }

  // 7. Smooth Headgear
  if (preset.headgear === 'horns') {
    const hornMat = new THREE.MeshPhysicalMaterial({
      color: preset.secondaryColor,
      roughness: 0.32,
      metalness: 0.25,
      clearcoat: 0.35,
    });
    for (const side of [-1, 1]) {
      const hornGeo = createTaperedTubeGeometry(
        [
          new THREE.Vector3(side * 0.24 * headW, 0.44, 0.06),
          new THREE.Vector3(side * 0.42 * headW, 0.62, 0.04),
          new THREE.Vector3(side * 0.46 * headW, 0.82, -0.06),
          new THREE.Vector3(side * 0.34 * headW, 0.94, -0.14),
        ],
        0.08,
        0.055,
        0.01,
        20,
        14,
      );
      headGroup.add(new THREE.Mesh(hornGeo, hornMat));
    }
  } else if (preset.headgear === 'halo') {
    const haloMat = new THREE.MeshPhysicalMaterial({
      color: '#fde047',
      emissive: '#facc15',
      emissiveIntensity: 0.85,
      roughness: 0.15,
      metalness: 0.5,
    });
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.35, 0.026, 16, 48), haloMat);
    halo.rotation.x = Math.PI / 2 - 0.12;
    halo.position.set(0, 0.78, -0.04);
    headGroup.add(halo);
  } else if (preset.headgear === 'crown') {
    const goldMat = new THREE.MeshPhysicalMaterial({
      color: '#facc15',
      roughness: 0.2,
      metalness: 0.85,
      clearcoat: 0.6,
    });
    const crownGroup = new THREE.Group();
    crownGroup.position.set(0, 0.58, 0.02);
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.028, 14, 36), goldMat);
    band.rotation.x = Math.PI / 2;
    crownGroup.add(band);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.16, 12), goldMat);
      tip.position.set(Math.cos(a) * 0.24, 0.09, Math.sin(a) * 0.24);
      crownGroup.add(tip);
    }
    headGroup.add(crownGroup);
  } else if (preset.headgear === 'antennae') {
    const stemMat = new THREE.MeshStandardMaterial({
      color: preset.secondaryColor,
      roughness: 0.35,
      metalness: 0.5,
    });
    const tipMat = new THREE.MeshStandardMaterial({
      color: preset.eyeColor,
      emissive: preset.eyeColor,
      emissiveIntensity: 0.9,
      roughness: 0.15,
    });
    for (const side of [-1, 1]) {
      const stemGeo = createTaperedTubeGeometry(
        [
          new THREE.Vector3(side * 0.18 * headW, 0.48, 0.02),
          new THREE.Vector3(side * 0.26 * headW, 0.66, 0.04),
          new THREE.Vector3(side * 0.34 * headW, 0.82, 0.08),
        ],
        0.02,
        0.014,
        0.01,
        12,
        8,
      );
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.052, 20, 16), tipMat);
      bulb.position.set(side * 0.34 * headW, 0.84, 0.09);
      headGroup.add(new THREE.Mesh(stemGeo, stemMat), bulb);
    }
  }

  // 8. Glasses
  if (preset.glasses !== 'none') {
    const gMat = new THREE.MeshPhysicalMaterial({
      color: preset.glasses === 'cyber' ? preset.eyeColor : '#1e293b',
      emissive: preset.glasses === 'cyber' ? preset.eyeColor : '#000000',
      emissiveIntensity: preset.glasses === 'cyber' ? 0.55 : 0,
      roughness: 0.2,
      metalness: 0.72,
    });
    if (preset.glasses === 'cyber') {
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.62 * headW, 0.11, 0.03),
        gMat,
      );
      bar.position.set(0, 0.04, 0.52);
      headGroup.add(bar);
    } else {
      const ringGeo =
        preset.glasses === 'round'
          ? new THREE.TorusGeometry(0.115, 0.014, 12, 32)
          : new THREE.TorusGeometry(0.115, 0.015, 8, 4);
      const lRim = new THREE.Mesh(ringGeo, gMat);
      lRim.position.set(-0.18 * headW, 0.035, 0.51);
      if (preset.glasses === 'square') lRim.rotation.z = Math.PI / 4;
      const rRim = lRim.clone();
      rRim.position.x = 0.18 * headW;
      const bridge = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.14 * headW, 10), gMat);
      bridge.rotation.z = Math.PI / 2;
      bridge.position.set(0, 0.045, 0.515);
      headGroup.add(lRim, rRim, bridge);
    }
  }

  // 9. Headphones
  if (preset.headphones) {
    const hpMat = new THREE.MeshPhysicalMaterial({
      color: '#38bdf8',
      roughness: 0.26,
      metalness: 0.55,
      clearcoat: 0.5,
    });
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.57 * headW, 0.034, 16, 40, Math.PI),
      hpMat,
    );
    band.position.set(0, 0.05, 0);
    const cupGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.095, 28);
    const lCup = new THREE.Mesh(cupGeo, hpMat);
    lCup.rotation.z = Math.PI / 2;
    lCup.position.set(-0.55 * headW, 0.0, 0);
    const rCup = lCup.clone();
    rCup.position.x = 0.55 * headW;
    headGroup.add(band, lCup, rCup);
  }

  return {
    root,
    headGroup,
    leftEye,
    rightEye,
    mouthGroup,
    mouthCavity,
    lowerLip,
    upperLip,
    isSpirit,
  };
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
        a.download = `${filename.replace(/[^a-z0-9-_]+/gi, '-').toLowerCase() || 'mi-avatar'}.glb`;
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
// Avatar3DCanvas Component (VRM 0.x / 1.0 + GLB + Smooth Sculpted Procedural)
// ---------------------------------------------------------------------------

interface Avatar3DCanvasProps {
  mode: '3d-custom' | '3d-file';
  preset3d: AvatarPreset3D;
  modelBuffer: ArrayBuffer | null;
  state: AvatarState;
  audioLevel: number;
  sizeClass?: string;
  interactive?: boolean;
  frameless?: boolean;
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
}: Avatar3DCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef(audioLevel);
  const stateRef = useRef(state);
  const dragRotYRef = useRef(0);
  const dragRotXRef = useRef(0);
  const draggingRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  useEffect(() => {
    audioRef.current = audioLevel;
  }, [audioLevel]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    const initW = container.clientWidth || 220;
    const initH = container.clientHeight || 220;
    const camera = new THREE.PerspectiveCamera(32, initW / initH, 0.05, 50);
    camera.position.set(0, 0.16, 2.75);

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

    // Soft studio PMREM environment for smooth skin/eye/hair shading
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.45;

    // 3-point soft portrait lighting
    const hemi = new THREE.HemisphereLight(0xfff7ed, 0x334155, 0.85);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.35);
    keyLight.position.set(2.0, 2.8, 3.2);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xbae6fd, 0.55);
    fillLight.position.set(-2.4, 1.2, 2.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-1.8, 2.0, -2.5);
    scene.add(rimLight);

    let proceduralRig: ProceduralRig | null = null;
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
            // Rotate VRM 0.x models so they face the camera (+Z)
            VRMUtils.rotateVRM0(vrm);

            // Gently relax T-pose arms into a natural portrait A-pose
            const leftArm = vrm.humanoid?.getNormalizedBoneNode('leftUpperArm');
            const rightArm = vrm.humanoid?.getNormalizedBoneNode('rightUpperArm');
            if (leftArm) leftArm.rotation.z = -1.12;
            if (rightArm) rightArm.rotation.z = 1.12;

            // Sync normalized rig to raw skeleton before measuring
            vrm.update(0);
            vrm.scene.updateMatrixWorld(true);

            // 1. Normalize scale FIRST so any VRM (meters, cm, chibi, tall) is 1.65 units tall
            const rawBox = new THREE.Box3().setFromObject(vrm.scene);
            const rawSize = rawBox.getSize(new THREE.Vector3());
            const height = rawSize.y > 0.001 ? rawSize.y : Math.max(rawSize.x, rawSize.z, 1);
            const normScale = 1.65 / height;
            vrm.scene.scale.multiplyScalar(normScale);
            vrm.scene.updateMatrixWorld(true);

            // 2. Measure scaled bounding box & find real head/face center
            const scaledBox = new THREE.Box3().setFromObject(vrm.scene);
            const scaledSize = scaledBox.getSize(new THREE.Vector3());
            const scaledCenter = scaledBox.getCenter(new THREE.Vector3());

            const rawHead =
              vrm.humanoid?.getRawBoneNode('head') ||
              vrm.humanoid?.getNormalizedBoneNode('head');

            const faceTarget = new THREE.Vector3(
              scaledCenter.x,
              scaledBox.max.y - scaledSize.y * 0.13,
              scaledCenter.z,
            );

            if (rawHead) {
              const bonePos = new THREE.Vector3();
              rawHead.getWorldPosition(bonePos);
              // Sanity-check that the head bone is in the upper half of the model
              if (bonePos.y > scaledBox.min.y + scaledSize.y * 0.55 && bonePos.y <= scaledBox.max.y + 0.1) {
                // Head bone sits near base of skull/neck; shift up ~0.09 units to center on eyes/face
                faceTarget.set(bonePos.x, bonePos.y + 0.09, bonePos.z);
              }
            }

            // 3. Center face at world origin inside pivot so 360° drag orbits the face cleanly
            const pivot = new THREE.Group();
            vrm.scene.position.sub(faceTarget);
            pivot.add(vrm.scene);

            // 4. Crisp head-and-shoulders portrait framing (works for 1.65-unit normalized VRM)
            camera.position.set(0, 0.02, frameless ? 1.12 : 0.96);
            camera.lookAt(0, 0, 0);

            // Collect raw morph targets as fallback if expressionManager lacks vowel presets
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

          // Standard GLB / GLTF (non-VRM)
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
            camera.position.set(0, 0.3, 1.3);
            camera.lookAt(0, 0.25, 0);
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
          proceduralRig = buildProceduralAvatarGroup(preset3d);
          scene.add(proceduralRig.root);
        },
      );
    } else {
      proceduralRig = buildProceduralAvatarGroup(preset3d);
      scene.add(proceduralRig.root);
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

      if (elapsed > nextBlink) {
        blinkProgress = 1;
        nextBlink = elapsed + 2.6 + Math.random() * 3.2;
      }
      if (blinkProgress > 0) {
        blinkProgress = Math.max(0, blinkProgress - dt * 8.5);
      }
      const blinkAmt = Math.sin(blinkProgress * Math.PI);

      // 1. Animate Smooth Procedural Sculpted Avatar
      if (proceduralRig) {
        proceduralRig.root.rotation.y = dragRotYRef.current;
        proceduralRig.root.rotation.x = dragRotXRef.current;
        proceduralRig.headGroup.rotation.y = Math.sin(elapsed * 0.85) * 0.09;
        proceduralRig.headGroup.rotation.x =
          Math.sin(elapsed * 1.35) * 0.035 + (curState === 'speaking' ? -lvl * 0.05 : 0);
        proceduralRig.headGroup.rotation.z = Math.sin(elapsed * 0.65) * 0.025;
        proceduralRig.root.position.y =
          Math.sin(elapsed * (proceduralRig.isSpirit ? 2.4 : 1.7)) *
          (proceduralRig.isSpirit ? 0.065 : 0.02);

        const eyeY = Math.max(0.1, 1 - blinkAmt * 0.9);
        proceduralRig.leftEye.scale.y = eyeY;
        proceduralRig.rightEye.scale.y = eyeY;

        const speaking = curState === 'speaking';
        const mouthOpen = speaking ? Math.max(0.18, lvl * 1.15) : 0.08;
        proceduralRig.mouthCavity.scale.y = mouthOpen;
        proceduralRig.mouthCavity.scale.x = 1.05 + (speaking ? lvl * 0.25 : 0);
        proceduralRig.lowerLip.position.y = speaking ? -lvl * 0.048 : 0;
        proceduralRig.upperLip.position.y = speaking ? lvl * 0.01 : 0;
      }

      // 2. Animate Loaded VRM (Official ExpressionManager + Humanoid Bones + SpringBones)
      if (loadedVrm && uploadedPivot) {
        uploadedPivot.rotation.y = dragRotYRef.current;
        uploadedPivot.rotation.x = dragRotXRef.current;

        const headBone = loadedVrm.humanoid?.getNormalizedBoneNode('head');
        const neckBone = loadedVrm.humanoid?.getNormalizedBoneNode('neck');
        const spineBone = loadedVrm.humanoid?.getNormalizedBoneNode('spine');

        if (headBone) {
          headBone.rotation.y = Math.sin(elapsed * 0.85) * 0.08;
          headBone.rotation.x =
            Math.sin(elapsed * 1.3) * 0.03 + (curState === 'speaking' ? -lvl * 0.05 : 0);
          headBone.rotation.z = Math.sin(elapsed * 0.6) * 0.025;
        }
        if (neckBone) {
          neckBone.rotation.y = Math.sin(elapsed * 0.85) * 0.04;
        }
        if (spineBone) {
          spineBone.rotation.x = Math.sin(elapsed * 1.6) * 0.015;
        }

        const expr = loadedVrm.expressionManager;
        const speaking = curState === 'speaking';
        if (expr) {
          const aaVal = speaking ? Math.min(1, lvl * 1.05) : 0;
          const ohVal = speaking ? Math.min(0.45, lvl * 0.4 * (0.5 + 0.5 * Math.sin(elapsed * 15))) : 0;
          const ihVal = speaking ? Math.min(0.35, lvl * 0.32 * (0.5 + 0.5 * Math.cos(elapsed * 11))) : 0;
          expr.setValue('aa', aaVal);
          expr.setValue('oh', ohVal);
          expr.setValue('ih', ihVal);
          expr.setValue('blink', blinkAmt);
          expr.setValue('happy', speaking ? Math.min(0.28, lvl * 0.3) : 0.12);
        } else {
          // Fallback to raw morph targets if VRM has no expressionManager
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
        // 3. Animate Standard GLB / GLTF
        uploadedPivot.rotation.y = dragRotYRef.current + Math.sin(elapsed * 0.8) * 0.1;
        uploadedPivot.rotation.x = dragRotXRef.current;
        const mouthVal = curState === 'speaking' ? Math.min(1, lvl * 1.25) : 0;
        for (const t of mouthMorphTargets) {
          if (t.mesh.morphTargetInfluences) {
            t.mesh.morphTargetInfluences[t.idx] = mouthVal;
          }
        }
        for (const t of blinkMorphTargets) {
          if (t.mesh.morphTargetInfluences) {
            t.mesh.morphTargetInfluences[t.idx] = blinkAmt;
          }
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
  }, [mode, preset3d, modelBuffer]);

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
    dragRotXRef.current = Math.max(-0.45, Math.min(0.45, dragRotXRef.current + dy * 0.008));
  }

  function onPointerUp() {
    draggingRef.current = false;
  }

  return (
    <div
      ref={containerRef}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      className={`${sizeClass} overflow-hidden ${frameless ? '' : 'rounded-full'} ${
        interactive ? 'cursor-grab touch-none active:cursor-grabbing' : ''
      }`}
    />
  );
}
