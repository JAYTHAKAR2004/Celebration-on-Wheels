import { Check, Plus } from 'lucide-react';
import {
  CAR_MODELS,
  OCCASIONS,
  OPTIONAL_EXTRAS,
  getCarModelInfo,
  getOccasionConfig,
} from '../config/pricing';
import { formatINR } from '../lib/pricing';
import type { CarType, OccasionId, PackageTier } from '../types/booking';

interface PackagesSectionProps {
  occasion: OccasionId;
  onOccasionChange: (id: OccasionId) => void;
  carType: CarType;
  onCarTypeChange: (type: CarType) => void;
  onSelectPackage: (tier: PackageTier) => void;
}

export function PackagesSection({
  occasion,
  onOccasionChange,
  carType,
  onCarTypeChange,
  onSelectPackage,
}: PackagesSectionProps) {
  const occasionCfg = getOccasionConfig(occasion);

  return (
    <section id="packages" className="bg-[#151515] text-[#F5F1E9] py-24 md:py-32 border-t border-white/10">
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        {/* Header & Controls */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8 mb-14">
          <div>
            <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#C7A56B] mb-3">
              Transparent Packages
            </p>
            <h2 className="font-serif-display text-4xl md:text-5xl font-semibold tracking-tight">
              Tailored to your vehicle & moment.
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            {/* Occasion Tabs */}
            <div className="inline-flex flex-wrap rounded-lg bg-[#0B0B0B] p-1 border border-white/10">
              {OCCASIONS.map((occ) => (
                <button
                  key={occ.id}
                  type="button"
                  onClick={() => onOccasionChange(occ.id)}
                  className={`px-3.5 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    occasion === occ.id
                      ? 'bg-[#C7A56B] text-[#0B0B0B]'
                      : 'text-[#858585] hover:text-[#F5F1E9]'
                  }`}
                >
                  {occ.label}
                </button>
              ))}
            </div>

            {/* Vehicle Model Toggle */}
            <div className="inline-flex flex-wrap rounded-lg bg-[#0B0B0B] p-1 border border-white/10">
              {CAR_MODELS.map((model) => (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => onCarTypeChange(model.id)}
                  className={`px-3 py-2 rounded-md text-xs font-mono-tech uppercase transition-colors cursor-pointer ${
                    carType === model.id
                      ? 'bg-[#F5F1E9] text-[#0B0B0B]'
                      : 'text-[#858585] hover:text-[#F5F1E9]'
                  }`}
                >
                  {model.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 3 Package Tiers */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {occasionCfg.packages.map((pkg) => (
            <div
              key={pkg.tier}
              className={`rounded-xl p-8 flex flex-col justify-between border transition-colors ${
                pkg.recommended
                  ? 'bg-[#0B0B0B] border-[#C7A56B]'
                  : 'bg-[#0B0B0B]/70 border-white/10 hover:border-white/25'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-serif-display text-3xl font-semibold">
                    {pkg.name}
                  </h3>
                  {pkg.recommended && (
                    <span className="font-mono-tech text-[10px] uppercase tracking-widest px-2.5 py-1 rounded-full bg-[#C7A56B]/15 text-[#C7A56B] border border-[#C7A56B]/40">
                      Most Chosen
                    </span>
                  )}
                </div>
                <p className="text-sm text-[#858585] mt-2">{pkg.subtitle}</p>

                <div className="mt-6 pb-6 border-b border-white/10 flex items-baseline justify-between">
                  <div>
                    <span className="font-mono-tech text-3xl font-medium text-[#F5F1E9]">
                      {formatINR(pkg.prices[carType])}
                    </span>
                    <span className="text-xs text-[#858585] ml-2 uppercase">
                      / {getCarModelInfo(carType).label}
                    </span>
                  </div>
                  <span className="font-mono-tech text-xs text-[#858585]">
                    {carType === 'sedan'
                      ? `SUV ${formatINR(pkg.prices.suv)}`
                      : `Sedan ${formatINR(pkg.prices.sedan)}`}
                  </span>
                </div>

                <ul className="mt-6 space-y-3.5">
                  {pkg.inclusions.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-sm text-[#F5F1E9]/85">
                      <Check className="h-4 w-4 text-[#C7A56B] shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                onClick={() => onSelectPackage(pkg.tier)}
                className={`mt-8 w-full py-3.5 rounded-lg text-xs font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer ${
                  pkg.recommended
                    ? 'bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B]'
                    : 'bg-white/5 hover:bg-white/15 text-[#F5F1E9] border border-white/15'
                }`}
              >
                Select {pkg.name}
              </button>
            </div>
          ))}
        </div>

        {/* Optional Extras */}
        <div className="mt-14 pt-12 border-t border-white/10">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-6">
            <h3 className="font-serif-display text-2xl font-semibold">
              Optional Celebration Add-Ons
            </h3>
            <span className="text-xs text-[#858585]">
              Add any combination in Step 2 of booking
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {OPTIONAL_EXTRAS.map((extra) => (
              <div
                key={extra.id}
                className="rounded-lg bg-[#0B0B0B] border border-white/10 p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[#F5F1E9]">
                      {extra.name}
                    </span>
                    <Plus className="h-4 w-4 text-[#C7A56B] shrink-0" />
                  </div>
                  <p className="text-xs text-[#858585] mt-2 leading-relaxed">
                    {extra.description}
                  </p>
                </div>
                <p className="font-mono-tech text-sm text-[#C7A56B] mt-4">
                  {formatINR(extra.price)}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

