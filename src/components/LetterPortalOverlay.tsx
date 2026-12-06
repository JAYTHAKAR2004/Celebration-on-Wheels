import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { X } from 'lucide-react';

interface LetterPortalOverlayProps {
  active: boolean;
  mode?: 'intro' | 'studio';
  use3D?: boolean;
  onComplete: () => void;
  onCancel: () => void;
}

class PortalErrorBoundary extends Component<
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

function createGlyphTexture(text: string, color: string, glow: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, 512, 512);
    ctx.fillStyle = color;
    ctx.font = '600 280px "Cormorant Garamond", "Noto Sans Gujarati", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (glow) {
      ctx.shadowColor = 'rgba(199, 165, 107, 0.65)';
      ctx.shadowBlur = 32;
    }
    ctx.fillText(text, 256, 268);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function PortalScene({
  onComplete,
  onFadeProgress,
}: {
  onComplete: () => void;
  onFadeProgress: (opacity: number) => void;
}) {
  const { camera } = useThree();
  const progress = useRef(0);
  const completed = useRef(false);

  const ringRef = useRef<THREE.Mesh>(null);
  const outerRingRef = useRef<THREE.Mesh>(null);
  const leftRef = useRef<THREE.Mesh>(null);
  const rightRef = useRef<THREE.Mesh>(null);

  const leftMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const centerMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const rightMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial>(null);

  const leftTex = useMemo(() => createGlyphTexture('પ્ર', '#F5F1E9', false), []);
  const centerTex = useMemo(() => createGlyphTexture('સં', '#C7A56B', true), []);
  const rightTex = useMemo(() => createGlyphTexture('ગ', '#F5F1E9', false), []);

  useEffect(() => {
    camera.position.set(0, 0, 6.2);
    return () => {
      leftTex.dispose();
      centerTex.dispose();
      rightTex.dispose();
    };
  }, [camera, leftTex, centerTex, rightTex]);

  useFrame((_, rawDelta) => {
    if (completed.current) return;
    // Clamp delta so initial frame / tab switches never skip the animation
    const delta = Math.min(rawDelta, 0.05);
    // ~2.85 seconds total cinematic duration
    progress.current = Math.min(1, progress.current + delta * 0.35);
    const t = progress.current;

    // Phase 1 (0 -> 0.22): Hold full 'પ્રસંગ' word gently so visitor reads it clearly
    // Phase 2 (0.22 -> 0.88): Smooth slow zoom directly into 'સં'
    // Phase 3 (0.82 -> 1.00): Smooth cross-fade reveal into the main website
    const zoomPhase = THREE.MathUtils.clamp((t - 0.22) / 0.66, 0, 1);
    const easedZoom =
      zoomPhase < 0.5
        ? 4 * zoomPhase * zoomPhase * zoomPhase
        : 1 - Math.pow(-2 * zoomPhase + 2, 3) / 2;

    camera.position.z = THREE.MathUtils.lerp(6.2, 0.14, easedZoom);

    // Side letters ('પ્ર' and 'ગ') drift subtly outward & fade as camera enters 'સં'
    const sideFade = 1 - THREE.MathUtils.clamp((zoomPhase - 0.05) / 0.45, 0, 1);
    if (leftRef.current && leftMatRef.current) {
      leftRef.current.position.x = THREE.MathUtils.lerp(-1.18, -2.6, easedZoom);
      leftMatRef.current.opacity = sideFade;
    }
    if (rightRef.current && rightMatRef.current) {
      rightRef.current.position.x = THREE.MathUtils.lerp(1.18, 2.6, easedZoom);
      rightMatRef.current.opacity = sideFade;
    }

    // Center portal letter fades cleanly right as camera passes through
    if (centerMatRef.current) {
      centerMatRef.current.opacity =
        zoomPhase > 0.72 ? Math.max(0, 1 - (zoomPhase - 0.72) / 0.28) : 1;
    }

    // Expanding champagne-gold portal rings
    if (ringRef.current && ringMatRef.current) {
      const ringScale = THREE.MathUtils.lerp(0.95, 7.2, easedZoom);
      ringRef.current.scale.setScalar(ringScale);
      ringRef.current.rotation.z = easedZoom * Math.PI * 0.4;
      ringMatRef.current.opacity =
        0.65 * (1 - THREE.MathUtils.clamp((t - 0.78) / 0.22, 0, 1));
    }
    if (outerRingRef.current) {
      const outerScale = THREE.MathUtils.lerp(1.25, 9.0, easedZoom);
      outerRingRef.current.scale.setScalar(outerScale);
      outerRingRef.current.rotation.z = -easedZoom * Math.PI * 0.25;
    }

    // Smooth overlay cross-fade at end without triggering React re-renders
    if (t > 0.82) {
      const overlayAlpha = Math.max(0, 1 - (t - 0.82) / 0.18);
      onFadeProgress(overlayAlpha);
    }

    if (t >= 1 && !completed.current) {
      completed.current = true;
      onComplete();
    }
  });

  return (
    <>
      <color attach="background" args={['#0B0B0B']} />

      {/* Expanding golden portal rings */}
      <mesh ref={ringRef} position={[0, 0, -0.35]}>
        <ringGeometry args={[1.65, 1.71, 64]} />
        <meshBasicMaterial
          ref={ringMatRef}
          color="#C7A56B"
          transparent
          opacity={0.65}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh ref={outerRingRef} position={[0, 0, -0.6]}>
        <ringGeometry args={[1.85, 1.88, 64]} />
        <meshBasicMaterial
          color="#C7A56B"
          transparent
          opacity={0.22}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Left syllable: પ્ર */}
      <mesh ref={leftRef} position={[-1.18, 0, 0]}>
        <planeGeometry args={[1.95, 1.95]} />
        <meshBasicMaterial
          ref={leftMatRef}
          map={leftTex}
          transparent
          depthWrite={false}
        />
      </mesh>

      {/* Center portal syllable: સં */}
      <mesh position={[0, 0, 0.02]}>
        <planeGeometry args={[2.05, 2.05]} />
        <meshBasicMaterial
          ref={centerMatRef}
          map={centerTex}
          transparent
          depthWrite={false}
        />
      </mesh>

      {/* Right syllable: ગ */}
      <mesh ref={rightRef} position={[1.18, 0, 0]}>
        <planeGeometry args={[1.95, 1.95]} />
        <meshBasicMaterial
          ref={rightMatRef}
          map={rightTex}
          transparent
          depthWrite={false}
        />
      </mesh>
    </>
  );
}

