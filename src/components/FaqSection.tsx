import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

const FAQS = [
  {
    q: 'How early should I book?',
    a: 'We recommend booking at least 24–48 hours in advance, especially for weekends and weddings. Same-day slots are possible; bookings requested less than 3 hours before the slot incur a +20% urgent surcharge.',
  },
  {
    q: 'Is the decoration safe for car paint?',
    a: 'Yes. We strictly avoid harsh glues, masking tape, or abrasive wires. All ribbons, balloons, and floral bases use paint-safe 3M micro-suction, cushioned foam, and satin ties that remove cleanly.',
  },
  {
    q: 'How much advance payment is required?',
    a: 'Only 30% of the total booking amount is requested via UPI to reserve your slot. The remaining 70% balance is payable at your doorstep once the decoration is complete. Your booking is confirmed only after our team responds on WhatsApp.',
  },
  {
    q: 'Can I customize the decoration?',
    a: 'Yes! You can choose your car type, colour theme, occasion package, custom name/photo banner, and extras like cold-fire fountains or a 1-hour photographer.',
  },
  {
    q: 'What happens if I cancel?',
    a: 'Cancellations made at least 24 hours before the scheduled slot receive a full advance refund or free reschedule. Cancellations within 24 hours can be rescheduled once at no extra charge; custom printed banners already produced are non-refundable.',
  },
  {
    q: 'Are there additional travel charges?',
    a: 'The first 8 km from Ahmedabad city centre are completely free. Beyond 8 km, a transparent ₹10/km travel charge applies.',
  },
  {
    q: 'Are weekend and wedding surcharges applicable?',
    a: 'Weekend bookings (Saturday or Sunday) carry a +15% surcharge, and wedding bookings carry a +15% ceremonial surcharge. Late-night slots (10 PM to 6 AM) or urgent bookings (<3 hours notice) carry a +20% surcharge—and urgent and late-night charges never stack with each other.',
  },
];

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section
      id="faq"
      className="bg-[#0B0B0B] text-[#F5F1E9] py-24 md:py-32 border-t border-white/10"
    >
      <div className="mx-auto max-w-4xl px-6 lg:px-10">
        <div className="mb-12">
          <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#C7A56B] mb-3">
            Clarity & Policies
          </p>
          <h2 className="font-serif-display text-4xl md:text-5xl font-semibold tracking-tight">
            Frequently Asked Questions
          </h2>
        </div>

        <div className="divide-y divide-white/10 border-y border-white/10">
          {FAQS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div key={item.q} className="py-5">
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="w-full flex items-center justify-between gap-4 text-left cursor-pointer group"
                >
                  <span className="text-base md:text-lg font-medium text-[#F5F1E9] group-hover:text-[#C7A56B] transition-colors">
                    {item.q}
                  </span>
                  <ChevronDown
                    className={`h-5 w-5 text-[#C7A56B] shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <p className="mt-3 text-sm text-[#858585] leading-relaxed pr-8">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

