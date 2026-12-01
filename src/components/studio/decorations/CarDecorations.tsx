import { useMemo } from 'react';
import * as THREE from 'three';
import type { CarType, OccasionId, PackageTier } from '../../../types/booking';
import { VEHICLE_ATTACHMENTS, type Vec3 } from '../models/modelConfig';

interface CarDecorationsProps {
  carType: CarType;
  occasion: OccasionId;
  packageTier: PackageTier;
}

function SatinRibbonTube({
  points,
  color,
  radius = 0.016,
}: {
  points: Vec3[];
  color: string;
  radius?: number;
}) {
  const geometry = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(...p))
    );
    return new THREE.TubeGeometry(curve, 24, radius, 8, false);
  }, [points, radius]);

  return (
    <mesh geometry={geometry} castShadow>
      <meshPhysicalMaterial
        color={color}
        roughness={0.32}
        metalness={0.18}
        clearcoat={0.4}
      />
    </mesh>
  );
}

function RibbonBow({ position, color }: { position: Vec3; color: string }) {
  return (
    <group position={position}>
      <mesh rotation={[0.2, 0.3, 0.5]} position={[-0.08, 0.02, 0]}>
        <torusGeometry args={[0.065, 0.022, 10, 20]} />
        <meshStandardMaterial color={color} roughness={0.35} />
      </mesh>
      <mesh rotation={[0.2, -0.3, -0.5]} position={[0.08, 0.02, 0]}>
        <torusGeometry args={[0.065, 0.022, 10, 20]} />
        <meshStandardMaterial color={color} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.02, 0]}>
        <sphereGeometry args={[0.035, 12, 12]} />
        <meshStandardMaterial color={color} roughness={0.3} />
      </mesh>
    </group>
  );
}

function TetheredBalloon({
  anchor,
  offset,
  color,
  scale = 1,
  heart = false,
}: {
  anchor: Vec3;
  offset: Vec3;
  color: string;
  scale?: number;
  heart?: boolean;
}) {
  const top: Vec3 = [
    anchor[0] + offset[0],
    anchor[1] + offset[1],
    anchor[2] + offset[2],
  ];

  const stringGeom = useMemo(() => {
    const curve = new THREE.LineCurve3(
      new THREE.Vector3(...anchor),
      new THREE.Vector3(...top)
    );
    return new THREE.TubeGeometry(curve, 4, 0.003, 6, false);
  }, [anchor, top]);

  const heartGeom = useMemo(() => {
    if (!heart) return null;
    const s = new THREE.Shape();
    s.moveTo(0, -0.1);
    s.bezierCurveTo(-0.14, -0.02, -0.14, 0.14, 0, 0.07);
    s.bezierCurveTo(0.14, 0.14, 0.14, -0.02, 0, -0.1);
    const g = new THREE.ExtrudeGeometry(s, {
      depth: 0.06,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 4,
    });
    g.center();
    return g;
  }, [heart]);

  return (
    <group>
      <mesh geometry={stringGeom}>
        <meshStandardMaterial color="#b4b4b4" roughness={0.7} />
      </mesh>
      {heart && heartGeom ? (
        <mesh position={top} geometry={heartGeom} scale={scale} castShadow>
          <meshPhysicalMaterial
            color={color}
            roughness={0.18}
            metalness={0.35}
            clearcoat={0.95}
          />
        </mesh>
      ) : (
        <mesh position={top} scale={[0.9 * scale, 1.08 * scale, 0.9 * scale]} castShadow>
          <sphereGeometry args={[0.14, 24, 24]} />
          <meshPhysicalMaterial
            color={color}
            roughness={0.18}
            metalness={0.28}
            clearcoat={0.9}
          />
        </mesh>
      )}
    </group>
  );
}

