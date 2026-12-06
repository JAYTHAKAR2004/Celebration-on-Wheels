import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Box, Check, Palette, RotateCcw, Sparkles } from 'lucide-react';
import {
  CAR_COLORS,
  CAR_MODELS,
  OCCASIONS,
  getCarModelInfo,
  getOccasionConfig,
  getPackageConfig,
} from '../../config/pricing';
import { formatINR } from '../../lib/pricing';
import type {
  CameraPreset,
  CarColorOption,
  CarType,
  OccasionId,
  PackageTier,
} from '../../types/booking';
import { CAMERA_PRESETS } from './models/modelConfig';

const LazyCarCanvas = lazy(() =>
  import('./CarCanvas').then((m) => ({ default: m.CarCanvas }))
);

function isWebGLSupported(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}

interface CarStudioProps {
  carType: CarType;
  onCarTypeChange: (type: CarType) => void;
  carColor: CarColorOption;
  onCarColorChange: (color: CarColorOption) => void;
  occasion: OccasionId;
  onOccasionChange: (id: OccasionId) => void;
  packageTier: PackageTier;
  onPackageTierChange: (tier: PackageTier) => void;
  onProceedToBook: () => void;
  enteredViaPortal?: boolean;
  onBackToHome?: () => void;
}

function StudioVehicleIllustration({
  carType,
  colorHex,
  occasion,
  packageTier,
}: {
  carType: CarType;
  colorHex: string;
  occasion: OccasionId;
  packageTier: PackageTier;
}) {
  const isSuv = carType === 'suv';
  const showStandard = packageTier === 'tier2' || packageTier === 'tier3';
  const showPremium = packageTier === 'tier3';

  const balloonPalette =
    occasion === 'birthday'
      ? ['#C7A56B', '#E05A47', '#3B82F6', '#F4F1EA']
      : occasion === 'anniversary'
        ? ['#9E1B22', '#D46A7E', '#C7A56B', '#F5E6E8']
        : occasion === 'wedding'
          ? ['#F5F1E9', '#C7A56B', '#E8C5B0', '#D48C84']
          : ['#A7D8DE', '#F4C2C2', '#CBE4C4', '#F5F1E9'];

  const ribbonColor =
    occasion === 'anniversary'
      ? '#9E1B22'
      : occasion === 'new-baby'
        ? '#8FB8C9'
        : '#C7A56B';

  const bannerLabel =
    occasion === 'birthday'
      ? 'HAPPY BIRTHDAY'
      : occasion === 'anniversary'
        ? 'HAPPY ANNIVERSARY'
        : occasion === 'wedding'
          ? 'JUST MARRIED'
          : 'WELCOME BABY';

  return (
    <svg
      viewBox="0 0 820 400"
      className="w-full h-auto select-none"
      role="img"
      aria-label={`${carType.toUpperCase()} preview decorated for ${occasion}`}
    >
      <defs>
        <radialGradient id="studioGlow" cx="50%" cy="62%" r="55%">
          <stop offset="0%" stopColor="#C7A56B" stopOpacity="0.16" />
          <stop offset="60%" stopColor="#151515" stopOpacity="0.05" />
          <stop offset="100%" stopColor="#0B0B0B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="carBodyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor={colorHex} stopOpacity="1" />
          <stop offset="55%" stopColor={colorHex} stopOpacity="0.92" />
          <stop offset="100%" stopColor="#080808" stopOpacity="0.85" />
        </linearGradient>
        <linearGradient id="glassGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#2A313D" />
          <stop offset="100%" stopColor="#0C0F14" />
        </linearGradient>
        <linearGradient id="floorLine" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#C7A56B" stopOpacity="0" />
          <stop offset="50%" stopColor="#C7A56B" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#C7A56B" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* Studio backdrop glow */}
      <ellipse cx="410" cy="240" rx="370" ry="140" fill="url(#studioGlow)" />

      {/* Ground shadow & plinth ring */}
      <ellipse cx="410" cy="318" rx="300" ry="18" fill="#000000" opacity="0.7" />
      <ellipse
        cx="410"
        cy="322"
        rx="340"
        ry="22"
        fill="none"
        stroke="url(#floorLine)"
        strokeWidth="1.2"
      />

      {/* Balloon clusters tethered to roof / trunk */}
      {occasion !== 'wedding' && (
        <g>
          {/* Tether strings */}
          <line x1="215" y1={isSuv ? 132 : 158} x2="175" y2="78" stroke="#858585" strokeWidth="1" />
          <line x1="215" y1={isSuv ? 132 : 158} x2="210" y2="62" stroke="#858585" strokeWidth="1" />
          {showStandard && (
            <>
              <line x1="395" y1={isSuv ? 112 : 128} x2="365" y2="52" stroke="#858585" strokeWidth="1" />
              <line x1="395" y1={isSuv ? 112 : 128} x2="420" y2="48" stroke="#858585" strokeWidth="1" />
            </>
          )}
          {showPremium && (
            <>
              <line x1="560" y1={isSuv ? 168 : 178} x2="595" y2="85" stroke="#858585" strokeWidth="1" />
              <line x1="560" y1={isSuv ? 168 : 178} x2="632" y2="104" stroke="#858585" strokeWidth="1" />
            </>
          )}

          {/* Balloons (Heart-like or round depending on occasion) */}
          {[
            { cx: 175, cy: 70, r: 17, c: balloonPalette[0] },
            { cx: 210, cy: 55, r: 19, c: balloonPalette[1] },
            ...(showStandard
              ? [
                  { cx: 365, cy: 48, r: 18, c: balloonPalette[2] },
                  { cx: 420, cy: 44, r: 20, c: balloonPalette[0] },
                  { cx: 392, cy: 62, r: 16, c: balloonPalette[3] },
                ]
              : []),
            ...(showPremium
              ? [
                  { cx: 595, cy: 78, r: 17, c: balloonPalette[1] },
                  { cx: 632, cy: 96, r: 16, c: balloonPalette[2] },
                  { cx: 245, cy: 72, r: 15, c: balloonPalette[3] },
                ]
              : []),
          ].map((b, idx) =>
            occasion === 'anniversary' ? (
              <path
                key={idx}
                d={`M ${b.cx} ${b.cy + 10} C ${b.cx - 18} ${b.cy - 2}, ${b.cx - 16} ${b.cy - 20}, ${b.cx} ${b.cy - 8} C ${b.cx + 16} ${b.cy - 20}, ${b.cx + 18} ${b.cy - 2}, ${b.cx} ${b.cy + 10} Z`}
                fill={b.c}
                stroke="#ffffff"
                strokeOpacity="0.25"
                strokeWidth="1"
              />
            ) : (
              <g key={idx}>
                <ellipse cx={b.cx} cy={b.cy} rx={b.r * 0.88} ry={b.r} fill={b.c} />
                <ellipse
                  cx={b.cx - b.r * 0.28}
                  cy={b.cy - b.r * 0.32}
                  rx={b.r * 0.2}
                  ry={b.r * 0.3}
                  fill="#ffffff"
                  opacity="0.35"
                />
              </g>
            )
          )}
        </g>
      )}

      {/* VEHICLE SILHOUETTE */}
      {isSuv ? (
        <g>
          {/* SUV Main Body */}
          <path
            d="M 130 278 L 124 224 Q 124 196 146 184 L 166 130 Q 178 110 212 110 L 456 110 Q 492 110 526 164 L 664 176 Q 694 182 698 214 L 698 274 Q 698 286 676 288 L 146 288 Q 130 286 130 278 Z"
            fill="url(#carBodyGrad)"
            stroke="#FFFFFF"
            strokeOpacity="0.16"
            strokeWidth="1.5"
          />
          {/* SUV Windows */}
          <path
            d="M 182 174 L 194 126 L 316 126 L 316 174 Z"
            fill="url(#glassGrad)"
          />
          <path
            d="M 332 174 L 332 126 L 444 126 Q 472 128 502 174 Z"
            fill="url(#glassGrad)"
          />
          {/* Roof rails */}
          <line x1="205" y1="108" x2="452" y2="108" stroke="#C7A56B" strokeWidth="3" strokeLinecap="round" />
          {/* Character crease */}
          <path d="M 164 218 L 656 212" stroke="#FFFFFF" strokeOpacity="0.22" strokeWidth="1.5" />
          {/* Headlight & Taillight */}
          <path d="M 664 192 L 694 194 L 694 208 L 658 206 Z" fill="#FFF7E2" />
          <path d="M 126 196 L 154 196 L 148 212 L 126 212 Z" fill="#DC2626" />
          {/* Side mirror */}
          <rect x="488" y="168" width="24" height="14" rx="5" fill={colorHex} stroke="#ffffff" strokeOpacity="0.2" />
        </g>
      ) : (
        <g>
          {/* Sedan Main Body */}
          <path
            d="M 122 278 L 122 224 Q 126 194 168 186 L 246 134 Q 278 122 332 122 L 434 122 Q 478 122 522 174 L 664 188 Q 696 194 700 228 L 696 274 Q 694 286 670 288 L 144 288 Q 122 286 122 278 Z"
            fill="url(#carBodyGrad)"
            stroke="#FFFFFF"
            strokeOpacity="0.16"
            strokeWidth="1.5"
          />
          {/* Sedan Windows */}
          <path
            d="M 244 176 L 284 136 L 368 136 L 368 176 Z"
            fill="url(#glassGrad)"
          />
          <path
            d="M 382 176 L 382 136 L 436 136 Q 468 138 498 176 Z"
            fill="url(#glassGrad)"
          />
          {/* Character crease */}
          <path d="M 158 224 L 662 216" stroke="#FFFFFF" strokeOpacity="0.22" strokeWidth="1.5" />
          {/* Headlight & Taillight */}
          <path d="M 656 202 L 694 206 L 694 218 L 652 214 Z" fill="#FFF7E2" />
          <path d="M 124 202 L 158 202 L 152 216 L 124 216 Z" fill="#DC2626" />
          {/* Side mirror */}
          <rect x="482" y="172" width="22" height="12" rx="5" fill={colorHex} stroke="#ffffff" strokeOpacity="0.2" />
        </g>
      )}

      {/* WHEELS */}
      {[232, 586].map((cx) => {
        const r = isSuv ? 46 : 41;
        const cy = isSuv ? 280 : 283;
        return (
          <g key={cx}>
            <circle cx={cx} cy={cy} r={r + 6} fill="#09090B" />
            <circle cx={cx} cy={cy} r={r} fill="#141417" stroke="#2D2D32" strokeWidth="3" />
            <circle cx={cx} cy={cy} r={r * 0.65} fill="#262930" stroke="#C8CDD4" strokeWidth="2.5" />
            <circle cx={cx} cy={cy} r={r * 0.18} fill="#C7A56B" />
            {[0, 60, 120, 180, 240, 300].map((deg) => (
              <line
                key={deg}
                x1={cx}
                y1={cy}
                x2={cx + Math.cos((deg * Math.PI) / 180) * (r * 0.62)}
                y2={cy + Math.sin((deg * Math.PI) / 180) * (r * 0.62)}
                stroke="#D8DDE4"
                strokeWidth="2.5"
              />
            ))}
          </g>
        );
      })}

      {/* DECORATIONS ON VEHICLE */}
      {/* Satin Bonnet Ribbon */}
      <path
        d={
          isSuv
            ? 'M 526 168 Q 610 178 686 198'
            : 'M 522 176 Q 608 184 688 206'
        }
        fill="none"
        stroke={ribbonColor}
        strokeWidth={showPremium ? '6' : '4'}
        strokeLinecap="round"
      />
      {/* Mirror Bow */}
      <circle cx={isSuv ? 500 : 493} cy={isSuv ? 175 : 178} r="6" fill={ribbonColor} />

      {/* Wedding Floral Garland */}
      {occasion === 'wedding' && (
        <g>
          {[0, 1, 2, 3, 4].map((i) => {
            const x = 540 + i * 32;
            const y = (isSuv ? 168 : 176) + i * 6;
            return (
              <g key={i}>
                <circle cx={x} cy={y} r="9" fill="#F5F1E9" />
                <circle cx={x + 6} cy={y + 4} r="7" fill="#D48C84" />
                <circle cx={x - 5} cy={y + 5} r="5" fill="#4D7C5B" />
              </g>
            );
          })}
          {showPremium &&
            [0, 1, 2, 3].map((i) => (
              <g key={`roof-${i}`}>
                <circle cx={230 + i * 65} cy={isSuv ? 108 : 120} r="8" fill="#F5F1E9" />
                <circle cx={238 + i * 65} cy={isSuv ? 110 : 122} r="6" fill="#C7A56B" />
              </g>
            ))}
        </g>
      )}

      {/* Anniversary Rose Accents */}
      {occasion === 'anniversary' && (
        <g>
          {[0, 1, 2].map((i) => (
            <circle
              key={i}
              cx={565 + i * 34}
              cy={(isSuv ? 172 : 182) + i * 6}
              r={showPremium ? 8 : 6}
              fill="#9E1B22"
              stroke="#F5E6E8"
              strokeWidth="1"
            />
          ))}
        </g>
      )}

      {/* New Baby Teddy Accent */}
      {occasion === 'new-baby' && (
        <g transform={`translate(585, ${isSuv ? 156 : 165})`}>
          <circle cx="0" cy="0" r="11" fill="#C69C6D" />
          <circle cx="-8" cy="-9" r="4.5" fill="#C69C6D" />
          <circle cx="8" cy="-9" r="4.5" fill="#C69C6D" />
          <circle cx="0" cy="2" r="4.5" fill="#E8D2B5" />
          <circle cx="-3.5" cy="-2" r="1.3" fill="#151515" />
          <circle cx="3.5" cy="-2" r="1.3" fill="#151515" />
        </g>
      )}

      {/* Door-handle bows on Premium */}
      {showPremium && (
        <g>
          <circle cx="345" cy={isSuv ? 210 : 214} r="5" fill={ribbonColor} />
          <circle cx="435" cy={isSuv ? 210 : 214} r="5" fill={ribbonColor} />
        </g>
      )}

      {/* Warm LED Fairy Lights (Standard / Premium) */}
      {showStandard && (
        <g>
          {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
            <circle
              key={i}
              cx={190 + i * 64}
              cy={isSuv ? 182 : 186}
              r="2.6"
              fill="#FFE4A3"
              opacity="0.95"
            />
          ))}
        </g>
      )}

      {/* Occasion Banner Badge (Standard / Premium) */}
      {showStandard && (
        <g transform="translate(260, 74)">
          <rect
            x="0"
            y="0"
            width="172"
            height="28"
            rx="14"
            fill="#151515"
            stroke="#C7A56B"
            strokeWidth="1.2"
          />
          <text
            x="86"
            y="18"
            textAnchor="middle"
            fill="#F5F1E9"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
            letterSpacing="1.5"
          >
            {bannerLabel}
          </text>
        </g>
      )}
    </svg>
  );
}

