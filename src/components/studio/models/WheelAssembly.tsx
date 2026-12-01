export interface WheelAssemblyProps {
  position: [number, number, number];
  radius?: number;
  width?: number;
  caliperColor?: string;
}

export function WheelAssembly({
  position,
  radius = 0.34,
  width = 0.24,
  caliperColor = '#9E1B22',
}: WheelAssemblyProps) {
  const isLeft = position[0] < 0;
  const sideSign = isLeft ? -1 : 1;

  return (
    <group position={position}>
      {/* Tire tread */}
      <mesh rotation={[0, 0, Math.PI / 2]} castShadow receiveShadow>
        <cylinderGeometry args={[radius, radius, width, 40]} />
        <meshStandardMaterial color="#121214" roughness={0.86} metalness={0.08} />
      </mesh>

      {/* Rounded tire sidewall ring */}
      <mesh
        position={[sideSign * (width * 0.45), 0, 0]}
        rotation={[0, Math.PI / 2, 0]}
      >
        <torusGeometry args={[radius * 0.82, radius * 0.17, 14, 36]} />
        <meshStandardMaterial color="#151518" roughness={0.82} metalness={0.08} />
      </mesh>

      {/* Dark inner rim barrel */}
      <mesh rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[radius * 0.68, radius * 0.68, width * 0.92, 32]} />
        <meshStandardMaterial color="#1E2024" roughness={0.35} metalness={0.8} />
      </mesh>

      {/* Metallic brake disc */}
      <mesh
        position={[sideSign * (width * 0.12), 0, 0]}
        rotation={[0, 0, Math.PI / 2]}
      >
        <cylinderGeometry args={[radius * 0.54, radius * 0.54, 0.03, 28]} />
        <meshStandardMaterial color="#9CA3AF" roughness={0.3} metalness={0.92} />
      </mesh>

      {/* Painted brake caliper */}
      <mesh position={[sideSign * (width * 0.15), radius * 0.12, radius * 0.32]}>
        <boxGeometry args={[0.06, 0.14, 0.11]} />
        <meshStandardMaterial color={caliperColor} roughness={0.3} metalness={0.5} />
      </mesh>

      {/* Machined outer alloy rim lip */}
      <mesh
        position={[sideSign * (width * 0.48), 0, 0]}
        rotation={[0, Math.PI / 2, 0]}
      >
        <torusGeometry args={[radius * 0.66, 0.022, 12, 36]} />
        <meshStandardMaterial color="#D6DBE2" roughness={0.18} metalness={0.92} />
      </mesh>

      {/* Gold center cap */}
      <mesh
        position={[sideSign * (width * 0.49), 0, 0]}
        rotation={[0, 0, Math.PI / 2]}
      >
        <cylinderGeometry args={[radius * 0.15, radius * 0.15, 0.03, 20]} />
        <meshStandardMaterial color="#C7A56B" roughness={0.22} metalness={0.88} />
      </mesh>

      {/* 5 Twin Machined Alloy Spokes */}
      {[0, 1, 2, 3, 4].map((i) => {
        const angle = (i * Math.PI * 2) / 5;
        return (
          <group key={i} rotation={[angle, 0, 0]}>
            <mesh position={[sideSign * (width * 0.46), radius * 0.34, 0.028]}>
              <boxGeometry args={[0.026, radius * 0.56, 0.024]} />
              <meshStandardMaterial color="#E2E6EC" roughness={0.16} metalness={0.94} />
            </mesh>
            <mesh position={[sideSign * (width * 0.46), radius * 0.34, -0.028]}>
              <boxGeometry args={[0.026, radius * 0.56, 0.024]} />
              <meshStandardMaterial color="#E2E6EC" roughness={0.16} metalness={0.94} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