function FlowerCluster({
  position,
  primaryColor,
  secondaryColor,
  scale = 1,
}: {
  position: Vec3;
  primaryColor: string;
  secondaryColor: string;
  scale?: number;
}) {
  return (
    <group position={position} scale={scale}>
      {/* Foliage leaves */}
      {[0, 1.2, 2.4, 3.6, 4.8].map((a, i) => (
        <mesh
          key={i}
          position={[Math.cos(a) * 0.07, -0.01, Math.sin(a) * 0.07]}
          rotation={[0.2, a, 0.3]}
        >
          <boxGeometry args={[0.07, 0.012, 0.035]} />
          <meshStandardMaterial color="#2D5A3C" roughness={0.65} />
        </mesh>
      ))}
      {/* Main blossoms */}
      <mesh position={[0, 0.03, 0]} castShadow>
        <dodecahedronGeometry args={[0.055, 1]} />
        <meshStandardMaterial color={primaryColor} roughness={0.45} />
      </mesh>
      <mesh position={[0.05, 0.015, 0.03]} castShadow>
        <dodecahedronGeometry args={[0.04, 1]} />
        <meshStandardMaterial color={secondaryColor} roughness={0.45} />
      </mesh>
      <mesh position={[-0.045, 0.015, -0.03]} castShadow>
        <dodecahedronGeometry args={[0.038, 1]} />
        <meshStandardMaterial color={secondaryColor} roughness={0.45} />
      </mesh>
    </group>
  );
}

function TeddyBear({ position, scale = 1 }: { position: Vec3; scale?: number }) {
  return (
    <group position={position} scale={scale}>
      {/* Body */}
      <mesh position={[0, 0.09, 0]} castShadow>
        <sphereGeometry args={[0.085, 18, 18]} />
        <meshStandardMaterial color="#C69C6D" roughness={0.85} />
      </mesh>
      {/* Head */}
      <mesh position={[0, 0.21, 0.01]} castShadow>
        <sphereGeometry args={[0.068, 18, 18]} />
        <meshStandardMaterial color="#C69C6D" roughness={0.85} />
      </mesh>
      {/* Ears */}
      <mesh position={[-0.05, 0.27, 0]}>
        <sphereGeometry args={[0.025, 12, 12]} />
        <meshStandardMaterial color="#C69C6D" roughness={0.85} />
      </mesh>
      <mesh position={[0.05, 0.27, 0]}>
        <sphereGeometry args={[0.025, 12, 12]} />
        <meshStandardMaterial color="#C69C6D" roughness={0.85} />
      </mesh>
      {/* Muzzle */}
      <mesh position={[0, 0.195, 0.065]}>
        <sphereGeometry args={[0.026, 12, 12]} />
        <meshStandardMaterial color="#EBD6BC" roughness={0.8} />
      </mesh>
      {/* Bow tie */}
      <mesh position={[0, 0.145, 0.072]}>
        <boxGeometry args={[0.055, 0.022, 0.015]} />
        <meshStandardMaterial color="#8FB8C9" roughness={0.4} />
      </mesh>
    </group>
  );
}

function MountedBanner({
  position,
  rotation = [0, 0, 0],
  text,
  bgColor = '#151515',
  textColor = '#F5F1E9',
}: {
  position: Vec3;
  rotation?: Vec3;
  text: string;
  bgColor?: string;
  textColor?: string;
}) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, 512, 128);
      ctx.strokeStyle = '#C7A56B';
      ctx.lineWidth = 6;
      ctx.strokeRect(8, 8, 496, 112);
      ctx.fillStyle = textColor;
      ctx.font = 'bold 38px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 256, 66);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }, [text, bgColor, textColor]);

  return (
    <mesh position={position} rotation={rotation} castShadow>
      <boxGeometry args={[0.92, 0.23, 0.024]} />
      <meshStandardMaterial map={texture} roughness={0.35} metalness={0.2} />
    </mesh>
  );
}

