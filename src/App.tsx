import { lazy, Suspense, useEffect, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { io } from 'socket.io-client';
import { AdminAndFeedbackModal } from './components/AdminAndFeedbackModal';
import { AuthAndAccountModal } from './components/AuthAndAccountModal';
import { BookingSection } from './components/BookingSection';
import { FaqSection } from './components/FaqSection';
import { Footer } from './components/Footer';
import { GallerySection } from './components/GallerySection';
import { Hero } from './components/Hero';
import { HowItWorksSection } from './components/HowItWorksSection';
import { Navbar } from './components/Navbar';
import { OccasionsSection } from './components/OccasionsSection';
import { PackagesSection } from './components/PackagesSection';
import { TrustAndTestimonials } from './components/TrustAndTestimonials';
import { CarStudio } from './components/studio/CarStudio';
import { CAR_COLORS, TRAVEL_RULES } from './config/pricing';
import { usePackageCatalog } from './hooks/usePackageCatalog';
import {
  SOCKET_BASE_URL,
  getAccessToken,
  notificationsApi,
  tryRefreshSession,
  type ApiUser,
} from './lib/api';
import { getIstDateString } from './lib/booking-flow';
import {
  addNotification,
  deleteNotification,
  loadLocalBookings,
  loadNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  saveLocalBooking,
  triggerAdminBrowserPush,
} from './lib/notifications';
import type {
  CarColorOption,
  CarType,
  CustomerDetails,
  ExtraId,
  OccasionId,
  PackageTier,
} from './types/booking';
import type { AppNotification, LocalBookingRecord } from './types/notification';

const LazyLetterPortalOverlay = lazy(() =>
  import('./components/LetterPortalOverlay').then((m) => ({
    default: m.LetterPortalOverlay,
  }))
);

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function canUse3DPortal(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 768) return false;
  if (prefersReducedMotion()) return false;
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.hardwareConcurrency === 'number' &&
    navigator.hardwareConcurrency <= 2
  ) {
    return false;
  }
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}

