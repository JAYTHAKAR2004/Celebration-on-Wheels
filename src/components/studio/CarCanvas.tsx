import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { CameraPreset, CarColorOption, CarType, OccasionId, PackageTier } from '../../types/booking';
import { getCarModelInfo } from '../../config/pricing';
import { CarDecorations } from './decorations/CarDecorations';
import { GlbVehicleModel } from './models/GlbVehicleModel';
import { CAMERA_PRESETS, EXTERNAL_GLB_MODELS } from './models/modelConfig';
import { SedanModel } from './models/SedanModel';
import { SuvModel } from './models/SuvModel';

interface CarCanvasProps {
  carType: CarType;
  carColor: CarColorOption;
  occasion: OccasionId;
  packageTier: PackageTier;
  cameraPreset: CameraPreset;
  reducedMotion?: boolean;
}

class WebGLErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function CameraRig({
  preset,
  controlsRef,
  reducedMotion,
}: {
  preset: CameraPreset;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  reducedMotion: boolean;
}) {
  const { camera, invalidate } = useThree();
  const targetPos = useRef(new THREE.Vector3(...CAMERA_PRESETS[preset].position));
  const targetLook = useRef(new THREE.Vector3(...CAMERA_PRESETS[preset].target));
  const transitioning = useRef(false);

  useEffect(() => {
    const cfg = CAMERA_PRESETS[preset];
    targetPos.current.set(...cfg.position);
    targetLook.current.set(...cfg.target);
    transitioning.current = true;
    invalidate();

    if (reducedMotion) {
      camera.position.copy(targetPos.current);
      controlsRef.current?.target.copy(targetLook.current);
      controlsRef.current?.update();
      transitioning.current = false;
      invalidate();
    }
  }, [preset, camera, controlsRef, reducedMotion, invalidate]);

  useFrame((_, delta) => {
    if (!transitioning.current || reducedMotion) return;
    const alpha = Math.min(1, delta * 5.5);
    camera.position.lerp(targetPos.current, alpha);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(targetLook.current, alpha);
      controlsRef.current.update();
    }
    invalidate();
    if (camera.position.distanceTo(targetPos.current) < 0.03) {
      transitioning.current = false;
    }
  });

  return null;
}