export function CarDecorations({
  carType,
  occasion,
  packageTier,
}: CarDecorationsProps) {
  const att = VEHICLE_ATTACHMENTS[carType];
  const isStandardOrAbove = packageTier === 'tier2' || packageTier === 'tier3';
  const isPremium = packageTier === 'tier3';

  const ribbonColor =
    occasion === 'anniversary'
      ? '#9E1B22'
      : occasion === 'new-baby'
        ? '#8FB8C9'
        : '#C7A56B';

  const balloonColors =
    occasion === 'birthday'
      ? ['#C7A56B', '#E05A47', '#3B82F6', '#F4F1EA']
      : occasion === 'anniversary'
        ? ['#9E1B22', '#D46A7E', '#C7A56B', '#F5E6E8']
        : ['#A7D8DE', '#F4C2C2', '#CBE4C4', '#F5F1E9'];

  const bannerText =
    occasion === 'birthday'
      ? 'HAPPY BIRTHDAY'
      : occasion === 'anniversary'
        ? 'HAPPY ANNIVERSARY'
        : occasion === 'wedding'
          ? 'JUST MARRIED'
          : 'WELCOME BABY';

  return (
    <group>
      {/* 1. Satin Bonnet V-Ribbon & Center Bow (All Occasions & Tiers) */}
      <SatinRibbonTube
        points={[
          [att.bonnetFront[0], att.bonnetFront[1] + 0.02, att.bonnetFront[2]],
          [att.bonnetLeft[0], att.bonnetLeft[1] + 0.02, att.bonnetLeft[2]],
          [att.mirrorLeft[0] * 0.92, att.mirrorLeft[1] + 0.02, att.mirrorLeft[2]],
        ]}
        color={ribbonColor}
        radius={isPremium ? 0.02 : 0.015}
      />
      <SatinRibbonTube
        points={[
          [att.bonnetFront[0], att.bonnetFront[1] + 0.02, att.bonnetFront[2]],
          [att.bonnetRight[0], att.bonnetRight[1] + 0.02, att.bonnetRight[2]],
          [att.mirrorRight[0] * 0.92, att.mirrorRight[1] + 0.02, att.mirrorRight[2]],
        ]}
        color={ribbonColor}
        radius={isPremium ? 0.02 : 0.015}
      />
      <RibbonBow
        position={[att.bonnetFront[0], att.bonnetFront[1] + 0.03, att.bonnetFront[2] - 0.05]}
        color={ribbonColor}
      />
      <RibbonBow position={[att.mirrorLeft[0], att.mirrorLeft[1] + 0.05, att.mirrorLeft[2]]} color={ribbonColor} />
      <RibbonBow position={[att.mirrorRight[0], att.mirrorRight[1] + 0.05, att.mirrorRight[2]]} color={ribbonColor} />

      {/* 2. Door Handle Rosettes / Bows on Premium */}
      {isPremium &&
        [att.doorFrontLeft, att.doorFrontRight, att.doorRearLeft, att.doorRearRight].map(
          (pos, idx) =>
            occasion === 'wedding' || occasion === 'anniversary' ? (
              <FlowerCluster
                key={`door-fl-${idx}`}
                position={pos}
                primaryColor={occasion === 'wedding' ? '#F5F1E9' : '#9E1B22'}
                secondaryColor="#C7A56B"
                scale={0.75}
              />
            ) : (
              <RibbonBow key={`door-bow-${idx}`} position={pos} color={ribbonColor} />
            )
        )}

      {/* 3. Balloons (Birthday, Anniversary Hearts, New Baby Pastel) */}
      {occasion !== 'wedding' && (
        <group>
          {/* Tier 1+: Mirror balloons */}
          <TetheredBalloon
            anchor={att.mirrorLeft}
            offset={[-0.18, 0.55, -0.05]}
            color={balloonColors[0]}
            heart={occasion === 'anniversary'}
          />
          <TetheredBalloon
            anchor={att.mirrorRight}
            offset={[0.18, 0.58, -0.05]}
            color={balloonColors[1]}
            heart={occasion === 'anniversary'}
          />

          {/* Tier 2+: Roof & Trunk Balloon Clusters */}
          {isStandardOrAbove && (
            <>
              <TetheredBalloon
                anchor={att.roofCenter}
                offset={[-0.22, 0.52, 0]}
                color={balloonColors[2]}
                heart={occasion === 'anniversary'}
              />
              <TetheredBalloon
                anchor={att.roofCenter}
                offset={[0.18, 0.62, -0.08]}
                color={balloonColors[0]}
                heart={occasion === 'anniversary'}
              />
              <TetheredBalloon
                anchor={att.trunkCenter}
                offset={[0, 0.54, -0.1]}
                color={balloonColors[3]}
                heart={occasion === 'anniversary'}
              />
            </>
          )}

          {/* Tier 3: Elaborate Additional Balloons */}
          {isPremium && (
            <>
              <TetheredBalloon
                anchor={att.roofRear}
                offset={[-0.35, 0.48, -0.12]}
                color={balloonColors[1]}
                heart={occasion === 'anniversary'}
                scale={0.9}
              />
              <TetheredBalloon
                anchor={att.roofRear}
                offset={[0.35, 0.52, -0.12]}
                color={balloonColors[2]}
                heart={occasion === 'anniversary'}
                scale={0.95}
              />
              <TetheredBalloon
                anchor={att.trunkCenter}
                offset={[-0.32, 0.46, -0.15]}
                color={balloonColors[0]}
                heart={occasion === 'anniversary'}
                scale={0.85}
              />
              <TetheredBalloon
                anchor={att.trunkCenter}
                offset={[0.32, 0.48, -0.15]}
                color={balloonColors[3]}
                heart={occasion === 'anniversary'}
                scale={0.85}
              />
            </>
          )}
        </group>
      )}

      {/* 4. Wedding & Anniversary Florals */}
      {(occasion === 'wedding' || occasion === 'anniversary') && (
        <group>
          <FlowerCluster
            position={att.bonnetCenter}
            primaryColor={occasion === 'wedding' ? '#F5F1E9' : '#9E1B22'}
            secondaryColor={occasion === 'wedding' ? '#D48C84' : '#F4C2C2'}
            scale={isPremium ? 1.45 : 1.1}
          />
          <FlowerCluster
            position={att.bonnetLeft}
            primaryColor={occasion === 'wedding' ? '#F5F1E9' : '#9E1B22'}
            secondaryColor="#C7A56B"
            scale={0.95}
          />
          <FlowerCluster
            position={att.bonnetRight}
            primaryColor={occasion === 'wedding' ? '#F5F1E9' : '#9E1B22'}
            secondaryColor="#C7A56B"
            scale={0.95}
          />
          {isStandardOrAbove && (
            <>
              <FlowerCluster
                position={att.trunkCenter}
                primaryColor={occasion === 'wedding' ? '#F5F1E9' : '#9E1B22'}
                secondaryColor="#D48C84"
                scale={1.1}
              />
              <FlowerCluster
                position={att.roofFront}
                primaryColor={occasion === 'wedding' ? '#F5F1E9' : '#9E1B22'}
                secondaryColor="#C7A56B"
                scale={0.9}
              />
            </>
          )}
          {isPremium && (
            <>
              <FlowerCluster
                position={att.roofCenter}
                primaryColor="#F5F1E9"
                secondaryColor="#D48C84"
                scale={1.05}
              />
              <FlowerCluster
                position={att.roofRear}
                primaryColor="#F5F1E9"
                secondaryColor="#C7A56B"
                scale={1.0}
              />
            </>
          )}
        </group>
      )}

      {/* 5. New Baby Teddy Bear Centerpiece */}
      {occasion === 'new-baby' && (
        <group>
          <TeddyBear position={att.bonnetCenter} scale={1.1} />
          {isStandardOrAbove && (
            <TeddyBear
              position={[att.bonnetLeft[0] * 0.7, att.bonnetLeft[1], att.bonnetLeft[2]]}
              scale={0.85}
            />
          )}
          {isPremium && (
            <TeddyBear
              position={[att.bonnetRight[0] * 0.7, att.bonnetRight[1], att.bonnetRight[2]]}
              scale={0.85}
            />
          )}
        </group>
      )}

      {/* 6. Occasion Banner / Just Married Board (Standard/Royal & Premium/Grand) */}
      {isStandardOrAbove && (
        <MountedBanner
          position={[att.rearBoard[0], att.rearBoard[1] + 0.14, att.rearBoard[2] - 0.04]}
          rotation={[0, Math.PI, 0]}
          text={bannerText}
        />
      )}

      {/* 7. Warm Decorative LED Fairy Lights (Standard/Royal & Premium/Grand) */}
      {isStandardOrAbove && (
        <group>
          {[-0.65, -0.32, 0, 0.32, 0.65].map((x, idx) => (
            <mesh
              key={`led-hood-${idx}`}
              position={[x, att.bonnetFront[1] + 0.03, att.bonnetFront[2] - 0.25]}
            >
              <sphereGeometry args={[0.018, 10, 10]} />
              <meshStandardMaterial
                color="#FFF3C4"
                emissive="#FBBF24"
                emissiveIntensity={2.8}
              />
            </mesh>
          ))}
          {isPremium &&
            [-0.45, 0, 0.45].map((x, idx) => (
              <mesh
                key={`led-roof-${idx}`}
                position={[x, att.roofCenter[1] + 0.03, att.roofCenter[2]]}
              >
                <sphereGeometry args={[0.02, 10, 10]} />
                <meshStandardMaterial
                  color="#FFF3C4"
                  emissive="#FBBF24"
                  emissiveIntensity={2.8}
                />
              </mesh>
            ))}
        </group>
      )}
    </group>
  );
}