export function App() {
  const [occasion, setOccasion] = useState<OccasionId>('birthday');
  const [carType, setCarType] = useState<CarType>('sedan');
  const [carColor, setCarColor] = useState<CarColorOption>(CAR_COLORS[0]);
  const [packageTier, setPackageTier] = useState<PackageTier>('tier2');
  const [extras, setExtras] = useState<ExtraId[]>([]);
  const [modalMode, setModalMode] = useState<'admin' | 'feedback' | null>(null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [authUser, setAuthUser] = useState<ApiUser | null>(null);
  const [showIntro, setShowIntro] = useState<boolean>(() => !prefersReducedMotion());
  const {
    catalog,
    loading: catalogLoading,
    error: catalogError,
    retry: retryCatalog,
  } = usePackageCatalog();

  const [notifications, setNotifications] = useState<AppNotification[]>(() =>
    loadNotifications()
  );
  const [localBookings, setLocalBookings] = useState<LocalBookingRecord[]>(() =>
    loadLocalBookings()
  );

  const [customer, setCustomer] = useState<CustomerDetails>({
    fullName: '',
    whatsappNumber: '',
    bookingDate: getIstDateString(),
    preferredTime: '18:00',
    address: '',
    distanceKm: TRAVEL_RULES.defaultDistanceKm,
    bannerText: '',
  });

  // Restore backend session silently if available
  useEffect(() => {
    tryRefreshSession()
      .then((res) => {
        if (res?.user) {
          setAuthUser(res.user);
        }
      })
      .catch(() => {});
  }, []);

  // Connect Socket.IO & sync persistent notifications when signed in
  useEffect(() => {
    if (!authUser) return;
    const token = getAccessToken();
    if (!token) return;

    notificationsApi
      .list()
      .then((res) => {
        const mapped: AppNotification[] = res.items.map((n) => ({
          notification_id: n.id,
          user_id: n.userId,
          audience: n.audience === 'ADMIN' ? 'admin' : 'customer',
          title: n.title,
          message: n.message,
          notification_type: n.type.toLowerCase() as AppNotification['notification_type'],
          related_booking_id: n.relatedBookingId ?? 'COW',
          is_read: n.isRead,
          created_at: n.createdAt,
          dedupe_key: `server:${n.id}`,
        }));
        if (mapped.length > 0) {
          setNotifications((prev) => {
            const existingIds = new Set(prev.map((p) => p.notification_id));
            const merged = [...mapped.filter((m) => !existingIds.has(m.notification_id)), ...prev];
            return merged;
          });
        }
      })
      .catch(() => {});

    const socket = io(SOCKET_BASE_URL, {
      auth: { token },
      withCredentials: true,
      reconnectionAttempts: 3,
    });

    socket.on('notification:created', (incoming: {
      id: string;
      userId: string;
      audience: 'ADMIN' | 'CUSTOMER';
      title: string;
      message: string;
      type: string;
      relatedBookingId?: string | null;
      isRead: boolean;
      createdAt: string;
    }) => {
      const nextItem: AppNotification = {
        notification_id: incoming.id,
        user_id: incoming.userId,
        audience: incoming.audience === 'ADMIN' ? 'admin' : 'customer',
        title: incoming.title,
        message: incoming.message,
        notification_type: incoming.type.toLowerCase() as AppNotification['notification_type'],
        related_booking_id: incoming.relatedBookingId ?? 'COW',
        is_read: incoming.isRead,
        created_at: incoming.createdAt,
        dedupe_key: `server:${incoming.id}`,
      };
      setNotifications((prev) =>
        prev.some((p) => p.notification_id === nextItem.notification_id)
          ? prev
          : [nextItem, ...prev]
      );
    });

    return () => {
      socket.disconnect();
    };
  }, [authUser]);

  const scrollTo = (id: string) => {
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleToggleExtra = (id: ExtraId) => {
    setExtras((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSelectOccasionFromGrid = (id: OccasionId) => {
    setOccasion(id);
    scrollTo('studio');
  };

  const handleSelectPackage = (tier: PackageTier) => {
    setPackageTier(tier);
    scrollTo('booking');
  };

  const handleBookingDispatched = (record: LocalBookingRecord) => {
    setLocalBookings(saveLocalBooking(record));

    let next = notifications;
    next = addNotification(next, {
      user_id: record.customerPhone || 'customer',
      audience: 'customer',
      title: 'Booking Request Prepared',
      message: `Your ${record.occasion} (${record.packageName}) request ${record.bookingId} is ready in WhatsApp. Confirmation happens once our team replies.`,
      notification_type: 'booking_submitted',
      related_booking_id: record.bookingId,
    }).list;

    next = addNotification(next, {
      user_id: 'admin',
      audience: 'admin',
      title: `New Booking: ${record.customerName}`,
      message: `${record.occasion} · ${record.packageName} (${record.carType.toUpperCase()}) for ${record.bookingDate} at ${record.preferredTime}.`,
      notification_type: 'new_booking',
      related_booking_id: record.bookingId,
    }).list;

    if (record.upiTransactionId) {
      next = addNotification(next, {
        user_id: 'admin',
        audience: 'admin',
        title: `Advance Payment Reported (${record.bookingId})`,
        message: `Customer ${record.customerName} reported UTR ${record.upiTransactionId} for ₹${record.advance}. Pending staff verification.`,
        notification_type: 'advance_reported',
        related_booking_id: record.bookingId,
      }).list;
    }

    setNotifications(next);

    triggerAdminBrowserPush({
      customerName: record.customerName,
      bookingId: record.bookingId,
      occasion: record.occasion,
      onClick: () => setModalMode('admin'),
    });
  };

  const handleStaffAction = (
    bookingId: string,
    action: 'verify_payment' | 'confirm' | 'reschedule' | 'cancel' | 'reminder'
  ) => {
    const target = localBookings.find((b) => b.bookingId === bookingId);
    if (!target) return;

    const updated: LocalBookingRecord = {
      ...target,
      paymentVerified:
        action === 'verify_payment' ? true : target.paymentVerified,
      status:
        action === 'confirm'
          ? 'confirmed'
          : action === 'reschedule'
            ? 'rescheduled'
            : action === 'cancel'
              ? 'cancelled'
              : target.status,
    };
    setLocalBookings(saveLocalBooking(updated));

    let next = notifications;
    if (action === 'verify_payment') {
      next = addNotification(next, {
        user_id: 'admin',
        audience: 'admin',
        title: `Payment Verified by Staff (${bookingId})`,
        message: `Staff marked ₹${target.advance} advance from ${target.customerName} as verified.`,
        notification_type: 'payment_verified',
        related_booking_id: bookingId,
      }).list;
      next = addNotification(next, {
        user_id: target.customerPhone,
        audience: 'customer',
        title: `Advance Payment Verified`,
        message: `Our team verified your ₹${target.advance} advance for booking ${bookingId}.`,
        notification_type: 'payment_verified',
        related_booking_id: bookingId,
      }).list;
    } else if (action === 'confirm') {
      next = addNotification(next, {
        user_id: 'admin',
        audience: 'admin',
        title: `Booking Confirmed (${bookingId})`,
        message: `Confirmed ${target.customerName}'s ${target.occasion} slot on ${target.bookingDate}.`,
        notification_type: 'booking_confirmed',
        related_booking_id: bookingId,
      }).list;
      next = addNotification(next, {
        user_id: target.customerPhone,
        audience: 'customer',
        title: `Booking Confirmed by Staff`,
        message: `Your ${target.occasion} decoration (${bookingId}) is confirmed for ${target.bookingDate} at ${target.preferredTime}.`,
        notification_type: 'booking_confirmed',
        related_booking_id: bookingId,
      }).list;
    } else if (action === 'reschedule') {
      next = addNotification(next, {
        user_id: target.customerPhone,
        audience: 'customer',
        title: `Booking Rescheduled`,
        message: `Booking ${bookingId} has been marked as rescheduled. Please check WhatsApp for updated slot timing.`,
        notification_type: 'booking_rescheduled',
        related_booking_id: bookingId,
      }).list;
    } else if (action === 'cancel') {
      next = addNotification(next, {
        user_id: 'admin',
        audience: 'admin',
        title: `Booking Cancelled (${bookingId})`,
        message: `Booking ${bookingId} for ${target.customerName} was cancelled.`,
        notification_type: 'booking_cancelled',
        related_booking_id: bookingId,
      }).list;
      next = addNotification(next, {
        user_id: target.customerPhone,
        audience: 'customer',
        title: `Booking Cancelled`,
        message: `Your booking ${bookingId} has been cancelled. Contact us on WhatsApp for refund or rebooking.`,
        notification_type: 'booking_cancelled',
        related_booking_id: bookingId,
      }).list;
    } else if (action === 'reminder') {
      next = addNotification(next, {
        user_id: target.customerPhone,
        audience: 'customer',
        title: `Upcoming Booking Reminder`,
        message: `Reminder: ${target.occasion} car decoration (${bookingId}) is scheduled for ${target.bookingDate} at ${target.preferredTime}.`,
        notification_type: 'booking_reminder',
        related_booking_id: bookingId,
      }).list;
    }

    setNotifications(next);
  };

  const handleFeedbackSubmitted = (payload: {
    name: string;
    bookingId: string;
    rating: number;
  }) => {
    const { list } = addNotification(notifications, {
      user_id: 'admin',
      audience: 'admin',
      title: `New ${payload.rating}★ Customer Feedback`,
      message: `${payload.name} opened WhatsApp to submit a ${payload.rating}-star review (${payload.bookingId}).`,
      notification_type: 'new_feedback',
      related_booking_id: payload.bookingId,
      dedupe_key: `admin:new_feedback:${payload.bookingId}:${payload.name}:${payload.rating}`,
    });
    setNotifications(list);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen bg-[#0B0B0B] text-[#F5F1E9]">
        <Navbar
          onBookNow={() => scrollTo('booking')}
          onOpenAccount={() => setAccountModalOpen(true)}
          authUser={authUser}
          notifications={notifications}
          onMarkNotificationRead={(id) =>
            setNotifications((prev) => markNotificationRead(prev, id))
          }
          onMarkAllCustomerRead={() =>
            setNotifications((prev) => markAllNotificationsRead(prev, 'customer'))
          }
          onDeleteNotification={(id) =>
            setNotifications((prev) => deleteNotification(prev, id))
          }
        />

        <main>
          <Hero
            onCreateCelebration={() => scrollTo('studio')}
            onExploreServices={() => scrollTo('services')}
          />

          <OccasionsSection onSelectOccasion={handleSelectOccasionFromGrid} />

          <CarStudio
            carType={carType}
            onCarTypeChange={setCarType}
            carColor={carColor}
            onCarColorChange={setCarColor}
            occasion={occasion}
            onOccasionChange={setOccasion}
            packageTier={packageTier}
            onPackageTierChange={setPackageTier}
            onProceedToBook={() => scrollTo('booking')}
          />

          <PackagesSection
            occasion={occasion}
            onOccasionChange={setOccasion}
            carType={carType}
            onCarTypeChange={setCarType}
            onSelectPackage={handleSelectPackage}
            catalog={catalog}
            catalogLoading={catalogLoading}
            catalogError={catalogError}
            onRetryCatalog={retryCatalog}
          />

          <HowItWorksSection />

          <GallerySection />

          <TrustAndTestimonials />

          <BookingSection
            occasion={occasion}
            onOccasionChange={setOccasion}
            carType={carType}
            onCarTypeChange={setCarType}
            carColor={carColor}
            packageTier={packageTier}
            onPackageTierChange={setPackageTier}
            extras={extras}
            onToggleExtra={handleToggleExtra}
            customer={customer}
            onCustomerChange={setCustomer}
            onBookingDispatched={handleBookingDispatched}
            authUser={authUser}
            onRequestLogin={() => setAccountModalOpen(true)}
            onOpenAccount={() => setAccountModalOpen(true)}
            catalog={catalog}
            catalogLoading={catalogLoading}
            catalogError={catalogError}
            onRetryCatalog={retryCatalog}
          />

          <FaqSection />
        </main>

        <Footer
          onOpenAdmin={() => setModalMode('admin')}
          onOpenFeedback={() => setModalMode('feedback')}
        />

        <AdminAndFeedbackModal
          mode={modalMode}
          onClose={() => setModalMode(null)}
          authUser={authUser}
          notifications={notifications}
          localBookings={localBookings}
          onMarkRead={(id) =>
            setNotifications((prev) => markNotificationRead(prev, id))
          }
          onMarkAllAdminRead={() =>
            setNotifications((prev) => markAllNotificationsRead(prev, 'admin'))
          }
          onDeleteNotification={(id) =>
            setNotifications((prev) => deleteNotification(prev, id))
          }
          onStaffAction={handleStaffAction}
          onFeedbackSubmitted={handleFeedbackSubmitted}
        />

        <AuthAndAccountModal
          open={accountModalOpen}
          onClose={() => setAccountModalOpen(false)}
          user={authUser}
          onAuthChange={(u) => setAuthUser(u)}
        />

        {showIntro && (
          <Suspense
            fallback={
              <div className="fixed inset-0 z-[60] bg-[#0B0B0B] flex flex-col items-center justify-center gap-3">
                <div className="font-serif-display text-6xl text-[#F5F1E9] tracking-wide">
                  <span>પ્ર</span>
                  <span className="text-[#C7A56B]">સં</span>
                  <span>ગ</span>
                </div>
                <p className="font-mono-tech text-[11px] uppercase tracking-[0.28em] text-[#858585]">
                  Doorstep Car Decoration · Ahmedabad
                </p>
              </div>
            }
          >
            <LazyLetterPortalOverlay
              active={showIntro}
              mode="intro"
              use3D={canUse3DPortal()}
              onComplete={() => setShowIntro(false)}
              onCancel={() => setShowIntro(false)}
            />
          </Suspense>
        )}
      </div>
    </MotionConfig>
  );
}

export default App;