function StaticFadeSplash({
  zIndexClass,
  onComplete,
  onCancel,
}: {
  zIndexClass: string;
  onComplete: () => void;
  onCancel: () => void;
}) {
  const [fadingOut, setFadingOut] = useState(false);

  useEffect(() => {
    const fadeTimer = window.setTimeout(() => setFadingOut(true), 1250);
    const doneTimer = window.setTimeout(() => onComplete(), 1800);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onComplete]);

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} bg-[#0B0B0B] flex flex-col items-center justify-center gap-3 transition-opacity duration-500 ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="પ્રસંગ entrance animation"
    >
      <button
        type="button"
        onClick={onCancel}
        aria-label="Skip portal animation"
        className="fixed top-6 right-6 z-[70] px-3.5 py-2 rounded-full bg-[#151515] border border-white/15 text-xs text-[#F5F1E9] hover:border-[#C7A56B] inline-flex items-center gap-1.5 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
        <span>Skip</span>
      </button>

      <div className="font-serif-display text-6xl text-[#F5F1E9] tracking-wide">
        <span>પ્ર</span>
        <span className="text-[#C7A56B]">સં</span>
        <span>ગ</span>
      </div>
      <p className="font-mono-tech text-[11px] uppercase tracking-[0.28em] text-[#858585]">
        Doorstep Car Decoration · Ahmedabad
      </p>
    </div>
  );
}

export function LetterPortalOverlay({
  active,
  mode = 'intro',
  use3D = true,
  onComplete,
  onCancel,
}: LetterPortalOverlayProps) {
  const [contextLost, setContextLost] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active && overlayRef.current) {
      overlayRef.current.style.opacity = '1';
    }
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, onCancel]);

  const handleFadeProgress = useCallback((opacity: number) => {
    if (overlayRef.current) {
      overlayRef.current.style.opacity = String(opacity);
    }
  }, []);

  if (!active) return null;

  const zIndexClass = mode === 'intro' ? 'z-[60]' : 'z-40';

  if (!use3D || contextLost) {
    return (
      <StaticFadeSplash
        zIndexClass={zIndexClass}
        onComplete={onComplete}
        onCancel={onCancel}
      />
    );
  }

  const staticFallback = (
    <StaticFadeSplash
      zIndexClass={zIndexClass}
      onComplete={onComplete}
      onCancel={onCancel}
    />
  );

  return (
    <div
      ref={overlayRef}
      className={`fixed inset-0 ${zIndexClass} bg-[#0B0B0B]`}
      role="dialog"
      aria-modal="true"
      aria-label="પ્રસંગ entrance animation"
    >
      <button
        type="button"
        onClick={onCancel}
        aria-label="Skip portal animation"
        className="fixed top-6 right-6 z-[70] px-3.5 py-2 rounded-full bg-[#151515] border border-white/15 text-xs text-[#F5F1E9] hover:border-[#C7A56B] inline-flex items-center gap-1.5 cursor-pointer"
      >
        <X className="h-3.5 w-3.5" />
        <span>Skip</span>
      </button>

      <div className="pointer-events-none fixed bottom-10 inset-x-0 z-[65] text-center">
        <p className="font-mono-tech text-[11px] uppercase tracking-[0.28em] text-[#C7A56B]/80">
          Doorstep Car Decoration · Ahmedabad
        </p>
      </div>

      <PortalErrorBoundary fallback={staticFallback}>
        <Canvas
          dpr={[1, 1.25]}
          camera={{ position: [0, 0, 6.2], fov: 45 }}
          gl={{ powerPreference: 'high-performance', antialias: true }}
          onCreated={({ gl }) => {
            gl.domElement.addEventListener('webglcontextlost', (e) => {
              e.preventDefault();
              setContextLost(true);
            });
          }}
        >
          <PortalScene
            onComplete={onComplete}
            onFadeProgress={handleFadeProgress}
          />
        </Canvas>
      </PortalErrorBoundary>
    </div>
  );
}
