import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, X } from 'lucide-react';
import { BRAND } from '../config/brand';
import type { AppNotification } from '../types/notification';
import { CustomerNotificationsDrawer } from './CustomerNotificationsDrawer';

interface NavbarProps {
  onBookNow: () => void;
  notifications: AppNotification[];
  onMarkNotificationRead: (id: string) => void;
  onMarkAllCustomerRead: () => void;
  onDeleteNotification: (id: string) => void;
}

const NAV_LINKS = [
  { label: 'Home', href: '#home' },
  { label: 'Our Services', href: '#services' },
  { label: 'Experience', href: '#studio' },
  { label: 'Gallery', href: '#gallery' },
  { label: 'How It Works', href: '#how-it-works' },
  { label: 'Contact', href: '#contact' },
];

export function Navbar({
  onBookNow,
  notifications,
  onMarkNotificationRead,
  onMarkAllCustomerRead,
  onDeleteNotification,
}: NavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ${
        scrolled
          ? 'bg-[#0B0B0B]/92 backdrop-blur-md border-b border-white/10 py-3.5'
          : 'bg-transparent py-5'
      }`}
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-10 flex items-center justify-between">
        {/* Brand Logo */}
        <a href="#home" className="flex items-center gap-3 group">
          <div className="h-9 w-9 rounded-full border border-[#C7A56B]/60 flex items-center justify-center bg-[#151515] group-hover:border-[#C7A56B] transition-colors">
            <span className="font-serif-display text-lg font-semibold text-[#C7A56B]">
              C
            </span>
          </div>
          <div>
            <span className="block font-serif-display text-lg md:text-xl font-semibold tracking-wide text-[#F5F1E9] leading-none">
              {BRAND.name}
            </span>
            <span className="block font-mono-tech text-[10px] uppercase tracking-[0.22em] text-[#858585] mt-1">
              Ahmedabad
            </span>
          </div>
        </a>

        {/* Desktop Links */}
        <nav className="hidden lg:flex items-center gap-8" aria-label="Primary">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-xs uppercase tracking-[0.16em] text-[#F5F1E9]/80 hover:text-[#C7A56B] transition-colors"
            >
              {link.label}
            </a>
          ))}
        </nav>

        {/* Actions */}
        <div className="hidden lg:flex items-center gap-3">
          <CustomerNotificationsDrawer
            notifications={notifications}
            onMarkRead={onMarkNotificationRead}
            onMarkAllRead={onMarkAllCustomerRead}
            onDelete={onDeleteNotification}
          />
          <button
            type="button"
            onClick={onBookNow}
            className="px-5 py-2.5 rounded-full bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-xs font-semibold uppercase tracking-[0.15em] transition-colors cursor-pointer"
          >
            Book Now
          </button>
        </div>

        {/* Mobile Actions & Menu Toggle */}
        <div className="lg:hidden flex items-center gap-2">
          <CustomerNotificationsDrawer
            notifications={notifications}
            onMarkRead={onMarkNotificationRead}
            onMarkAllRead={onMarkAllCustomerRead}
            onDelete={onDeleteNotification}
          />
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            className="p-2 text-[#F5F1E9] hover:text-[#C7A56B] cursor-pointer"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          >
            {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="lg:hidden bg-[#0B0B0B] border-b border-white/10 overflow-hidden"
          >
            <div className="px-6 py-6 flex flex-col gap-4">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileOpen(false)}
                  className="text-sm uppercase tracking-[0.16em] text-[#F5F1E9] py-2 border-b border-white/5"
                >
                  {link.label}
                </a>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  onBookNow();
                }}
                className="mt-2 w-full py-3 rounded-full bg-[#C7A56B] text-[#0B0B0B] text-xs font-semibold uppercase tracking-[0.16em] cursor-pointer"
              >
                Book Now
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

