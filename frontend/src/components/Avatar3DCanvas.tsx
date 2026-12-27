import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { AvatarPreset3D } from '../lib/api';
import type { AvatarState } from './AvatarCanvas';

export const DEFAULT_PRESET_3D: AvatarPreset3D = {
  skinColor: '#f1c29b',
  hairStyle: 'short',
  hairColor: '#241c1a',
  eyeColor: '#2563eb',
  glasses: 'none',
  shirtColor: '#0ea5e9',
  headphones: false,
};

interface ProceduralRig {
  root: THREE.Group;
  headGroup: THREE.Group;
  leftEye: THREE.Group;
  rightEye: THREE.Group;
  mouthMesh: THREE.Mesh;
  jawMesh: THREE.Mesh;
}

export function buildProceduralAvatarGroup(preset: AvatarPreset3D): ProceduralRig {
  const root = new THREE.Group();
  root.name = 'Avatar3D';

  const skinMat = new THREE.MeshStandardMaterial({
    color: preset.skinColor,
    roughness: 0.55,
    metalness: 0.05,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: preset.hairColor,
    roughness: 0.65,
    metalness: 0.08,
  });
  const shirtMat = new THREE.MeshStandardMaterial({
    color: preset.shirtColor,
    roughness: 0.7,
    metalness: 0.05,
  });
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.25 });
  const irisMat = new THREE.MeshStandardMaterial({ color: preset.eyeColor, roughness: 0.2 });
  const pupilMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.15 });
  const darkMouthMat = new THREE.MeshStandardMaterial({ color: '#2b0d14', roughness: 0.8 });

  // Shoulders & shirt
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.72, 0.72, 28), shirtMat);
  torso.position.set(0, -0.82, 0);
  root.add(torso);

  // Neck
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.34, 20), skinMat);
  neck.position.set(0, -0.42, 0);
  root.add(neck);

  // Head group (for gentle breathing/nodding)
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.12, 0);
  root.add(headGroup);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.56, 36, 32), skinMat);
  head.scale.set(0.94, 1.05, 0.96);
  headGroup.add(head);

  // Ears
  const earGeo = new THREE.SphereGeometry(0.11, 16, 16);
  const leftEar = new THREE.Mesh(earGeo, skinMat);
  leftEar.position.set(-0.52, -0.02, -0.02);
  leftEar.scale.set(0.55, 1.0, 0.7);
  headGroup.add(leftEar);

  const rightEar = leftEar.clone();
  rightEar.position.x = 0.52;
  headGroup.add(rightEar);

  // Nose
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.16, 16), skinMat);
  nose.position.set(0, -0.03, 0.54);
  nose.rotation.x = Math.PI * 0.18;
  headGroup.add(nose);

  // Eyes
  const makeEye = (x: number) => {
    const g = new THREE.Group();
    g.position.set(x, 0.1, 0.45);
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.095, 20, 16), eyeWhiteMat);
    sclera.scale.set(1, 1, 0.55);
    g.add(sclera);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.055, 18, 14), irisMat);
    iris.position.set(0, 0, 0.042);
    iris.scale.set(1, 1, 0.4);
    g.add(iris);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.028, 14, 12), pupilMat);
    pupil.position.set(0, 0, 0.058);
    pupil.scale.set(1, 1, 0.35);
    g.add(pupil);
    return g;
  };
  const leftEye = makeEye(-0.19);
  const rightEye = makeEye(0.19);
  headGroup.add(leftEye, rightEye);

  // Eyebrows
  const browGeo = new THREE.CapsuleGeometry(0.022, 0.13, 6, 10);
  const leftBrow = new THREE.Mesh(browGeo, hairMat);
  leftBrow.position.set(-0.19, 0.24, 0.47);
  leftBrow.rotation.z = Math.PI / 2 - 0.08;
  headGroup.add(leftBrow);

  const rightBrow = new THREE.Mesh(browGeo, hairMat);
  rightBrow.position.set(0.19, 0.24, 0.47);
  rightBrow.rotation.z = Math.PI / 2 + 0.08;
  headGroup.add(rightBrow);

  // Mouth cavity + animated lower jaw/chin lip
  const mouthMesh = new THREE.Mesh(new THREE.SphereGeometry(0.12, 20, 14), darkMouthMat);
  mouthMesh.position.set(0, -0.22, 0.47);
  mouthMesh.scale.set(1.25, 0.14, 0.4);
  headGroup.add(mouthMesh);

  const jawMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.14, 6, 12), skinMat);
  jawMesh.position.set(0, -0.26, 0.48);
  jawMesh.rotation.z = Math.PI / 2;
  headGroup.add(jawMesh);

  // Hair styles
  if (preset.hairStyle !== 'none') {
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.585, 32, 24, 0, Math.PI * 2, 0, Math.PI * 0.56),
      hairMat,
    );
    cap.position.set(0, 0.05, -0.02);
    cap.scale.set(0.96, 1.06, 0.99);
    headGroup.add(cap);

    if (preset.hairStyle === 'long') {
      const sideGeo = new THREE.CapsuleGeometry(0.16, 0.62, 10, 16);
      const leftHair = new THREE.Mesh(sideGeo, hairMat);
      leftHair.position.set(-0.46, -0.22, -0.1);
      const rightHair = leftHair.clone();
      rightHair.position.x = 0.46;
      const backHair = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.56, 0.78, 24), hairMat);
      backHair.position.set(0, -0.26, -0.22);
      headGroup.add(leftHair, rightHair, backHair);
    } else if (preset.hairStyle === 'bun') {
      const bun = new THREE.Mesh(new THREE.SphereGeometry(0.22, 20, 18), hairMat);
      bun.position.set(0, 0.62, -0.22);
      headGroup.add(bun);
    } else if (preset.hairStyle === 'curly') {
      const puffPositions: [number, number, number][] = [
        [-0.36, 0.42, 0.16],
        [0, 0.54, 0.2],
        [0.36, 0.42, 0.16],
        [-0.48, 0.18, 0.06],
        [0.48, 0.18, 0.06],
        [-0.22, 0.52, -0.1],
        [0.22, 0.52, -0.1],
      ];
      for (const [px, py, pz] of puffPositions) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 14), hairMat);
        puff.position.set(px, py, pz);
        headGroup.add(puff);
      }
    }
  }

  // Glasses
  if (preset.glasses !== 'none') {
    const frameMat = new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.3,
      metalness: 0.6,
    });
    if (preset.glasses === 'round') {
      const ringGeo = new THREE.TorusGeometry(0.13, 0.016, 10, 24);
      const lRing = new THREE.Mesh(ringGeo, frameMat);
      lRing.position.set(-0.19, 0.1, 0.52);
      const rRing = lRing.clone();
      rRing.position.x = 0.19;
      headGroup.add(lRing, rRing);
    } else {
      const boxRing = (x: number) => {
        const g = new THREE.Group();
        g.position.set(x, 0.1, 0.52);
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.025, 0.025), frameMat);
        top.position.y = 0.1;
        const bot = top.clone();
        bot.position.y = -0.1;
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.22, 0.025), frameMat);
        l.position.x = -0.12;
        const r = l.clone();
        r.position.x = 0.12;
        g.add(top, bot, l, r);
        return g;
      };
      headGroup.add(boxRing(-0.19), boxRing(0.19));
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.022, 0.022), frameMat);
    bridge.position.set(0, 0.11, 0.52);
    headGroup.add(bridge);
  }

  // Headphones
  if (preset.headphones) {
    const hpMat = new THREE.MeshStandardMaterial({
      color: '#38bdf8',
      roughness: 0.3,
      metalness: 0.5,
    });
    const band = new THREE.Mesh(
      new THREE.TorusGeometry(0.6, 0.04, 12, 32, Math.PI),
      hpMat,
    );
    band.position.set(0, 0.05, 0);
    const cupGeo = new THREE.CylinderGeometry(0.15, 0.15, 0.1, 20);
    const lCup = new THREE.Mesh(cupGeo, hpMat);
    lCup.rotation.z = Math.PI / 2;
    lCup.position.set(-0.58, 0.0, 0);
    const rCup = lCup.clone();
    rCup.position.x = 0.58;
    headGroup.add(band, lCup, rCup);
  }

  return { root, headGroup, leftEye, rightEye, mouthMesh, jawMesh };
}