export function CarStudio({
  carType,
  onCarTypeChange,
  carColor,
  onCarColorChange,
  occasion,
  onOccasionChange,
  packageTier,
  onPackageTierChange,
  onProceedToBook,
  enteredViaPortal = false,
  onBackToHome,
}: CarStudioProps) {
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('hero');
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [webglAvailable, setWebglAvailable] = useState(true);
  const [studioInView, setStudioInView] = useState(false);
  const studioRef = useRef<HTMLElement | null>(null);
  const reducedMotion = Boolean(useReducedMotion());

  useEffect(() => {
    const supported = isWebGLSupported();
    setWebglAvailable(supported);
    if (!supported) setViewMode('2d');
  }, []);

  useEffect(() => {
    const el = studioRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setStudioInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setStudioInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const occasionCfg = getOccasionConfig(occasion);
  const packageCfg = getPackageConfig(occasion, packageTier);
  const carInfo = getCarModelInfo(carType);
  const price = packageCfg.prices[carType];

  const fallback2D = (
    <div className="relative px-4 py-8 md:px-8 md:py-12 bg-gradient-to-b from-[#131315] to-[#0B0B0B]">
      <motion.div
        key={`${carType}-${occasion}-${packageTier}-${carColor.hex}`}
        initial={reducedMotion ? false : { opacity: 0.75, scale: 0.99 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
      >
        <StudioVehicleIllustration
          carType={carType}
          colorHex={carColor.hex}
          occasion={occasion}
          packageTier={packageTier}
        />
      </motion.div>
    </div>
  );

  return (
    <section
      id="studio"
      ref={studioRef}
      className="relative bg-[#0B0B0B] py-24 md:py-32 border-t border-white/10"
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-12">
          <div>
            {enteredViaPortal && onBackToHome && (
              <button
                type="button"
                onClick={onBackToHome}
                className="mb-4 px-3.5 py-1.5 rounded-full border border-[#C7A56B]/40 text-xs text-[#C7A56B] hover:bg-[#C7A56B]/10 inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Back to પ્રસંગ</span>
              </button>
            )}
            <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#C7A56B] mb-3">
              Interactive Celebration Studio
            </p>
            <h2 className="font-serif-display text-4xl md:text-5xl lg:text-6xl font-semibold tracking-tight text-[#F5F1E9]">
              Your Vision. Your Ride.
            </h2>
          </div>
          <p className="max-w-md text-sm md:text-base text-[#858585] leading-relaxed">
            Customize your car and see how your celebration comes to life. Select your
            vehicle silhouette, paint finish, occasion, and styling tier.
          </p>
        </div>

        {/* Studio Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: Studio Viewport */}
          <div className="lg:col-span-7 bg-[#151515] border border-white/10 rounded-xl overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-white/10 bg-[#111111]">
              <div className="flex items-center gap-2.5">
                <span className="h-2 w-2 rounded-full bg-[#C7A56B]" />
                <span className="font-mono-tech text-xs uppercase tracking-widest text-[#F5F1E9]">
                  {carInfo.category} ({carInfo.label}) · {carColor.name}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {webglAvailable && (
                  <button
                    type="button"
                    onClick={() =>
                      setViewMode((m) => (m === '3d' ? '2d' : '3d'))
                    }
                    className="px-2.5 py-1 rounded border border-white/15 text-[11px] font-mono-tech uppercase text-[#C7A56B] hover:border-[#C7A56B] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Box className="h-3 w-3" />
                    <span>{viewMode === '3d' ? '2D View' : '3D Studio'}</span>
                  </button>
                )}
              </div>
            </div>

            {viewMode === '3d' && webglAvailable && studioInView ? (
              <div>
                <Suspense
                  fallback={
                    <div className="h-[360px] md:h-[440px] flex items-center justify-center bg-[#0E0E10] text-xs font-mono-tech uppercase tracking-widest text-[#C7A56B]">
                      Loading 3D Showroom...
                    </div>
                  }
                >
                  <LazyCarCanvas
                    carType={carType}
                    carColor={carColor}
                    occasion={occasion}
                    packageTier={packageTier}
                    cameraPreset={cameraPreset}
                    reducedMotion={reducedMotion}
                    fallback={fallback2D}
                  />
                </Suspense>

                {/* Camera Angle Controls */}
                <div className="px-5 py-3 bg-[#101012] border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[#858585]">
                    Drag to rotate · Pinch/scroll to zoom
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(Object.keys(CAMERA_PRESETS) as CameraPreset[]).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setCameraPreset(key)}
                        className={`px-2.5 py-1 rounded text-[11px] font-mono-tech uppercase transition-colors cursor-pointer ${
                          cameraPreset === key
                            ? 'bg-[#C7A56B] text-[#0B0B0B] font-semibold'
                            : 'bg-[#151515] text-[#858585] border border-white/10 hover:text-[#F5F1E9]'
                        }`}
                      >
                        {CAMERA_PRESETS[key].label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setCameraPreset('hero')}
                      title="Reset camera"
                      className="p-1.5 rounded bg-[#151515] border border-white/10 text-[#858585] hover:text-[#C7A56B] cursor-pointer"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              fallback2D
            )}

            {/* Live Selection Summary Strip */}
            <div className="px-6 py-4 bg-[#111111] border-t border-white/10 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-wider text-[#858585]">
                  Live Configuration
                </p>
                <p className="text-sm font-medium text-[#F5F1E9] mt-0.5">
                  {occasionCfg.label} · {packageCfg.name} ({carInfo.label})
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs uppercase tracking-wider text-[#858585]">
                  Package Estimate
                </p>
                <p className="font-mono-tech text-xl font-medium text-[#C7A56B]">
                  {formatINR(price)}
                </p>
              </div>
            </div>
          </div>

          {/* Right: Control Panel */}
          <div className="lg:col-span-5 bg-[#151515] border border-white/10 rounded-xl p-6 md:p-7 space-y-7">
            {/* 1. Vehicle Type */}
            <div>
              <label className="block font-mono-tech text-xs uppercase tracking-[0.2em] text-[#858585] mb-3">
                01 / Vehicle Model
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {CAR_MODELS.map((model, idx) => {
                  const active = carType === model.id;
                  const isLastOdd =
                    CAR_MODELS.length % 2 === 1 && idx === CAR_MODELS.length - 1;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      onClick={() => onCarTypeChange(model.id)}
                      className={`px-3.5 py-2.5 rounded-lg border text-left transition-all cursor-pointer ${
                        isLastOdd ? 'col-span-2' : ''
                      } ${
                        active
                          ? 'border-[#C7A56B] bg-[#C7A56B]/10 text-[#F5F1E9]'
                          : 'border-white/10 bg-[#0B0B0B] text-[#858585] hover:border-white/25 hover:text-[#F5F1E9]'
                      }`}
                    >
                      <div className="text-xs font-semibold uppercase tracking-wider">
                        {model.label}
                      </div>
                      <div className="text-[11px] opacity-75 mt-0.5 truncate">
                        {model.examples}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 2. Car Paint Finish */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <label className="font-mono-tech text-xs uppercase tracking-[0.2em] text-[#858585]">
                  02 / Exterior Paint
                </label>
                <span className="text-xs text-[#F5F1E9]">{carColor.name}</span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {CAR_COLORS.map((c) => {
                  const active = carColor.id === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      title={c.name}
                      onClick={() => onCarColorChange(c)}
                      className={`h-9 w-9 rounded-full border-2 transition-transform cursor-pointer flex items-center justify-center ${
                        active
                          ? 'border-[#C7A56B] scale-110'
                          : 'border-white/20 hover:scale-105'
                      }`}
                      style={{ backgroundColor: c.hex }}
                      aria-label={`Select ${c.name}`}
                    >
                      {active && (
                        <Check
                          className={`h-4 w-4 ${
                            c.id === 'pearl-white' || c.id === 'metallic-silver'
                              ? 'text-[#0B0B0B]'
                              : 'text-white'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}

                {/* Custom colour picker */}
                <label
                  className="h-9 px-3 rounded-full border border-white/15 bg-[#0B0B0B] text-xs text-[#F5F1E9] flex items-center gap-1.5 cursor-pointer hover:border-[#C7A56B]"
                  title="Custom paint colour"
                >
                  <Palette className="h-3.5 w-3.5 text-[#C7A56B]" />
                  <span>Custom</span>
                  <input
                    type="color"
                    value={carColor.hex}
                    onChange={(e) =>
                      onCarColorChange({
                        id: 'custom',
                        name: 'Custom Finish',
                        hex: e.target.value,
                        metalness: 0.5,
                        roughness: 0.22,
                        clearcoat: 0.92,
                      })
                    }
                    className="sr-only"
                  />
                </label>
              </div>
            </div>

            {/* 3. Occasion */}
            <div>
              <label className="block font-mono-tech text-xs uppercase tracking-[0.2em] text-[#858585] mb-3">
                03 / Celebration Occasion
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                {OCCASIONS.map((occ) => {
                  const active = occasion === occ.id;
                  return (
                    <button
                      key={occ.id}
                      type="button"
                      onClick={() => onOccasionChange(occ.id)}
                      className={`px-3.5 py-2.5 rounded-lg border text-sm font-medium transition-all cursor-pointer ${
                        active
                          ? 'border-[#C7A56B] bg-[#C7A56B]/12 text-[#F5F1E9]'
                          : 'border-white/10 bg-[#0B0B0B] text-[#858585] hover:text-[#F5F1E9]'
                      }`}
                    >
                      {occ.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Package Tier */}
            <div>
              <label className="block font-mono-tech text-xs uppercase tracking-[0.2em] text-[#858585] mb-3">
                04 / Styling Package
              </label>
              <div className="space-y-2">
                {occasionCfg.packages.map((pkg) => {
                  const active = packageTier === pkg.tier;
                  return (
                    <button
                      key={pkg.tier}
                      type="button"
                      onClick={() => onPackageTierChange(pkg.tier)}
                      className={`w-full px-4 py-3 rounded-lg border flex items-center justify-between text-left transition-all cursor-pointer ${
                        active
                          ? 'border-[#C7A56B] bg-[#C7A56B]/10 text-[#F5F1E9]'
                          : 'border-white/10 bg-[#0B0B0B] text-[#858585] hover:border-white/25 hover:text-[#F5F1E9]'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-semibold flex items-center gap-2">
                          {pkg.name}
                          {pkg.recommended && (
                            <span className="text-[10px] font-mono-tech uppercase px-2 py-0.5 rounded bg-[#C7A56B] text-[#0B0B0B]">
                              Popular
                            </span>
                          )}
                        </div>
                        <div className="text-xs opacity-75 mt-0.5">{pkg.subtitle}</div>
                      </div>
                      <span className="font-mono-tech text-sm font-medium text-[#C7A56B]">
                        {formatINR(pkg.prices[carType])}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* CTA */}
            <button
              type="button"
              onClick={onProceedToBook}
              className="w-full py-3.5 px-6 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] font-semibold text-sm tracking-wide flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Sparkles className="h-4 w-4" />
              <span>Book This Configuration</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}

