import { Check, Plus } from 'lucide-react';
import {
  SUPPORTED_VEHICLES,
  getPackagePriceForVehicle,
  getSupportedVehicleMeta,
  type CatalogView,
} from '../lib/catalog';
import { formatINR } from '../lib/pricing';
import type { CarType, OccasionId, PackageTier } from '../types/booking';
import { EmptyState, ErrorState, LoadingState } from './ui/AsyncState';

interface PackagesSectionProps {
  occasion: OccasionId;
  onOccasionChange: (id: OccasionId) => void;
  carType: CarType;
  onCarTypeChange: (type: CarType) => void;
  onSelectPackage: (tier: PackageTier) => void;
  catalog: CatalogView | null;
  catalogLoading: boolean;
  catalogError: string | null;
  onRetryCatalog: () => void;
}

export function PackagesSection({
  occasion,
  onOccasionChange,
  carType,
  onCarTypeChange,
  onSelectPackage,
  catalog,
  catalogLoading,
  catalogError,
  onRetryCatalog,
}: PackagesSectionProps) {
  const activeOccasionGroup =
    catalog?.occasions.find((o) => o.id === occasion) ?? catalog?.occasions[0] ?? null;

  const isEmpty = !catalogLoading && !catalogError && (!catalog || catalog.packages.length === 0);

  return (
    <section
      id="packages"
      className="bg-[#151515] text-[#F5F1E9] py-24 md:py-32 border-t border-white/10"
    >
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

          {catalog && catalog.occasions.length > 0 && (
            <div className="flex flex-wrap items-center gap-4">
              {/* Occasion Tabs */}
              <div className="inline-flex flex-wrap rounded-lg bg-[#0B0B0B] p-1 border border-white/10">
                {catalog.occasions.map((occ) => (
                  <button
                    key={occ.id}
                    type="button"
                    onClick={() => onOccasionChange(occ.id)}
                    className={`px-3.5 py-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      activeOccasionGroup?.id === occ.id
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
                {SUPPORTED_VEHICLES.map((model) => {
                  const supported = catalog.supportedCarTypes.includes(model.id);
                  return (
                    <button
                      key={model.id}
                      type="button"
                      disabled={!supported}
                      title={
                        supported
                          ? `${model.label} (${model.examples})`
                          : `${model.label} is not configured in the current catalog`
                      }
                      onClick={() => onCarTypeChange(model.id)}
                      className={`px-3 py-2 rounded-md text-xs font-mono-tech uppercase transition-colors ${
                        !supported
                          ? 'text-[#858585]/40 cursor-not-allowed'
                          : carType === model.id
                            ? 'bg-[#F5F1E9] text-[#0B0B0B] cursor-pointer'
                            : 'text-[#858585] hover:text-[#F5F1E9] cursor-pointer'
                      }`}
                    >
                      {model.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Loading / Error / Empty States */}
        {catalogLoading && (
          <LoadingState label="Loading live decoration packages from server…" />
        )}

        {!catalogLoading && catalogError && (
          <ErrorState
            title="Unable to load live package catalog"
            message={catalogError}
            onRetry={onRetryCatalog}
          />
        )}

        {isEmpty && (
          <EmptyState
            title="No decoration packages are currently active"
            description="Please check back shortly or refresh to fetch the latest catalog."
            action={
              <button
                type="button"
                onClick={onRetryCatalog}
                className="px-4 py-2 rounded-lg border border-[#C7A56B]/50 text-[#C7A56B] text-xs font-medium hover:bg-[#C7A56B]/10 cursor-pointer"
              >
                Refresh Catalog
              </button>
            }
          />
        )}

        {/* Live Package Tiers */}
        {!catalogLoading && !catalogError && activeOccasionGroup && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {activeOccasionGroup.packages.map((pkg) => {
                const vehiclePrice = getPackagePriceForVehicle(pkg, carType);
                const altVehicle: CarType = carType === 'sedan' ? 'suv' : 'sedan';
                const altPrice = getPackagePriceForVehicle(pkg, altVehicle);

                return (
                  <div
                    key={pkg.key}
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

                      <div className="mt-6 pb-6 border-b border-white/10 flex items-baseline justify-between gap-2">
                        <div>
                          {vehiclePrice !== null ? (
                            <>
                              <span className="font-mono-tech text-3xl font-medium text-[#F5F1E9]">
                                {formatINR(vehiclePrice)}
                              </span>
                              <span className="text-xs text-[#858585] ml-2 uppercase">
                                / {getSupportedVehicleMeta(carType).label}
                              </span>
                            </>
                          ) : (
                            <span className="text-sm text-rose-300">
                              Not available for {getSupportedVehicleMeta(carType).label}
                            </span>
                          )}
                        </div>
                        {altPrice !== null && (
                          <span className="font-mono-tech text-xs text-[#858585]">
                            {altVehicle === 'suv'
                              ? `SUV ${formatINR(altPrice)}`
                              : `Sedan ${formatINR(altPrice)}`}
                          </span>
                        )}
                      </div>

                      <ul className="mt-6 space-y-3.5">
                        {pkg.inclusions.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-3 text-sm text-[#F5F1E9]/85"
                          >
                            <Check className="h-4 w-4 text-[#C7A56B] shrink-0 mt-0.5" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={vehiclePrice === null}
                      onClick={() => {
                        onOccasionChange(activeOccasionGroup.id);
                        onSelectPackage(pkg.tier);
                      }}
                      className={`mt-8 w-full py-3.5 rounded-lg text-xs font-semibold uppercase tracking-[0.16em] transition-colors ${
                        vehiclePrice === null
                          ? 'bg-white/5 text-[#858585] border border-white/10 cursor-not-allowed'
                          : pkg.recommended
                            ? 'bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] cursor-pointer'
                            : 'bg-white/5 hover:bg-white/15 text-[#F5F1E9] border border-white/15 cursor-pointer'
                      }`}
                    >
                      {vehiclePrice === null
                        ? 'Unavailable for Vehicle'
                        : `Select ${pkg.name}`}
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Live Optional Extras */}
            {catalog && catalog.extras.length > 0 && (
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
                  {catalog.extras.map((extra) => (
                    <div
                      key={extra.dbId ?? extra.id}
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
            )}
          </>
        )}
      </div>
    </section>
  );
}
