import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';

interface HeroBlueprintCanvasProps {
  imageUrl: string;
  pointerPos: { x: number; y: number; active: boolean };
  fallback: ReactNode;
}

class BlueprintErrorBoundary extends Component<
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

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uTexture;
  uniform sampler2D uMask;
  uniform vec2 uResolution;
  uniform vec2 uImageSize;
  uniform float uTime;

  varying vec2 vUv;

  vec2 getCoverUv(vec2 uv, vec2 res, vec2 imgSize) {
    vec2 s = res;
    vec2 i = imgSize;
    float rs = s.x / max(s.y, 1.0);
    float ri = i.x / max(i.y, 1.0);
    vec2 newUv = uv;
    if (rs > ri) {
      float scale = ri / rs;
      newUv.y = (uv.y - 0.5) * scale + 0.5;
    } else {
      float scale = rs / ri;
      newUv.x = (uv.x - 0.5) * scale + 0.5;
    }
    return newUv;
  }

  float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    vec2 coverUv = getCoverUv(vUv, uResolution, uImageSize);
    vec2 texel = 1.0 / max(uImageSize, vec2(1.0));

    // Real decorated car colour
    vec3 realColor = texture2D(uTexture, coverUv).rgb;

    // Sobel edge detection for architectural blueprint outline
    float tl = luma(texture2D(uTexture, coverUv + vec2(-texel.x,  texel.y)).rgb);
    float tm = luma(texture2D(uTexture, coverUv + vec2(     0.0,  texel.y)).rgb);
    float tr = luma(texture2D(uTexture, coverUv + vec2( texel.x,  texel.y)).rgb);
    float ml = luma(texture2D(uTexture, coverUv + vec2(-texel.x,      0.0)).rgb);
    float mr = luma(texture2D(uTexture, coverUv + vec2( texel.x,      0.0)).rgb);
    float bl = luma(texture2D(uTexture, coverUv + vec2(-texel.x, -texel.y)).rgb);
    float bm = luma(texture2D(uTexture, coverUv + vec2(     0.0, -texel.y)).rgb);
    float br = luma(texture2D(uTexture, coverUv + vec2( texel.x, -texel.y)).rgb);

    float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
    float gy = -tl - 2.0 * tm - tr + bl + 2.0 * bm + br;
    float edge = clamp(length(vec2(gx, gy)) * 2.1, 0.0, 1.0);

    // Subtle technical studio grid
    vec2 gridUv = vUv * vec2(26.0, 15.0);
    vec2 grid = abs(fract(gridUv - 0.5) - 0.5) / fwidth(gridUv);
    float gridLine = 1.0 - min(min(grid.x, grid.y), 1.0);

    vec3 bgCharcoal = vec3(0.043, 0.043, 0.047); // #0B0B0C
    vec3 gold = vec3(0.78, 0.647, 0.42);         // #C7A56B
    vec3 warmIvory = vec3(0.96, 0.945, 0.914);   // #F5F1E9

    // Blueprint base: subtle ghosted photo + crisp champagne-gold edges + faint grid
    vec3 blueprint = bgCharcoal;
    blueprint += realColor * 0.18;
    blueprint += gold * gridLine * 0.07;
    blueprint += mix(gold, warmIvory, edge * 0.45) * edge * 0.85;

    // Liquid organic mask distortion
    float maskVal = texture2D(uMask, vUv).r;
    float wave = sin(vUv.x * 24.0 + uTime * 2.2) * cos(vUv.y * 18.0 - uTime * 1.8) * 0.06;
    float reveal = smoothstep(0.14, 0.68, maskVal + wave * maskVal);

    // Subtle gold rim along the liquid reveal boundary
    float rim = smoothstep(0.08, 0.25, maskVal) * (1.0 - smoothstep(0.42, 0.72, maskVal));
    vec3 finalColor = mix(blueprint, realColor * 0.82, reveal);
    finalColor += gold * rim * 0.28;

    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