/**
 * Exports the user's custom-built procedural 3D avatar as a downloadable .glb binary file.
 */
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
}: Avatar3DCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef(audioLevel);
  const stateRef = useRef(state);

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
    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    camera.position.set(0, 0.18, 2.55);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth || 200, container.clientHeight || 200);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    // 3-point studio lighting
    scene.add(new THREE.AmbientLight(0xffffff, 0.9));
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    keyLight.position.set(2, 3, 3);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
    rimLight.position.set(-2.5, 1.5, -2);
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
          // Frame slightly upward toward head for full-body VRM/GLB models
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
          // Fallback to procedural avatar if GLB/VRM fails to parse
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

      // Blink timer
      if (elapsed > nextBlink) {
        blinkProgress = 1;
        nextBlink = elapsed + 2.6 + Math.random() * 3.2;
      }
      if (blinkProgress > 0) {
        blinkProgress = Math.max(0, blinkProgress - 0.14);
      }
      const blinkAmt = Math.sin(blinkProgress * Math.PI);

      if (proceduralRig) {
        proceduralRig.headGroup.rotation.y = Math.sin(elapsed * 0.9) * 0.1;
        proceduralRig.headGroup.rotation.x =
          Math.sin(elapsed * 1.4) * 0.04 + (curState === 'speaking' ? -lvl * 0.06 : 0);
        proceduralRig.root.position.y = Math.sin(elapsed * 1.8) * 0.025;

        const eyeY = Math.max(0.12, 1 - blinkAmt * 0.88);
        proceduralRig.leftEye.scale.y = eyeY;
        proceduralRig.rightEye.scale.y = eyeY;

        const open = curState === 'speaking' ? Math.max(0.16, lvl * 1.35) : 0.14;
        proceduralRig.mouthMesh.scale.y = open;
        proceduralRig.mouthMesh.scale.x = 1.15 + (curState === 'speaking' ? lvl * 0.35 : 0);
        proceduralRig.jawMesh.position.y = -0.26 - (curState === 'speaking' ? lvl * 0.08 : 0);
      }

      if (uploadedRoot) {
        uploadedRoot.rotation.y = Math.sin(elapsed * 0.8) * 0.12;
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

  return <div ref={containerRef} className={`${sizeClass} overflow-hidden rounded-full`} />;
}
