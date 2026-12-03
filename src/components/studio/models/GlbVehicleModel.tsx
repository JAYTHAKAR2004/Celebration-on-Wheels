import { useEffect, useMemo } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import type { CarModelProps } from './SedanModel';

interface GlbVehicleModelProps extends CarModelProps {
  url: string;
  targetLength?: number;
}

const PAINT_NAME_HINTS = [
  'paint',
  'body',
  'car_paint',
  'carpaint',
  'exterior',
  'chassis_paint',
  'shell',
];

function isPaintMaterial(name: string): boolean {
  const lower = name.toLowerCase();
  return PAINT_NAME_HINTS.some((hint) => lower.includes(hint));
}

export function GlbVehicleModel({
  url,
  targetLength = 4.45,
  colorHex,
  metalness,
  roughness,
  clearcoat,
}: GlbVehicleModelProps) {
  const { scene } = useGLTF(url);

  // Compute scale & centering offset without cloning heavy GPU textures/buffers
  const transform = useMemo(() => {
    const box = new THREE.Box3().setFromObject(scene);
    const size = new THREE.Vector3();
    box.getSize(size);
    const maxHoriz = Math.max(size.x, size.z, 0.001);
    const scale = targetLength / maxHoriz;

    const center = new THREE.Vector3();
    box.getCenter(center);

    return {
      scale,
      position: [
        -center.x * scale,
        -box.min.y * scale,
        -center.z * scale,
      ] as [number, number, number],
    };
  }, [scene, targetLength]);

  useEffect(() => {
    const targetColor = new THREE.Color(colorHex);
    scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const materials = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];

      materials.forEach((mat) => {
        if (!mat) return;
        if (
          isPaintMaterial(mat.name || '') ||
          isPaintMaterial(mesh.name || '')
        ) {
          const stdMat = mat as THREE.MeshStandardMaterial & {
            clearcoat?: number;
          };
          if (stdMat.color) {
            stdMat.color.copy(targetColor);
          }
          if (typeof stdMat.metalness === 'number') {
            stdMat.metalness = metalness;
          }
          if (typeof stdMat.roughness === 'number') {
            stdMat.roughness = roughness;
          }
          if (typeof stdMat.clearcoat === 'number') {
            stdMat.clearcoat = clearcoat;
          }
          stdMat.needsUpdate = true;
        }
      });
    });
  }, [scene, colorHex, metalness, roughness, clearcoat]);

  return (
    <group position={transform.position} scale={transform.scale}>
      <primitive object={scene} />
    </group>
  );
}