function BlueprintPlane({
  imageUrl,
  pointerPos,
}: {
  imageUrl: string;
  pointerPos: { x: number; y: number; active: boolean };
}) {
  const { size, invalidate } = useThree();
  const [imageSize, setImageSize] = useState<[number, number]>([1280, 960]);

  // Offscreen liquid mask canvas (256x144 for fast GPU upload)
  const maskCanvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 144;
    const ctx = c.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    return c;
  }, []);

  const maskTexture = useMemo(() => {
    const tex = new THREE.CanvasTexture(maskCanvas);
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }, [maskCanvas]);

  const photoTexture = useMemo(() => {
    const loader = new THREE.TextureLoader();
    const tex = loader.load(imageUrl, (loaded) => {
      if (loaded.image) {
        setImageSize([loaded.image.width, loaded.image.height]);
        invalidate();
      }
    });
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    return tex;
  }, [imageUrl, invalidate]);

  const uniforms = useMemo(
    () => ({
      uTexture: { value: photoTexture },
      uMask: { value: maskTexture },
      uResolution: { value: new THREE.Vector2(size.width, size.height) },
      uImageSize: { value: new THREE.Vector2(imageSize[0], imageSize[1]) },
      uTime: { value: 0 },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    uniforms.uTexture.value = photoTexture;
    uniforms.uMask.value = maskTexture;
    uniforms.uResolution.value.set(size.width, size.height);
    uniforms.uImageSize.value.set(imageSize[0], imageSize[1]);
    invalidate();
  }, [photoTexture, maskTexture, size.width, size.height, imageSize, uniforms, invalidate]);

  const lastPoint = useRef<{ x: number; y: number } | null>(null);
  const trailEnergy = useRef(0);

  // Paint onto mask when pointer moves
  useEffect(() => {
    if (!pointerPos.active) {
      lastPoint.current = null;
      return;
    }

    const ctx = maskCanvas.getContext('2d');
    if (!ctx) return;

    const w = maskCanvas.width;
    const h = maskCanvas.height;
    const px = pointerPos.x * w;
    const py = pointerPos.y * h;

    const prev = lastPoint.current ?? { x: px, y: py };
    const dist = Math.hypot(px - prev.x, py - prev.y);
    const steps = Math.max(1, Math.min(8, Math.ceil(dist / 6)));

    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const ix = prev.x + (px - prev.x) * t;
      const iy = prev.y + (py - prev.y) * t;

      const radius = 34;
      const grad = ctx.createRadialGradient(ix, iy, 2, ix, iy, radius);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.45)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(ix, iy, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    lastPoint.current = { x: px, y: py };
    trailEnergy.current = 1.0;
    maskTexture.needsUpdate = true;
    invalidate();
  }, [pointerPos, maskCanvas, maskTexture, invalidate]);

  // Smoothly fade the liquid mask back to blueprint over ~1.8s, then pause GPU
  useFrame((state, delta) => {
    if (trailEnergy.current <= 0.005) return;

    const ctx = maskCanvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = `rgba(0, 0, 0, ${Math.min(0.12, delta * 0.75)})`;
      ctx.fillRect(0, 0, maskCanvas.width, maskCanvas.height);
      maskTexture.needsUpdate = true;
    }

    uniforms.uTime.value = state.clock.elapsedTime;
    trailEnergy.current = Math.max(0, trailEnergy.current - delta * 0.55);
    invalidate();
  });

  return (
    <mesh>
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        vertexShader={VERTEX_SHADER}
        fragmentShader={FRAGMENT_SHADER}
        uniforms={uniforms}
        depthWrite={false}
        depthTest={false}
      />
    </mesh>
  );
}

export function HeroBlueprintCanvas({
  imageUrl,
  pointerPos,
  fallback,
}: HeroBlueprintCanvasProps) {
  const [contextLost, setContextLost] = useState(false);

  if (contextLost) {
    return <>{fallback}</>;
  }

  return (
    <BlueprintErrorBoundary fallback={fallback}>
      <Canvas
        frameloop="demand"
        dpr={[1, 1.25]}
        gl={{ powerPreference: 'high-performance', antialias: false }}
        onCreated={({ gl }) => {
          gl.domElement.addEventListener('webglcontextlost', (e) => {
            e.preventDefault();
            setContextLost(true);
          });
        }}
      >
        <BlueprintPlane imageUrl={imageUrl} pointerPos={pointerPos} />
      </Canvas>
    </BlueprintErrorBoundary>
  );
}

