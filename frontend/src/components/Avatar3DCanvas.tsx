import { PointerEvent, useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { AvatarPreset3D, AvatarSpecies } from '../lib/api';
import type { AvatarState } from './AvatarCanvas';

export const DEFAULT_PRESET_3D: AvatarPreset3D = {
  species: 'human',
  skinColor: '#f1c29b',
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
    skinColor: '#f1c29b',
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
    skinColor: '#fde0c8',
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
  mouthMesh: THREE.Mesh;
  jawMesh: THREE.Mesh;
  isSpirit: boolean;
}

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

  const skinMat = new THREE.MeshStandardMaterial({
    color: preset.skinColor,
    roughness: isRobot ? 0.25 : isSpirit ? 0.2 : 0.55,
    metalness: isRobot ? 0.72 : 0.06,
    transparent: isSpirit,
    opacity: isSpirit ? 0.84 : 1,
    emissive: isSpirit ? new THREE.Color(preset.skinColor) : new THREE.Color(0x000000),
    emissiveIntensity: isSpirit ? 0.28 : 0,
  });

  const secondaryMat = new THREE.MeshStandardMaterial({
    color: preset.secondaryColor,
    roughness: isRobot ? 0.3 : 0.6,
    metalness: isRobot ? 0.5 : 0.05,
  });

  const hairMat = new THREE.MeshStandardMaterial({
    color: preset.hairColor,
    roughness: 0.62,
    metalness: 0.08,
  });

  const shirtMat = new THREE.MeshStandardMaterial({
    color: preset.shirtColor,
    roughness: isRobot ? 0.35 : 0.7,
    metalness: isRobot ? 0.55 : 0.05,
    transparent: isSpirit,
    opacity: isSpirit ? 0.65 : 1,
  });

  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.2 });
  const irisMat = new THREE.MeshStandardMaterial({
    color: preset.eyeColor,
    roughness: 0.18,
    emissive: new THREE.Color(preset.eyeColor),
    emissiveIntensity: isRobot || isAlien || isSpirit ? 0.65 : 0.12,
  });
  const pupilMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.12 });
  const highlightMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  const darkMouthMat = new THREE.MeshStandardMaterial({ color: '#240b12', roughness: 0.85 });

  // Torso / Shoulders
  const torsoGeo = isSpirit
    ? new THREE.ConeGeometry(0.58, 0.95, 28)
    : new THREE.CylinderGeometry(0.42, 0.72, 0.72, 28);
  const torso = new THREE.Mesh(torsoGeo, shirtMat);
  torso.position.set(0, -0.82, 0);
  if (isSpirit) torso.rotation.x = Math.PI;
  root.add(torso);

  // Neck (hidden for spirit)
  if (!isSpirit) {
    const neck = new THREE.Mesh(
      new THREE.CylinderGeometry(isRobot ? 0.16 : 0.18, 0.21, 0.34, 20),
      isRobot ? secondaryMat : skinMat,
    );
    neck.position.set(0, -0.42, 0);
    root.add(neck);
  }

  // Head group
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.12, 0);
  root.add(headGroup);

  const headW = Math.max(0.82, Math.min(1.22, preset.headWidth));

  if (isRobot) {
    // Sleek rounded robotic head + glowing front visor screen
    const botHead = new THREE.Mesh(new THREE.BoxGeometry(0.94 * headW, 0.9, 0.84), skinMat);
    headGroup.add(botHead);
    const visorScreen = new THREE.Mesh(
      new THREE.BoxGeometry(0.76 * headW, 0.42, 0.08),
      new THREE.MeshStandardMaterial({
        color: '#090d16',
        roughness: 0.15,
        metalness: 0.8,
      }),
    );
    visorScreen.position.set(0, 0.08, 0.41);
    headGroup.add(visorScreen);
  } else {
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.56, 36, 32), skinMat);
    head.scale.set(0.95 * headW, isAlien ? 1.12 : 1.04, 0.96);
    headGroup.add(head);
  }

  // Species-specific ears
  if (isFeline) {
    const earGeo = new THREE.ConeGeometry(0.2, species === 'fox' ? 0.48 : 0.36, 4);
    const innerEarGeo = new THREE.ConeGeometry(0.11, species === 'fox' ? 0.34 : 0.24, 4);
    const makeAnimalEar = (sign: number) => {
      const g = new THREE.Group();
      g.position.set(sign * 0.36 * headW, 0.5, -0.02);
      g.rotation.z = -sign * 0.32;
      g.rotation.y = sign * 0.2;
      const outer = new THREE.Mesh(earGeo, skinMat);
      const inner = new THREE.Mesh(innerEarGeo, secondaryMat);
      inner.position.set(0, -0.02, 0.06);
      g.add(outer, inner);
      return g;
    };
    headGroup.add(makeAnimalEar(-1), makeAnimalEar(1));

    // Snout + nose + whiskers
    const snout = new THREE.Mesh(
      new THREE.SphereGeometry(species === 'fox' ? 0.22 : 0.18, 24, 18),
      secondaryMat,
    );
    snout.scale.set(1.15, 0.78, species === 'fox' ? 1.35 : 0.95);
    snout.position.set(0, -0.14, 0.48);
    headGroup.add(snout);

    const catNose = new THREE.Mesh(
      new THREE.ConeGeometry(0.065, 0.08, 3),
      new THREE.MeshStandardMaterial({ color: '#1e1b4b', roughness: 0.3 }),
    );
    catNose.position.set(0, -0.08, species === 'fox' ? 0.68 : 0.61);
    catNose.rotation.x = Math.PI * 0.5;
    catNose.rotation.z = Math.PI;
    headGroup.add(catNose);

    // Whiskers
    const whiskerMat = new THREE.MeshBasicMaterial({ color: '#e2e8f0' });
    const whiskerGeo = new THREE.CylinderGeometry(0.008, 0.005, 0.34, 6);
    for (const sign of [-1, 1]) {
      for (const offset of [-0.04, 0.02]) {
        const w = new THREE.Mesh(whiskerGeo, whiskerMat);
        w.position.set(sign * 0.34, -0.13 + offset, 0.47);
        w.rotation.z = Math.PI / 2 + sign * offset * 2.4;
        headGroup.add(w);
      }
    }
  } else if (isElf || isDemon) {
    // Long pointed ears
    const elfEarGeo = new THREE.ConeGeometry(0.11, 0.42, 12);
    for (const sign of [-1, 1]) {
      const ear = new THREE.Mesh(elfEarGeo, skinMat);
      ear.position.set(sign * 0.58 * headW, 0.04, -0.02);
      ear.rotation.z = -sign * (Math.PI / 2 - 0.28);
      headGroup.add(ear);
    }
  } else if (!isRobot && !isSpirit) {
    // Classic rounded ears
    const earGeo = new THREE.SphereGeometry(0.11, 16, 16);
    for (const sign of [-1, 1]) {
      const ear = new THREE.Mesh(earGeo, skinMat);
      ear.position.set(sign * 0.52 * headW, -0.02, -0.02);
      ear.scale.set(0.55, 1.0, 0.7);
      headGroup.add(ear);
    }
  }

  // Nose (for non-feline, non-robot, non-spirit)
  if (!isFeline && !isRobot && !isSpirit) {
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.14, 16), skinMat);
    nose.position.set(0, -0.04, 0.54);
    nose.rotation.x = Math.PI * 0.18;
    headGroup.add(nose);
  }

  // Cheek Blush
  if (preset.blush && !isRobot) {
    const blushMat = new THREE.MeshBasicMaterial({
      color: '#fb7185',
      transparent: true,
      opacity: 0.42,
    });
    const blushGeo = new THREE.SphereGeometry(0.095, 16, 12);
    for (const sign of [-1, 1]) {
      const b = new THREE.Mesh(blushGeo, blushMat);
      b.position.set(sign * 0.28 * headW, -0.06, 0.45);
      b.scale.set(1.2, 0.65, 0.28);
      headGroup.add(b);
    }
  }

  // Eyes (5 distinct styles!)
  const eyeS = Math.max(0.75, Math.min(1.4, preset.eyeSize));
  const eyeZ = isRobot ? 0.46 : 0.46;

  const makeEye = (x: number) => {
    const g = new THREE.Group();
    g.position.set(x * headW, 0.1, eyeZ);
    g.scale.setScalar(eyeS);

    if (preset.eyeStyle === 'visor' || isRobot) {
      const led = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.09, 6, 12), irisMat);
      led.rotation.z = Math.PI / 2;
      g.add(led);
      return g;
    }

    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.098, 22, 16), eyeWhiteMat);
    sclera.scale.set(preset.eyeStyle === 'anime' ? 1.1 : 1.0, preset.eyeStyle === 'anime' ? 1.18 : 1.0, 0.55);
    g.add(sclera);

    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.06, 18, 14), irisMat);
    iris.position.set(0, 0, 0.044);
    iris.scale.set(1, preset.eyeStyle === 'anime' ? 1.15 : 1.0, 0.4);
    g.add(iris);

    if (preset.eyeStyle === 'cat') {
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.085, 0.03), pupilMat);
      slit.position.set(0, 0, 0.06);
      g.add(slit);
    } else if (preset.eyeStyle === 'star') {
      const star = new THREE.Mesh(new THREE.OctahedronGeometry(0.036), highlightMat);
      star.position.set(0, 0, 0.062);
      g.add(star);
    } else {
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 12), pupilMat);
      pupil.position.set(0, 0, 0.06);
      pupil.scale.set(1, 1, 0.35);
      g.add(pupil);
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.014, 10, 10), highlightMat);
      glint.position.set(0.022, 0.026, 0.072);
      g.add(glint);
    }
    return g;
  };

  const leftEye = makeEye(-0.19);
  const rightEye = makeEye(0.19);
  headGroup.add(leftEye, rightEye);

  // Eyebrows (non-robot)
  if (!isRobot) {
    const browGeo = new THREE.CapsuleGeometry(0.02, 0.13, 6, 10);
    const browMat = isFeline || isAlien || isSpirit ? secondaryMat : hairMat;
    const leftBrow = new THREE.Mesh(browGeo, browMat);
    leftBrow.position.set(-0.19 * headW, 0.25, 0.47);
    leftBrow.rotation.z = Math.PI / 2 - (isDemon ? -0.22 : 0.08);
    const rightBrow = new THREE.Mesh(browGeo, browMat);
    rightBrow.position.set(0.19 * headW, 0.25, 0.47);
    rightBrow.rotation.z = Math.PI / 2 + (isDemon ? -0.22 : 0.08);
    headGroup.add(leftBrow, rightBrow);
  }

  // Animated 3D Mouth & Jaw
  const mouthZ = isFeline ? 0.56 : isRobot ? 0.44 : 0.47;
  const mouthY = isFeline ? -0.21 : -0.22;
  const mouthMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 20, 14),
    isRobot ? irisMat : darkMouthMat,
  );
  mouthMesh.position.set(0, mouthY, mouthZ);
  mouthMesh.scale.set(1.2, 0.14, 0.4);
  headGroup.add(mouthMesh);

  const jawMesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.03, 0.14, 6, 12),
    isFeline ? secondaryMat : skinMat,
  );
  jawMesh.position.set(0, mouthY - 0.04, mouthZ + 0.01);
  jawMesh.rotation.z = Math.PI / 2;
  headGroup.add(jawMesh);

  // Hair styles (7 options!)
  if (preset.hairStyle !== 'none' && !isRobot) {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.585, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.55),
      hairMat,
    );
    cap.position.set(0, 0.05, -0.02);
    cap.scale.set(0.97 * headW, 1.06, 0.99);
    headGroup.add(cap);

    if (preset.hairStyle === 'long') {
      const sideGeo = new THREE.CapsuleGeometry(0.16, 0.65, 10, 16);
      const leftHair = new THREE.Mesh(sideGeo, hairMat);
      leftHair.position.set(-0.46 * headW, -0.22, -0.1);
      const rightHair = leftHair.clone();
      rightHair.position.x = 0.46 * headW;
      const backHair = new THREE.Mesh(new THREE.CylinderGeometry(0.48 * headW, 0.56 * headW, 0.8, 24), hairMat);
      backHair.position.set(0, -0.26, -0.22);
      headGroup.add(leftHair, rightHair, backHair);
    } else if (preset.hairStyle === 'bun') {
      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.22, 20, 18), hairMat);
      bun.position.set(0, 0.62, -0.22);
      headGroup.add(bun);
    } else if (preset.hairStyle === 'curly') {
      const puffs: [number, number, number][] = [
        [-0.36, 0.42, 0.16],
        [0, 0.54, 0.2],
        [0.36, 0.42, 0.16],
        [-0.48, 0.18, 0.06],
        [0.48, 0.18, 0.06],
        [-0.22, 0.52, -0.1],
        [0.22, 0.52, -0.1],
      ];
      for (const [px, py, pz] of puffs) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 14), hairMat);
        puff.position.set(px * headW, py, pz);
        headGroup.add(puff);
      }
    } else if (preset.hairStyle === 'spiky') {
      const spikeGeo = new THREE.ConeGeometry(0.14, 0.42, 8);
      const spikes: [number, number, number, number][] = [
        [0, 0.66, 0.08, 0],
        [-0.26, 0.58, 0.05, 0.45],
        [0.26, 0.58, 0.05, -0.45],
        [-0.42, 0.42, -0.02, 0.85],
        [0.42, 0.42, -0.02, -0.85],
      ];
      for (const [sx, sy, sz, rz] of spikes) {
        const sp = new THREE.Mesh(spikeGeo, hairMat);
        sp.position.set(sx * headW, sy, sz);
        sp.rotation.z = rz;
        headGroup.add(sp);
      }
    } else if (preset.hairStyle === 'mohawk') {
      for (let i = 0; i < 5; i++) {
        const fin = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.38, 8), hairMat);
        fin.position.set(0, 0.64 - i * 0.06, 0.25 - i * 0.18);
        fin.rotation.x = -0.25 * i;
        headGroup.add(fin);
      }
    }
  }

  // Headgear / Fantasy traits (horns, halo, crown, antennae)
  if (preset.headgear === 'horns') {
    const hornMat = new THREE.MeshStandardMaterial({ color: '#1e1b4b', roughness: 0.3, metalness: 0.4 });
    for (const sign of [-1, 1]) {
      const horn = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.46, 14), hornMat);
      horn.position.set(sign * 0.34 * headW, 0.56, 0.06);
      horn.rotation.z = -sign * 0.42;
      horn.rotation.x = -0.18;
      headGroup.add(horn);
    }
  } else if (preset.headgear === 'halo') {
    const halo = new THREE.Mesh(
      new THREE.TorusGeometry(0.36, 0.032, 12, 32),
      new THREE.MeshStandardMaterial({
        color: '#fde047',
        emissive: '#facc15',
        emissiveIntensity: 0.75,
        roughness: 0.2,
      }),
    );
    halo.position.set(0, 0.76, -0.02);
    halo.rotation.x = Math.PI / 2 - 0.12;
    headGroup.add(halo);
  } else if (preset.headgear === 'crown') {
    const goldMat = new THREE.MeshStandardMaterial({ color: '#facc15', metalness: 0.75, roughness: 0.25 });
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.24, 0.14, 16, 1, true), goldMat);
    ring.position.set(0, 0.6, 0);
    headGroup.add(ring);
    for (let i = 0; i < 5; i++) {
      const angle = (i / 5) * Math.PI * 2;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 6), goldMat);
      tip.position.set(Math.cos(angle) * 0.24, 0.72, Math.sin(angle) * 0.24);
      headGroup.add(tip);
    }
  } else if (preset.headgear === 'antennae') {
    const stemMat = new THREE.MeshStandardMaterial({ color: '#64748b', metalness: 0.6, roughness: 0.3 });
    for (const sign of [-1, 1]) {
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.025, 0.34, 10), stemMat);
      stem.position.set(sign * 0.24 * headW, 0.62, 0);
      stem.rotation.z = -sign * 0.25;
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 14), irisMat);
      orb.position.set(sign * 0.3 * headW, 0.79, 0);
      headGroup.add(stem, orb);
    }
  }

  // Glasses
  if (preset.glasses !== 'none') {
    const frameMat = new THREE.MeshStandardMaterial({
      color: preset.glasses === 'cyber' ? '#38bdf8' : '#1e293b',
      emissive: preset.glasses === 'cyber' ? '#0284c7' : '#000000',
      emissiveIntensity: preset.glasses === 'cyber' ? 0.6 : 0,
      roughness: 0.25,
      metalness: 0.65,
    });
    if (preset.glasses === 'cyber') {
      const visor = new THREE.Mesh(
        new THREE.BoxGeometry(0.74 * headW, 0.18, 0.06),
        new THREE.MeshStandardMaterial({
          color: '#38bdf8',
          emissive: '#0ea5e9',
          emissiveIntensity: 0.5,
          transparent: true,
          opacity: 0.78,
        }),
      );
      visor.position.set(0, 0.1, 0.54);
      headGroup.add(visor);
    } else if (preset.glasses === 'round') {
      const ringGeo = new THREE.TorusGeometry(0.13, 0.016, 10, 24);
      const lRing = new THREE.Mesh(ringGeo, frameMat);
      lRing.position.set(-0.19 * headW, 0.1, 0.53);
      const rRing = lRing.clone();
      rRing.position.x = 0.19 * headW;
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12 * headW, 0.02, 0.02), frameMat);
      bridge.position.set(0, 0.11, 0.53);
      headGroup.add(lRing, rRing, bridge);
    } else {
      const boxRing = (x: number) => {
        const g = new THREE.Group();
        g.position.set(x * headW, 0.1, 0.53);
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.024, 0.024), frameMat);
        top.position.y = 0.1;
        const bot = top.clone();
        bot.position.y = -0.1;
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.22, 0.024), frameMat);
        l.position.x = -0.12;
        const r = l.clone();
        r.position.x = 0.12;
        g.add(top, bot, l, r);
        return g;
      };
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12 * headW, 0.02, 0.02), frameMat);
      bridge.position.set(0, 0.11, 0.53);
      headGroup.add(boxRing(-0.19), boxRing(0.19), bridge);
    }
  }

  // Headphones
  if (preset.headphones) {
    const hpMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      roughness: 0.3,
      metalness: 0.5,
    });
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.6 * headW, 0.038, 12, 32, Math.PI),
      hpMat,
    );
    band.position.set(0, 0.06, 0);
    const cupGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.1, 20);
    const lCup = new THREE.Mesh(cupGeo, hpMat);
    lCup.rotation.z = Math.PI / 2;
    lCup.position.set(-0.58 * headW, 0.0, 0);
    const rCup = lCup.clone();
    rCup.position.x = 0.58 * headW;
    headGroup.add(band, lCup, rCup);
  }

  return { root, headGroup, leftEye, rightEye, mouthMesh, jawMesh, isSpirit };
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