function ShowroomScene({
  carType,
  carColor,
  occasion,
  packageTier,
  cameraPreset,
  reducedMotion = false,
}: CarCanvasProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { invalidate } = useThree();

  // Re-render on demand whenever vehicle, paint, occasion, or package changes
  useEffect(() => {
    invalidate();
  }, [carType, carColor.hex, occasion, packageTier, invalidate]);

  return (
    <>
      <color attach="background" args={['#0E0E10']} />
      <fog attach="fog" args={['#0E0E10', 11, 22]} />

      {/* Studio Lighting */}
      <ambientLight intensity={0.35} />
      <directionalLight
        position={[5, 8, 5]}
        intensity={1.6}
        castShadow
        shadow-mapSize-width={512}
        shadow-mapSize-height={512}
      />
      <spotLight
        position={[-5, 6, -4]}
        intensity={1.2}
        color="#C7A56B"
        angle={0.5}
        penumbra={0.8}
      />

      {/* Procedural Studio Softbox Environment (lightweight 64px cubemap) */}
      <Environment resolution={64}>
        <group rotation={[-Math.PI / 3, 0, 0]}>
          <Lightformer
            form="rect"
            intensity={2.6}
            position={[0, 5, -2]}
            scale={[10, 4, 1]}
            color="#ffffff"
          />
          <Lightformer
            form="rect"
            intensity={1.6}
            position={[-6, 2, 2]}
            rotation={[0, Math.PI / 2, 0]}
            scale={[8, 2.5, 1]}
            color="#f5e6c8"
          />
          <Lightformer
            form="rect"
            intensity={1.4}
            position={[6, 2, -2]}
            rotation={[0, -Math.PI / 2, 0]}
            scale={[8, 2.5, 1]}
            color="#dbeafe"
          />
        </group>
      </Environment>

      {/* Vehicle + Anchored Decorations */}
      <group position={[0, 0, 0]}>
        {EXTERNAL_GLB_MODELS[carType].enabled ? (
          <WebGLErrorBoundary
            fallback={
              carType === 'suv' ? (
                <SuvModel
                  colorHex={carColor.hex}
                  metalness={carColor.metalness}
                  roughness={carColor.roughness}
                  clearcoat={carColor.clearcoat}
                />
              ) : (
                <SedanModel
                  colorHex={carColor.hex}
                  metalness={carColor.metalness}
                  roughness={carColor.roughness}
                  clearcoat={carColor.clearcoat}
                />
              )
            }
          >
            <Suspense fallback={null}>
              <GlbVehicleModel
                url={EXTERNAL_GLB_MODELS[carType].url}
                targetLength={getCarModelInfo(carType).targetLength}
                colorHex={carColor.hex}
                metalness={carColor.metalness}
                roughness={carColor.roughness}
                clearcoat={carColor.clearcoat}
              />
            </Suspense>
          </WebGLErrorBoundary>
        ) : carType === 'suv' ? (
          <SuvModel
            colorHex={carColor.hex}
            metalness={carColor.metalness}
            roughness={carColor.roughness}
            clearcoat={carColor.clearcoat}
          />
        ) : (
          <SedanModel
            colorHex={carColor.hex}
            metalness={carColor.metalness}
            roughness={carColor.roughness}
            clearcoat={carColor.clearcoat}
          />
        )}

        <CarDecorations
          carType={carType}
          occasion={occasion}
          packageTier={packageTier}
        />
      </group>

      {/* Showroom Floor & Turntable Ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <circleGeometry args={[12, 64]} />
        <meshStandardMaterial color="#0A0A0C" roughness={0.6} metalness={0.25} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <ringGeometry args={[2.85, 2.9, 72]} />
        <meshStandardMaterial color="#C7A56B" roughness={0.35} metalness={0.8} />
      </mesh>

      <ContactShadows
        position={[0, 0.01, 0]}
        opacity={0.7}
        scale={10}
        blur={1.9}
        far={3.5}
        frames={1}
      />

      <OrbitControls
        ref={controlsRef}
        enablePan={false}
        enableDamping
        dampingFactor={0.07}
        minDistance={3.3}
        maxDistance={8.2}
        minPolarAngle={0.2}
        maxPolarAngle={Math.PI / 2 - 0.05}
      />
      <CameraRig
        preset={cameraPreset}
        controlsRef={controlsRef}
        reducedMotion={reducedMotion}
      />
    </>
  );
}

export function CarCanvas(props: CarCanvasProps & { fallback: ReactNode }) {
  const [contextLost, setContextLost] = useState(false);

  if (contextLost) {
    return <>{props.fallback}</>;
  }

  return (
    <WebGLErrorBoundary fallback={props.fallback}>
      <Suspense
        fallback={
          <div className="h-[360px] md:h-[440px] flex items-center justify-center bg-[#0E0E10] text-xs font-mono-tech uppercase tracking-widest text-[#C7A56B]">
            Loading 3D Showroom...
          </div>
        }
      >
        <div className="h-[360px] md:h-[440px] w-full cursor-grab active:cursor-grabbing">
          <Canvas
            frameloop="demand"
            shadows
            dpr={[1, 1.25]}
            gl={{ powerPreference: 'high-performance', antialias: true }}
            camera={{
              position: CAMERA_PRESETS[props.cameraPreset].position,
              fov: 38,
            }}
            onCreated={({ gl }) => {
              gl.domElement.addEventListener('webglcontextlost', (e) => {
                e.preventDefault();
                setContextLost(true);
              });
            }}
          >
            <ShowroomScene {...props} />
          </Canvas>
        </div>
      </Suspense>
    </WebGLErrorBoundary>
  );
}

