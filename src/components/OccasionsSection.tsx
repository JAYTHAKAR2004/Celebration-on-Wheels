import { motion } from 'framer-motion';
import { ArrowUpRight } from 'lucide-react';
import { OCCASIONS } from '../config/pricing';
import { formatINR } from '../lib/pricing';
import type { OccasionId } from '../types/booking';

interface OccasionsSectionProps {
  onSelectOccasion: (id: OccasionId) => void;
}

export function OccasionsSection({ onSelectOccasion }: OccasionsSectionProps) {
  const [featured, second, third, fourth] = OCCASIONS;

  return (
    <section id="services" className="bg-[#F5F1E9] text-[#151515] py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-14">
          <div>
            <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#858585] mb-3">
              Curated Occasions
            </p>
            <h2 className="font-serif-display text-4xl md:text-5xl lg:text-6xl font-semibold tracking-tight text-[#151515]">
              Four signature ways to celebrate.
            </h2>
          </div>
          <p className="max-w-md text-sm md:text-base text-[#151515]/70 leading-relaxed">
            Every occasion carries its own visual language—from sculpted balloons to
            architectural wedding florals. Select an experience to customize it live.
          </p>
        </div>

        {/* Asymmetric Editorial Layout (not 4 identical cards) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* 1. Featured Wide Editorial Card (Birthday) */}
          <motion.article
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.5 }}
            onClick={() => onSelectOccasion(featured.id)}
            className="lg:col-span-7 group relative overflow-hidden rounded-xl bg-[#151515] text-[#F5F1E9] min-h-[420px] flex flex-col justify-end p-8 md:p-10 cursor-pointer"
          >
            <img
              src={featured.imageUrl}
              alt={featured.label}
              loading="lazy"
              className="absolute inset-0 h-full w-full object-cover opacity-55 group-hover:scale-105 transition-transform duration-700"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0B] via-[#0B0B0B]/45 to-transparent" />
            <div className="relative z-10">
              <span className="font-mono-tech text-[11px] uppercase tracking-[0.22em] text-[#C7A56B]">
                {featured.shortTag}
              </span>
              <h3 className="font-serif-display text-3xl md:text-4xl font-semibold mt-2">
                {featured.label}
              </h3>
              <p className="mt-3 text-sm text-[#F5F1E9]/80 max-w-lg leading-relaxed">
                {featured.description}
              </p>
              <div className="mt-6 flex items-center justify-between pt-5 border-t border-white/15">
                <span className="font-mono-tech text-xs text-[#C7A56B]">
                  From {formatINR(featured.packages[0].prices.sedan)}
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest group-hover:text-[#C7A56B] transition-colors">
                  Customize <ArrowUpRight className="h-4 w-4" />
                </span>
              </div>
            </div>
          </motion.article>

          {/* 2. Tall Editorial Panel (Anniversary) */}
          <motion.article
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.5, delay: 0.1 }}
            onClick={() => onSelectOccasion(second.id)}
            className="lg:col-span-5 group relative overflow-hidden rounded-xl bg-[#151515] text-[#F5F1E9] min-h-[420px] flex flex-col justify-end p-8 cursor-pointer"
          >
            <img
              src={second.imageUrl}
              alt={second.label}
              loading="lazy"
              className="absolute inset-0 h-full w-full object-cover opacity-50 group-hover:scale-105 transition-transform duration-700"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0B0B0B] via-[#0B0B0B]/55 to-transparent" />
            <div className="relative z-10">
              <span className="font-mono-tech text-[11px] uppercase tracking-[0.22em] text-[#C7A56B]">
                {second.shortTag}
              </span>
              <h3 className="font-serif-display text-3xl font-semibold mt-2">
                {second.label}
              </h3>
              <p className="mt-3 text-sm text-[#F5F1E9]/80 leading-relaxed">
                {second.description}
              </p>
              <div className="mt-6 flex items-center justify-between pt-5 border-t border-white/15">
                <span className="font-mono-tech text-xs text-[#C7A56B]">
                  From {formatINR(second.packages[0].prices.sedan)}
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-widest group-hover:text-[#C7A56B] transition-colors">
                  Customize <ArrowUpRight className="h-4 w-4" />
                </span>
              </div>
            </div>
          </motion.article>

          {/* 3. Light-Contrast Split Card (Wedding) */}
          <motion.article
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.5, delay: 0.15 }}
            onClick={() => onSelectOccasion(third.id)}
            className="lg:col-span-6 group bg-white border border-[#151515]/10 rounded-xl overflow-hidden grid grid-cols-1 sm:grid-cols-2 cursor-pointer hover:border-[#C7A56B] transition-colors"
          >
            <div className="relative min-h-[240px] overflow-hidden">
              <img
                src={third.imageUrl}
                alt={third.label}
                loading="lazy"
                className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-700"
              />
            </div>
            <div className="p-7 flex flex-col justify-between">
              <div>
                <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#C7A56B]">
                  {third.shortTag}
                </span>
                <h3 className="font-serif-display text-3xl font-semibold text-[#151515] mt-2">
                  {third.label}
                </h3>
                <p className="mt-3 text-sm text-[#151515]/70 leading-relaxed">
                  {third.description}
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-[#151515]/10 flex items-center justify-between">
                <span className="font-mono-tech text-xs font-medium text-[#151515]">
                  From {formatINR(third.packages[0].prices.sedan)}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-[#151515] group-hover:text-[#C7A56B]">
                  Select <ArrowUpRight className="h-4 w-4" />
                </span>
              </div>
            </div>
          </motion.article>

          {/* 4. Minimalist Dark Accent Card (New Baby) */}
          <motion.article
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-60px' }}
            transition={{ duration: 0.5, delay: 0.2 }}
            onClick={() => onSelectOccasion(fourth.id)}
            className="lg:col-span-6 group bg-[#151515] text-[#F5F1E9] rounded-xl overflow-hidden grid grid-cols-1 sm:grid-cols-2 cursor-pointer border border-transparent hover:border-[#C7A56B] transition-colors"
          >
            <div className="p-7 flex flex-col justify-between">
              <div>
                <span className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#C7A56B]">
                  {fourth.shortTag}
                </span>
                <h3 className="font-serif-display text-3xl font-semibold mt-2">
                  {fourth.label}
                </h3>
                <p className="mt-3 text-sm text-[#F5F1E9]/75 leading-relaxed">
                  {fourth.description}
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-white/10 flex items-center justify-between">
                <span className="font-mono-tech text-xs text-[#C7A56B]">
                  From {formatINR(fourth.packages[0].prices.sedan)}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold uppercase tracking-wider group-hover:text-[#C7A56B]">
                  Select <ArrowUpRight className="h-4 w-4" />
                </span>
              </div>
            </div>
            <div className="relative min-h-[240px] overflow-hidden">
              <img
                src={fourth.imageUrl}
                alt={fourth.label}
                loading="lazy"
                className="h-full w-full object-cover opacity-80 group-hover:scale-105 transition-transform duration-700"
              />
            </div>
          </motion.article>
        </div>
      </div>
    </section>
  );
}

