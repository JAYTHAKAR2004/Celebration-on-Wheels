import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { ArrowRight, MapPin, ShieldCheck, Sparkles } from 'lucide-react';
import { BRAND } from '../config/brand';

const LazyHeroBlueprintCanvas = lazy(() =>
  import('./HeroBlueprintCanvas').then((m) => ({
    default: m.HeroBlueprintCanvas,
  }))
);

interface HeroProps {
  onCreateCelebration: () => void;
  onExploreServices: () => void;
  onActivatePortal: () => void;
}

const HERO_IMAGE = '/images/car-black-suv-festive.jpg';

function shouldEnableBlueprint(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 768) return false;
  if (window.matchMedia?.('(pointer: coarse)').matches) return false;
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency <= 2
  ) {
    return false;
  }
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

export function Hero({
  onCreateCelebration,
  onExploreServices,
  onActivatePortal,
}: HeroProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const reducedMotion = Boolean(useReducedMotion());
  const [enableBlueprint, setEnableBlueprint] = useState(false);
  const [pointerPos, setPointerPos] = useState({ x: 0.5, y: 0.5, active: false });

  useEffect(() => {
    if (reducedMotion) {
      setEnableBlueprint(false);
      return;
    }
    setEnableBlueprint(shouldEnableBlueprint());
  }, [reducedMotion]);

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!enableBlueprint || !sectionRef.current) return;
    const rect = sectionRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setPointerPos({ x, y, active: true });
  };

  const handlePointerLeave = () => {
    setPointerPos((prev) => ({ ...prev, active: false }));
  };

  const staticHeroImage = (
    <img
      src={HERO_IMAGE}
      alt="Decorated black luxury SUV under warm festive lighting"
      className="h-full w-full object-cover object-center opacity-55"
    />
  );

  return (
    <section
      id="home"
      ref={sectionRef}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className="relative min-h-screen flex items-end pb-16 pt-32 md:pb-24 overflow-hidden bg-[#0B0B0B]"
    >
      {/* Background: Three.js Blueprint Reveal on Desktop, Static Image Fallback on Mobile / Reduced Motion */}
      <div className="absolute inset-0 pointer-events-none">
        {enableBlueprint ? (
          <Suspense fallback={staticHeroImage}>
            <LazyHeroBlueprintCanvas
              imageUrl={HERO_IMAGE}
              pointerPos={pointerPos}
              fallback={staticHeroImage}
            />
          </Suspense>
        ) : (
          staticHeroImage
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0B] via-[#0B0B0B]/60 to-[#0B0B0B]/45" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0B] via-[#0B0B0B]/55 to-transparent" />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl w-full px-6 lg:px-10">
        <div className="max-w-3xl">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border border-[#C7A56B]/35 bg-[#151515]/90 mb-5"
          >
            <MapPin className="h-3.5 w-3.5 text-[#C7A56B]" />
            <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#F5F1E9]">
              Doorstep Service · {BRAND.city}
            </span>
          </motion.div>

          {/* Selectable પ્રસંગ Headline with Accessible Letter Portal Trigger on 'સં' */}
          <div className="mb-3 flex flex-wrap items-baseline gap-4 select-text">
            <div className="font-serif-display text-4xl sm:text-5xl font-semibold tracking-wide text-[#F5F1E9] select-text">
              <span>પ્ર</span>
              <span
                role="button"
                tabIndex={0}
                onClick={onActivatePortal}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onActivatePortal();
                  }
                }}
                aria-label="Activate પ્રસંગ letter portal to enter 3D Car Studio"
                className="inline-block text-[#C7A56B] border-b-2 border-[#C7A56B]/60 hover:border-[#C7A56B] hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#C7A56B] rounded-sm px-0.5 transition-transform cursor-pointer"
              >
                સં
              </span>
              <span>ગ</span>
            </div>
            <span className="font-mono-tech text-[11px] uppercase tracking-[0.18em] text-[#858585]">
              Select &ldquo;સં&rdquo; to enter studio
            </span>
          </div>

          <motion.h1
            initial={{ opacity: 0, y: 22 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.1 }}
            className="font-serif-display text-5xl sm:text-6xl md:text-7xl lg:text-[5.25rem] font-semibold tracking-tight text-[#F5F1E9] leading-[1.03]"
          >
            {BRAND.headline}
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.75, delay: 0.2 }}
            className="mt-6 text-base md:text-xl text-[#F5F1E9]/80 max-w-xl leading-relaxed"
          >
            {BRAND.subheadline}
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.7, delay: 0.3 }}
            className="mt-10 flex flex-wrap items-center gap-4"
          >
            <button
              type="button"
              onClick={onCreateCelebration}
              className="px-7 py-4 rounded-full bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold tracking-wide inline-flex items-center gap-2.5 transition-colors cursor-pointer"
            >
              <span>Create Your Celebration</span>
              <ArrowRight className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onExploreServices}
              className="px-7 py-4 rounded-full border border-white/25 hover:border-[#C7A56B] text-[#F5F1E9] text-sm font-medium tracking-wide transition-colors cursor-pointer"
            >
              Explore Our Services
            </button>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.8, delay: 0.45 }}
            className="mt-12 pt-8 border-t border-white/10 flex flex-wrap items-center gap-x-10 gap-y-4 text-xs text-[#858585]"
          >
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#C7A56B]" />
              <span>100% Paint-Safe 3M & Satin Mounts</span>
            </div>
            <div>
              <span className="text-[#F5F1E9] font-medium">30% Advance</span> ·
              Transparent Pricing
            </div>
            {enableBlueprint ? (
              <div className="inline-flex items-center gap-1.5 text-[#C7A56B]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>Move cursor to reveal full colour</span>
              </div>
            ) : (
              <div>{BRAND.tagline}</div>
            )}
          </motion.div>
        </div>
      </div>
    </section>
  );
}
