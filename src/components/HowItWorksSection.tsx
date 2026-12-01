import { motion } from 'framer-motion';

const STAGES = [
  {
    step: '01',
    title: 'Choose your celebration.',
    detail:
      'Pick Birthday, Anniversary, Wedding, or New Baby homecoming—each with tailored floral, balloon, and ribbon styling.',
  },
  {
    step: '02',
    title: 'Customize your car.',
    detail:
      'Select your Sedan or SUV, preview your paint colour in the studio, and choose your package tier and optional add-ons.',
  },
  {
    step: '03',
    title: 'Schedule your doorstep decoration.',
    detail:
      'Share your Ahmedabad address, preferred time slot, and pay a 30% advance via UPI. Our team confirms availability on WhatsApp.',
  },
  {
    step: '04',
    title: 'Celebrate your special moment.',
    detail:
      'Our stylists arrive at your doorstep with paint-safe materials and transform your car in 45–90 minutes, ready for the reveal.',
  },
];

export function HowItWorksSection() {
  return (
    <section
      id="how-it-works"
      className="bg-[#0B0B0B] text-[#F5F1E9] py-24 md:py-32 border-t border-white/10"
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-10">
        <div className="max-w-2xl mb-16">
          <p className="font-mono-tech text-xs uppercase tracking-[0.25em] text-[#C7A56B] mb-3">
            The Doorstep Process
          </p>
          <h2 className="font-serif-display text-4xl md:text-5xl font-semibold tracking-tight">
            Effortless from studio to driveway.
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-8 relative">
          {STAGES.map((item, idx) => (
            <motion.div
              key={item.step}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-50px' }}
              transition={{ duration: 0.45, delay: idx * 0.08 }}
              className="relative pt-6 border-t border-white/15"
            >
              <span className="font-mono-tech text-sm text-[#C7A56B] block mb-4">
                {item.step} —
              </span>
              <h3 className="font-serif-display text-2xl font-semibold text-[#F5F1E9] mb-3">
                {item.title}
              </h3>
              <p className="text-sm text-[#858585] leading-relaxed">
                {item.detail}
              </p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}

