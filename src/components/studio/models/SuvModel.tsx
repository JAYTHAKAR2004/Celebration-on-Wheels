import { useMemo } from 'react';
import * as THREE from 'three';
import { WheelAssembly } from './WheelAssembly';
import type { CarModelProps } from './SedanModel';

export function SuvModel({ colorHex, metalness, roughness, clearcoat }: CarModelProps) {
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
        metalness: 0.3,
        roughness: 0.55,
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

  // Sculpted luxury flagship SUV profile (X = rear -> front, Y = height)
  const bodyGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-2.18, 0.34);
    shape.lineTo(2.14, 0.34);
    // Upright commanding nose
    shape.quadraticCurveTo(2.26, 0.42, 2.24, 0.88);
    // Long muscular hood
    shape.quadraticCurveTo(2.12, 1.0, 1.76, 1.03);
    shape.lineTo(1.0, 1.08);
    // Steep luxury SUV windshield
    shape.lineTo(0.45, 1.64);
    // Extended panoramic roofline
    shape.lineTo(-1.45, 1.64);
    // Subtle rear spoiler & tailgate
    shape.lineTo(-1.82, 1.58);
    shape.lineTo(-2.12, 1.06);
    shape.quadraticCurveTo(-2.24, 0.72, -2.18, 0.34);

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: 1.76,
      bevelEnabled: true,
      bevelThickness: 0.12,
      bevelSize: 0.08,
      bevelSegments: 6,
      curveSegments: 28,
    });
    geom.translate(0, 0, -0.88);
    geom.rotateY(-Math.PI / 2);
    geom.computeVertexNormals();
    return geom;
  }, []);

  const cabinGlassGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(0.92, 1.1);
    shape.lineTo(0.42, 1.59);
    shape.lineTo(-1.42, 1.59);
    shape.lineTo(-1.95, 1.1);
    shape.closePath();

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: 1.62,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.03,
      bevelSegments: 3,
      curveSegments: 16,
    });
    geom.translate(0, 0, -0.81);
    geom.rotateY(-Math.PI / 2);
    geom.computeVertexNormals();
    return geom;
  }, []);

  return (
    <group>
      {/* Main sculpted SUV body */}
      <mesh geometry={bodyGeometry} material={paintMaterial} castShadow receiveShadow />

      {/* Flush tinted panoramic glasshouse */}
      <mesh geometry={cabinGlassGeometry} material={glassMaterial} />

      {/* Lower protective cladding & running boards */}
      <mesh position={[0, 0.3, 0]} material={trimMaterial} castShadow>
        <boxGeometry args={[1.94, 0.12, 4.44]} />
      </mesh>
      {[-1.02, 1.02].map((x) => (
        <mesh key={`step-${x}`} position={[x, 0.28, 0]} material={trimMaterial}>
          <boxGeometry args={[0.14, 0.05, 2.15]} />
        </mesh>
      ))}

      {/* Muscular wheel arch flares */}
      {[-0.96, 0.96].map((x) =>
        [1.44, -1.44].map((z) => (
          <mesh
            key={`arch-${x}-${z}`}
            position={[x, 0.44, z]}
            rotation={[0, Math.PI / 2, 0]}
            material={trimMaterial}
          >
            <torusGeometry args={[0.47, 0.055, 10, 24, Math.PI]} />
          </mesh>
        ))
      )}

      {/* Roof Rails */}
      {[-0.66, 0.66].map((x) => (
        <mesh key={`rail-${x}`} position={[x, 1.74, -0.48]} material={chromeMaterial}>
          <boxGeometry args={[0.045, 0.045, 2.05]} />
        </mesh>
      ))}

      {/* Commanding Front Grille */}
      <mesh position={[0, 0.64, 2.27]} material={trimMaterial}>
        <boxGeometry args={[1.14, 0.42, 0.07]} />
      </mesh>
      {[0.76, 0.64, 0.52].map((y) => (
        <mesh key={`slat-${y}`} position={[0, y, 2.3]} material={chromeMaterial}>
          <boxGeometry args={[1.08, 0.025, 0.03]} />
        </mesh>
      ))}

      {/* Matrix LED Headlights */}
      {[-0.72, 0.72].map((x) => (
        <group key={`hl-${x}`} position={[x, 0.78, 2.24]}>
          <mesh material={trimMaterial}>
            <boxGeometry args={[0.38, 0.12, 0.08]} />
          </mesh>
          <mesh position={[0, -0.03, 0.03]}>
            <boxGeometry args={[0.34, 0.026, 0.03]} />
            <meshStandardMaterial
              color="#ffffff"
              emissive="#fff7e2"
              emissiveIntensity={2.2}
            />
          </mesh>
        </group>
      ))}

      {/* Full-width Rear LED Light Bar */}
      <mesh position={[0, 0.96, -2.23]}>
        <boxGeometry args={[1.76, 0.07, 0.05]} />
        <meshStandardMaterial
          color="#991b1b"
          emissive="#ef4444"
          emissiveIntensity={1.6}
        />
      </mesh>

      {/* Rear skid plate & dual exhausts */}
      <mesh position={[0, 0.36, -2.22]} material={trimMaterial}>
        <boxGeometry args={[1.56, 0.16, 0.08]} />
      </mesh>
      {[-0.58, 0.58].map((x) => (
        <mesh
          key={`ex-${x}`}
          position={[x, 0.34, -2.27]}
          rotation={[Math.PI / 2, 0, 0]}
          material={chromeMaterial}
        >
          <cylinderGeometry args={[0.055, 0.055, 0.08, 16]} />
        </mesh>
      ))}

      {/* Side Mirrors */}
      {[-1.04, 1.04].map((x) => (
        <mesh key={`mir-${x}`} position={[x, 1.11, 0.66]} material={paintMaterial} castShadow>
          <boxGeometry args={[0.22, 0.12, 0.2]} />
        </mesh>
      ))}

      {/* Chrome Door Handles */}
      {[-0.98, 0.98].map((x) =>
        [0.25, -0.75].map((z) => (
          <mesh key={`dh-${x}-${z}`} position={[x, 0.92, z]} material={chromeMaterial}>
            <boxGeometry args={[0.025, 0.038, 0.2]} />
          </mesh>
        ))
      )}

      {/* 4 Large SUV Alloy Wheels */}
      <WheelAssembly position={[-0.95, 0.42, 1.44]} radius={0.42} width={0.28} />
      <WheelAssembly position={[0.95, 0.42, 1.44]} radius={0.42} width={0.28} />
      <WheelAssembly position={[-0.95, 0.42, -1.44]} radius={0.42} width={0.28} />
      <WheelAssembly position={[0.95, 0.42, -1.44]} radius={0.42} width={0.28} />
    </group>
  );
}

