import { MapPin, MessageCircle, Phone } from 'lucide-react';
import { BRAND } from '../config/brand';
import { buildWhatsAppUrl } from '../lib/booking';

interface FooterProps {
  onOpenAdmin: () => void;
  onOpenFeedback: () => void;
}

export function Footer({ onOpenAdmin, onOpenFeedback }: FooterProps) {
  const quickWhatsAppUrl = buildWhatsAppUrl(
    `Hello ${BRAND.name}, I would like to enquire about doorstep car decoration in Ahmedabad.`
  );

  return (
    <>
      <footer
        id="contact"
        className="bg-[#0B0B0B] text-[#F5F1E9] pt-20 pb-12 border-t border-white/10"
      >
        <div className="mx-auto max-w-7xl px-6 lg:px-10">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10 pb-14 border-b border-white/10">
            <div className="md:col-span-5 space-y-4">
              <div className="flex items-center gap-4">
                <img
                  src="/logo.png"
                  alt={`${BRAND.name} logo`}
                  className="h-14 w-auto object-contain drop-shadow-[0_2px_12px_rgba(199,165,107,0.22)]"
                />
                <h3 className="font-serif-display text-3xl font-semibold text-[#F5F1E9]">
                  {BRAND.name}
                </h3>
              </div>
              <p className="text-sm text-[#858585] max-w-sm leading-relaxed">
                {BRAND.description}
              </p>
              <div className="space-y-2 pt-2 text-xs text-[#F5F1E9]/80">
                <div className="flex items-center gap-2">
                  <MapPin className="h-4 w-4 text-[#C7A56B]" />
                  <span>{BRAND.city}</span>
                </div>
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4 text-[#C7A56B]" />
                  <a
                    href={quickWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-[#C7A56B] transition-colors"
                  >
                    WhatsApp: {BRAND.whatsappDisplay}
                  </a>
                </div>
              </div>
            </div>

            <div className="md:col-span-3">
              <p className="font-mono-tech text-xs uppercase tracking-[0.2em] text-[#C7A56B] mb-4">
                Navigation
              </p>
              <ul className="space-y-2.5 text-sm text-[#858585]">
                <li>
                  <a href="#home" className="hover:text-[#F5F1E9]">
                    Home
                  </a>
                </li>
                <li>
                  <a href="#services" className="hover:text-[#F5F1E9]">
                    Our Services
                  </a>
                </li>
                <li>
                  <a href="#studio" className="hover:text-[#F5F1E9]">
                    Car Studio
                  </a>
                </li>
                <li>
                  <a href="#gallery" className="hover:text-[#F5F1E9]">
                    Gallery
                  </a>
                </li>
                <li>
                  <a href="#how-it-works" className="hover:text-[#F5F1E9]">
                    How It Works
                  </a>
                </li>
                <li>
                  <a href="#booking" className="hover:text-[#F5F1E9]">
                    Book Now
                  </a>
                </li>
              </ul>
            </div>

            <div className="md:col-span-4">
              <p className="font-mono-tech text-xs uppercase tracking-[0.2em] text-[#C7A56B] mb-4">
                Services & Desk
              </p>
              <ul className="space-y-2.5 text-sm text-[#858585]">
                <li>Birthday Car Decoration</li>
                <li>Anniversary Car Styling</li>
                <li>Wedding Procession Florals</li>
                <li>New Baby Homecoming</li>
              </ul>
              <div className="mt-6 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={onOpenFeedback}
                  className="px-4 py-2 rounded-lg border border-white/15 text-xs text-[#F5F1E9] hover:border-[#C7A56B] cursor-pointer"
                >
                  Leave Feedback
                </button>
                <button
                  type="button"
                  onClick={onOpenAdmin}
                  className="px-4 py-2 rounded-lg border border-white/15 text-xs text-[#858585] hover:text-[#F5F1E9] hover:border-white/30 cursor-pointer"
                >
                  Admin Desk
                </button>
              </div>
            </div>
          </div>

          <div className="pt-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#858585]">
            <p>
              © {new Date().getFullYear()} {BRAND.name}. All rights reserved.
            </p>
            <p>{BRAND.tagline}</p>
          </div>
        </div>
      </footer>

      {/* Floating WhatsApp Button */}
      <a
        href={quickWhatsAppUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat on WhatsApp"
        className="fixed bottom-6 right-6 z-40 h-14 w-14 rounded-full bg-[#25D366] hover:bg-[#22C35E] text-[#0B0B0B] shadow-xl flex items-center justify-center transition-transform hover:scale-105"
      >
        <MessageCircle className="h-6 w-6" />
      </a>
    </>
  );
}