interface Avatar3DCanvasProps {
  mode: '3d-custom' | '3d-file';
  preset3d: AvatarPreset3D;
  modelBuffer: ArrayBuffer | null;
  state: AvatarState;
  audioLevel: number;
  sizeClass?: string;
  interactive?: boolean;
}

const MOUTH_MORPH_NAMES = [
  'jawopen',
  'mouthopen',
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
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 50);
    camera.position.set(0, 0.18, 2.75);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 220, container.clientHeight || 220);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    scene.add(new THREE.AmbientLight(0xffffff, 0.95));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(2.2, 3, 3.2);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.75);
    rimLight.position.set(-2.5, 1.5, -2.2);
    scene.add(rimLight);

    let proceduralRig: ProceduralRig | null = null;
    let uploadedRoot: THREE.Object3D | null = null;
    const mouthMorphTargets: Array<{ mesh: THREE.Mesh; idx: number }> = [];
    const blinkMorphTargets: Array<{ mesh: THREE.Mesh; idx: number }> = [];

    if (mode === '3d-file' && modelBuffer) {
      const loader = new GLTFLoader();
      loader.parse(
        modelBuffer.slice(0),
        '',
        (gltf) => {
          const obj = gltf.scene;
          const box = new THREE.Box3().setFromObject(obj);
          const size = box.getSize(new THREE.Vector3());
          const center = box.getCenter(new THREE.Vector3());
          const maxDim = Math.max(size.x, size.y, size.z) || 1;
          const scale = 1.65 / maxDim;
          obj.scale.setScalar(scale);
          obj.position.sub(center.multiplyScalar(scale));
          if (size.y > size.x * 1.6) {
            obj.position.y -= 0.42;
            camera.position.set(0, 0.35, 1.35);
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
          uploadedRoot = obj;
          scene.add(obj);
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
    let nextBlink = 2.5;
    let blinkProgress = 0;

    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();
      const lvl = Math.max(0, Math.min(1, audioRef.current));
      const curState = stateRef.current;

      if (elapsed > nextBlink) {
        blinkProgress = 1;
        nextBlink = elapsed + 2.6 + Math.random() * 3.2;
      }
      if (blinkProgress > 0) {
        blinkProgress = Math.max(0, blinkProgress - 0.14);
      }
      const blinkAmt = Math.sin(blinkProgress * Math.PI);

      if (proceduralRig) {
        proceduralRig.root.rotation.y = dragRotYRef.current;
        proceduralRig.root.rotation.x = dragRotXRef.current;
        proceduralRig.headGroup.rotation.y = Math.sin(elapsed * 0.9) * 0.1;
        proceduralRig.headGroup.rotation.x =
          Math.sin(elapsed * 1.4) * 0.04 + (curState === 'speaking' ? -lvl * 0.06 : 0);
        proceduralRig.root.position.y =
          Math.sin(elapsed * (proceduralRig.isSpirit ? 2.6 : 1.8)) *
          (proceduralRig.isSpirit ? 0.075 : 0.025);

        const eyeY = Math.max(0.12, 1 - blinkAmt * 0.88);
        proceduralRig.leftEye.scale.y = eyeY;
        proceduralRig.rightEye.scale.y = eyeY;

        const open = curState === 'speaking' ? Math.max(0.16, lvl * 1.38) : 0.14;
        proceduralRig.mouthMesh.scale.y = open;
        proceduralRig.mouthMesh.scale.x = 1.15 + (curState === 'speaking' ? lvl * 0.35 : 0);
        proceduralRig.jawMesh.position.y =
          proceduralRig.mouthMesh.position.y - 0.04 - (curState === 'speaking' ? lvl * 0.08 : 0);
      }

      if (uploadedRoot) {
        uploadedRoot.rotation.y = dragRotYRef.current + Math.sin(elapsed * 0.8) * 0.12;
        const mouthVal = curState === 'speaking' ? Math.min(1, lvl * 1.3) : 0;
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
      className={`${sizeClass} overflow-hidden rounded-full ${
        interactive ? 'cursor-grab touch-none active:cursor-grabbing' : ''
      }`}
    />
  );
}
