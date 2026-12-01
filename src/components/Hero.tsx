import { motion } from 'framer-motion';
import { ArrowRight, MapPin, ShieldCheck } from 'lucide-react';
import { BRAND } from '../config/brand';

interface HeroProps {
  onCreateCelebration: () => void;
  onExploreServices: () => void;
}

export function Hero({ onCreateCelebration, onExploreServices }: HeroProps) {
  return (
    <section
      id="home"
      className="relative min-h-screen flex items-end pb-16 pt-32 md:pb-24 overflow-hidden bg-[#0B0B0B]"
    >
      {/* Background Cinematic Automotive Photography */}
      <div className="absolute inset-0">
        <img
          src="https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=2000&q=85"
          alt="Luxury dark sports sedan in dramatic studio lighting"
          className="h-full w-full object-cover object-center opacity-55 scale-105"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0B] via-[#0B0B0B]/65 to-[#0B0B0B]/50" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B0B0B] via-[#0B0B0B]/55 to-transparent" />
      </div>

      <div className="relative z-10 mx-auto max-w-7xl w-full px-6 lg:px-10">
        <div className="max-w-3xl">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6 }}
            className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full border border-[#C7A56B]/35 bg-[#151515]/80 backdrop-blur-sm mb-7"
          >
            <MapPin className="h-3.5 w-3.5 text-[#C7A56B]" />
            <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#F5F1E9]">
              Doorstep Service · {BRAND.city}
            </span>
          </motion.div>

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
            <div>{BRAND.tagline}</div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}

