import { useMemo } from 'react';
import * as THREE from 'three';
import { WheelAssembly } from './WheelAssembly';

export interface CarModelProps {
  colorHex: string;
  metalness: number;
  roughness: number;
  clearcoat: number;
}

export function SedanModel({ colorHex, metalness, roughness, clearcoat }: CarModelProps) {
  const paintMaterial = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color(colorHex),
        metalness,
        roughness,
        clearcoat,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.45,
      }),
    [colorHex, metalness, roughness, clearcoat]
  );

  const glassMaterial = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: new THREE.Color('#090d14'),
        metalness: 0.1,
        roughness: 0.05,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        transparent: true,
        opacity: 0.92,
      }),
    []
  );

  const trimMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#131417'),
        metalness: 0.35,
        roughness: 0.48,
      }),
    []
  );

  const chromeMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#e6e9ee'),
        metalness: 0.94,
        roughness: 0.14,
      }),
    []
  );

  // Sculpted fastback executive sedan profile (X = rear -> front, Y = height)
  const bodyGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-2.16, 0.24);
    shape.lineTo(2.14, 0.24);
    // Front bumper & grille lip
    shape.quadraticCurveTo(2.26, 0.28, 2.24, 0.56);
    // Curved hood
    shape.quadraticCurveTo(2.12, 0.72, 1.75, 0.77);
    shape.lineTo(0.95, 0.85);
    // Raked windshield
    shape.lineTo(0.32, 1.32);
    // Flowing roofline
    shape.quadraticCurveTo(-0.15, 1.38, -0.58, 1.31);
    // Fastback rear glass & trunk deck
    shape.lineTo(-1.35, 0.9);
    shape.quadraticCurveTo(-1.92, 0.86, -2.14, 0.78);
    // Rear bumper
    shape.quadraticCurveTo(-2.24, 0.58, -2.16, 0.24);

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: 1.64,
      bevelEnabled: true,
      bevelThickness: 0.11,
      bevelSize: 0.07,
      bevelSegments: 6,
      curveSegments: 28,
    });
    geom.translate(0, 0, -0.82);
    geom.rotateY(-Math.PI / 2);
    geom.computeVertexNormals();
    return geom;
  }, []);

  // Tinted greenhouse glass insert
  const cabinGlassGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(0.86, 0.87);
    shape.lineTo(0.3, 1.29);
    shape.quadraticCurveTo(-0.14, 1.34, -0.54, 1.28);
    shape.lineTo(-1.28, 0.9);
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: 1.48,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.03,
      bevelSegments: 3,
      curveSegments: 16,
    });
    geom.translate(0, 0, -0.74);
    geom.rotateY(-Math.PI / 2);
    geom.computeVertexNormals();
    return geom;
  }, []);

  return (
    <group>
      {/* Main sculpted sedan body */}
      <mesh geometry={bodyGeometry} material={paintMaterial} castShadow receiveShadow />

      {/* Flush tinted greenhouse glass */}
      <mesh geometry={cabinGlassGeometry} material={glassMaterial} />

      {/* Lower aerodynamic splitter & side skirts */}
      <mesh position={[0, 0.2, 0.02]} material={trimMaterial} castShadow>
        <boxGeometry args={[1.82, 0.08, 4.38]} />
      </mesh>

      {/* Wheel arch flares */}
      {[-0.88, 0.88].map((x) =>
        [1.36, -1.36].map((z) => (
          <mesh
            key={`arch-${x}-${z}`}
            position={[x, 0.36, z]}
            rotation={[0, Math.PI / 2, 0]}
            material={trimMaterial}
          >
            <torusGeometry args={[0.39, 0.045, 10, 24, Math.PI]} />
          </mesh>
        ))
      )}

      {/* Gloss black front grille & chrome surround */}
      <mesh position={[0, 0.45, 2.25]} material={trimMaterial}>
        <boxGeometry args={[0.96, 0.25, 0.06]} />
      </mesh>
      <mesh position={[0, 0.45, 2.27]} material={chromeMaterial}>
        <boxGeometry args={[1.0, 0.025, 0.03]} />
      </mesh>
      <mesh position={[0, 0.36, 2.27]} material={chromeMaterial}>
        <boxGeometry args={[0.88, 0.02, 0.03]} />
      </mesh>

      {/* LED Projector Headlights + DRL */}
      {[-0.65, 0.65].map((x) => (
        <group key={`hl-${x}`} position={[x, 0.57, 2.21]}>
          <mesh material={trimMaterial}>
            <boxGeometry args={[0.38, 0.1, 0.08]} />
          </mesh>
          <mesh position={[0, -0.025, 0.03]}>
            <boxGeometry args={[0.34, 0.022, 0.03]} />
            <meshStandardMaterial
              color="#ffffff"
              emissive="#fff7e2"
              emissiveIntensity={2.2}
            />
          </mesh>
          <mesh position={[x > 0 ? -0.08 : 0.08, 0.015, 0.03]}>
            <sphereGeometry args={[0.028, 12, 12]} />
            <meshStandardMaterial
              color="#ffffff"
              emissive="#e0f2fe"
              emissiveIntensity={2}
            />
          </mesh>
        </group>
      ))}

      {/* Full-width LED Taillight Bar */}
      <mesh position={[0, 0.69, -2.23]}>
        <boxGeometry args={[1.64, 0.055, 0.05]} />
        <meshStandardMaterial
          color="#991b1b"
          emissive="#ef4444"
          emissiveIntensity={1.6}
        />
      </mesh>

      {/* Rear Diffuser & Dual Chrome Exhausts */}
      <mesh position={[0, 0.27, -2.22]} material={trimMaterial}>
        <boxGeometry args={[1.4, 0.14, 0.08]} />
      </mesh>
      {[-0.52, 0.52].map((x) => (
        <mesh
          key={`ex-${x}`}
          position={[x, 0.25, -2.27]}
          rotation={[Math.PI / 2, 0, 0]}
          material={chromeMaterial}
        >
          <cylinderGeometry args={[0.048, 0.048, 0.08, 16]} />
        </mesh>
      ))}

      {/* Aerodynamic Side Mirrors */}
      {[-0.95, 0.95].map((x) => (
        <mesh
          key={`mir-${x}`}
          position={[x, 0.89, 0.56]}
          rotation={[0, x > 0 ? -0.15 : 0.15, 0]}
          material={paintMaterial}
          castShadow
        >
          <boxGeometry args={[0.2, 0.09, 0.18]} />
        </mesh>
      ))}

      {/* Flush Chrome Door Handles */}
      {[-0.9, 0.9].map((x) =>
        [0.22, -0.68].map((z) => (
          <mesh key={`dh-${x}-${z}`} position={[x, 0.73, z]} material={chromeMaterial}>
            <boxGeometry args={[0.025, 0.032, 0.18]} />
          </mesh>
        ))
      )}

      {/* Shark-fin antenna */}
      <mesh position={[0, 1.4, -0.78]} rotation={[-0.35, 0, 0]} material={paintMaterial}>
        <boxGeometry args={[0.04, 0.08, 0.16]} />
      </mesh>

      {/* 4 Multi-piece Alloy Wheels */}
      <WheelAssembly position={[-0.88, 0.34, 1.36]} />
      <WheelAssembly position={[0.88, 0.34, 1.36]} />
      <WheelAssembly position={[-0.88, 0.34, -1.36]} />
      <WheelAssembly position={[0.88, 0.34, -1.36]} />
    </group>
  );
}

