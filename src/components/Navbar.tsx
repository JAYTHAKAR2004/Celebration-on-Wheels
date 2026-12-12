import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, User, X } from 'lucide-react';
import { BRAND } from '../config/brand';
import type { ApiUser } from '../lib/api';
import type { AppNotification } from '../types/notification';
import { CustomerNotificationsDrawer } from './CustomerNotificationsDrawer';

interface NavbarProps {
  onBookNow: () => void;
  onOpenAccount: () => void;
  authUser: ApiUser | null;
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
  onOpenAccount,
  authUser,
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
      className={`fixed top-0 inset-x-0 z-50 transition-colors duration-300 ${scrolled
        ? 'bg-[#0B0B0B]/96 border-b border-white/10 py-3.5'
        : 'bg-transparent py-5'
        }`}
    >
      <div className="mx-auto max-w-7xl px-6 lg:px-10 flex items-center justify-between">
        {/* Brand Logo */}
        <a href="#home" className="flex items-center gap-3 group">
          <img
            src="/logo.png"
            alt={`${BRAND.name} logo`}
            className="h-11 w-auto object-contain drop-shadow-[0_2px_10px_rgba(199,165,107,0.22)] transition-transform duration-300 group-hover:scale-105"
          />
          <div>
            <span className="block font-serif-display text-xl md:text-2xl font-semibold tracking-wide text-[#F5F1E9] leading-none">
              {BRAND.name}
            </span>
            <span className="block font-mono-tech text-[10px] uppercase tracking-[0.22em] text-[#C7A56B] mt-1">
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
            onClick={onOpenAccount}
            className="px-3.5 py-2 rounded-full border border-white/15 bg-[#151515] hover:border-[#C7A56B] text-[#F5F1E9] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <User className="h-3.5 w-3.5 text-[#C7A56B]" />
            <span>{authUser ? authUser.fullName.split(' ')[0] : 'Sign In'}</span>
          </button>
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
            onClick={onOpenAccount}
            aria-label={authUser ? 'Open account dashboard' : 'Sign in'}
            className="h-9 w-9 rounded-full border border-white/15 bg-[#151515] text-[#C7A56B] flex items-center justify-center cursor-pointer"
          >
            <User className="h-4 w-4" />
          </button>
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

