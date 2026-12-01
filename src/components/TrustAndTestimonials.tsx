import { Award, CheckCircle2, Home, Palette, Shield, Wallet } from 'lucide-react';

const BENEFITS = [
  {
    icon: Home,
    title: 'Decoration at your doorstep',
    text: 'We come to your home, hotel, or venue anywhere in Ahmedabad—no driving a decorated car through traffic.',
  },
  {
    icon: Shield,
    title: 'Paint-safe materials',
    text: 'Non-abrasive micro-suction, cushioned floral bases, and satin ribbons that leave zero residue or scratches.',
  },
  {
    icon: Award,
    title: 'Professional decoration team',
    text: 'Trained automotive stylists who respect luxury clearcoats, sensors, and camera housings.',
  },
  {
    icon: CheckCircle2,
    title: 'Transparent pricing',
    text: 'Clear Sedan and SUV rates with instant travel and surcharge calculation—no hidden fees.',
  },
  {
    icon: Wallet,
    title: 'Only 30% advance',
    text: 'Reserve your slot with a 30% UPI advance; pay the remaining 70% after the reveal at your doorstep.',
  },
  {
    icon: Palette,
    title: 'Personalized decoration',
    text: 'Custom colour palettes, name banners, and add-ons tailored to your celebration.',
  },
];

const PLACEHOLDER_TESTIMONIALS = [
  {
    slot: 'Client Review Slot 01',
    occasion: 'Birthday · Sedan',
    quote:
      'Placeholder: Verified customer feedback will appear here once submitted via our post-celebration WhatsApp feedback link.',
  },
  {
    slot: 'Client Review Slot 02',
    occasion: 'Wedding · SUV',
    quote:
      'Placeholder: Authentic client stories and photos from Ahmedabad celebrations will be published here after verification.',
  },
  {
    slot: 'Client Review Slot 03',
    occasion: 'New Baby · SUV',
    quote:
      'Placeholder: Real customer ratings and comments are never fabricated—submit yours using the Feedback button in the footer.',
  },
];

export function TrustAndTestimonials() {
  return (
    <section className="bg-[#F5F1E9] text-[#151515] py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        {/* Trust & Benefits */}
        <div className="max-w-2xl mb-14">
          <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#858585] mb-3">
            The Standard
          </p>
          <h2 className="font-serif-display text-4xl md:text-5xl font-semibold tracking-tight">
            Built for discerning car owners.
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8 pb-20 border-b border-[#151515]/12">
          {BENEFITS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="flex items-start gap-4">
                <div className="h-11 w-11 rounded-lg bg-[#151515] text-[#C7A56B] flex items-center justify-center shrink-0">
                  <Icon className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-[#151515]">
                    {item.title}
                  </h3>
                  <p className="text-sm text-[#151515]/70 mt-1.5 leading-relaxed">
                    {item.text}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Customer Testimonials (Transparent Placeholder Content) */}
        <div className="pt-20">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
            <div>
              <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#858585] mb-2">
                Customer Voices (Preview)
              </p>
              <h3 className="font-serif-display text-3xl md:text-4xl font-semibold">
                Real reviews, never invented.
              </h3>
            </div>
            <span className="font-mono-tech text-xs px-3 py-1.5 rounded-full border border-[#151515]/20 text-[#151515]/70">
              Placeholder Layout · Awaiting Verified Submissions
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {PLACEHOLDER_TESTIMONIALS.map((t) => (
              <div
                key={t.slot}
                className="rounded-xl bg-white border border-dashed border-[#151515]/25 p-7 flex flex-col justify-between"
              >
                <p className="text-sm text-[#151515]/75 italic leading-relaxed">
                  “{t.quote}”
                </p>
                <div className="mt-6 pt-4 border-t border-[#151515]/10 flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#151515]">{t.slot}</span>
                  <span className="font-mono-tech text-[#858585]">{t.occasion}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

