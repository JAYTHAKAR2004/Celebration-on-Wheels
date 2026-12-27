import { useEffect, useState } from 'react';
import { Calendar, LogOut, MapPin, Plus, ShieldCheck, Trash2, User, X } from 'lucide-react';
import {
  ApiClientError,
  authApi,
  bookingsApi,
  usersApi,
  type ApiAddress,
  type ApiBooking,
  type ApiUser,
} from '../lib/api';
import { formatINR } from '../lib/pricing';
import { isBookingEligibleForAdvancePayment } from '../lib/payment-flow';
import { BookingPaymentPanel } from './booking/BookingPaymentPanel';

export function getMyBookingPaymentPanelUiState(
  booking: Pick<
    ApiBooking,
    'id' | 'bookingStatus' | 'paymentStatus' | 'advanceAmount'
  >,
  expandedBookingId: string | null
) {
  const isExpanded =
    expandedBookingId === booking.id && booking.bookingStatus !== 'CANCELLED';
  const eligible = isBookingEligibleForAdvancePayment(booking);
  return {
    showPanel: isExpanded,
    showToggle: eligible || isExpanded,
    toggleLabel: isExpanded
      ? eligible
        ? 'Hide Payment'
        : 'Hide Confirmation'
      : 'Pay Advance / Check Status',
  };
}

interface AuthAndAccountModalProps {
  open: boolean;
  onClose: () => void;
  user: ApiUser | null;
  onAuthChange: (user: ApiUser | null) => void;
}

export function AuthAndAccountModal({
  open,
  onClose,
  user,
  onAuthChange,
}: AuthAndAccountModalProps) {
  const [authTab, setAuthTab] = useState<'login' | 'signup' | 'forgot'>('login');
  const [dashTab, setDashTab] = useState<'bookings' | 'profile' | 'addresses'>('bookings');

  // Auth form fields
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Account data
  const [bookings, setBookings] = useState<ApiBooking[]>([]);
  const [expandedPaymentBookingId, setExpandedPaymentBookingId] = useState<string | null>(
    null
  );
  const [addresses, setAddresses] = useState<ApiAddress[]>([]);
  const [newLabel, setNewLabel] = useState('Home');
  const [newAddress, setNewAddress] = useState('');
  const [newLandmark, setNewLandmark] = useState('');

  useEffect(() => {
    if (!open || !user) return;
    bookingsApi
      .listMine()
      .then((list) => setBookings(list))
      .catch(() => {});
    usersApi
      .listAddresses()
      .then((res) => setAddresses(res.addresses))
      .catch(() => {});
  }, [open, user]);

  if (!open) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInfoMsg('');
    try {
      const res = await authApi.login({ identifier, password });
      onAuthChange(res.user);
      setPassword('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to reach backend API');
    } finally {
      setBusy(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInfoMsg('');
    try {
      const res = await authApi.signup({
        fullName,
        email,
        phone,
        password,
        confirmPassword,
      });
      onAuthChange(res.user);
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to reach backend API');
    } finally {
      setBusy(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await authApi.forgotPassword(email);
      setInfoMsg('If this email is registered, password reset instructions have been prepared.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to process request');
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await authApi.logout();
    onAuthChange(null);
    setBookings([]);
    setAddresses([]);
  };

  const handleCancelBooking = async (bookingId: string) => {
    try {
      const res = await bookingsApi.cancel(bookingId, 'Cancelled by customer via dashboard');
      setBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? res.booking : b))
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to cancel booking');
    }
  };

  const handleAddAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await usersApi.createAddress({
        label: newLabel,
        fullAddress: newAddress,
        landmark: newLandmark || undefined,
        isDefault: addresses.length === 0,
      });
      setAddresses((prev) => [res.address, ...prev]);
      setNewAddress('');
      setNewLandmark('');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to add address');
    }
  };

  const handleDeleteAddress = async (id: string) => {
    await usersApi.deleteAddress(id);
    setAddresses((prev) => prev.filter((a) => a.id !== id));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#151515] border border-white/15 rounded-xl p-6 md:p-8 text-[#F5F1E9] max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between pb-4 border-b border-white/10 mb-6">
          <div>
            <p className="font-mono-tech text-[11px] uppercase tracking-[0.2em] text-[#C7A56B]">
              {user ? `${user.role} ACCOUNT` : 'CUSTOMER ACCESS'}
            </p>
            <h3 className="font-serif-display text-2xl font-semibold mt-0.5">
              {user ? user.fullName : 'Sign In or Create Account'}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            {user && (
              <button
                type="button"
                onClick={handleLogout}
                className="px-3 py-1.5 rounded-lg border border-white/15 text-xs text-[#858585] hover:text-[#F5F1E9] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" /> Sign Out
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account modal"
              className="h-9 w-9 rounded-full bg-[#0B0B0B] border border-white/10 flex items-center justify-center hover:border-[#C7A56B] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {error}
          </div>
        )}
        {infoMsg && (
          <div className="mb-4 p-3 rounded-lg bg-[#C7A56B]/10 border border-[#C7A56B]/30 text-xs text-[#C7A56B]">
            {infoMsg}
          </div>
        )}

        {!user ? (
          <div className="space-y-6">
            <div className="inline-flex rounded-lg bg-[#0B0B0B] p-1 border border-white/10">
              {(['login', 'signup', 'forgot'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    setAuthTab(tab);
                    setError('');
                    setInfoMsg('');
                  }}
                  className={`px-4 py-1.5 rounded-md text-xs font-medium capitalize cursor-pointer ${
                    authTab === tab
                      ? 'bg-[#C7A56B] text-[#0B0B0B]'
                      : 'text-[#858585] hover:text-[#F5F1E9]'
                  }`}
                >
                  {tab === 'forgot' ? 'Reset Password' : tab}
                </button>
              ))}
            </div>

            {authTab === 'login' && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div>
                  <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                    Email or 10-Digit Phone
                  </label>
                  <input
                    type="text"
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="you@example.com or 9876543210"
                    className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                  />
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            )}

            {authTab === 'signup' && (
              <form onSubmit={handleSignup} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                      Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                      Phone (10 digits)
                    </label>
                    <input
                      type="tel"
                      required
                      maxLength={10}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                      className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm font-mono-tech text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                    Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                      Password (8+ chars, strong)
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                      Confirm Password
                    </label>
                    <input
                      type="password"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-3.5 py-2.5 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-lg bg-[#C7A56B] hover:bg-[#D5B57D] text-[#0B0B0B] text-sm font-semibold cursor-pointer disabled:opacity-60"
                >
                  {busy ? 'Creating Account...' : 'Create Account'}
                </button>
              </form>
            )}

            {authTab === 'forgot' && (
              <form onSubmit={handleForgot} className="space-y-4">
                <div>
                  <label className="block text-xs uppercase tracking-wider text-[#858585] mb-1.5">
                    Registered Email
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg bg-[#0B0B0B] border border-white/15 px-4 py-3 text-sm text-[#F5F1E9] focus:outline-none focus:border-[#C7A56B]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-3 rounded-lg bg-[#C7A56B] text-[#0B0B0B] text-sm font-semibold cursor-pointer"
                >
                  Send Reset Instructions
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            <div className="inline-flex rounded-lg bg-[#0B0B0B] p-1 border border-white/10">
              {[
                { id: 'bookings', label: `My Bookings (${bookings.length})`, icon: Calendar },
                { id: 'addresses', label: `Addresses (${addresses.length})`, icon: MapPin },
                { id: 'profile', label: 'Profile', icon: User },
              ].map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDashTab(t.id as 'bookings' | 'profile' | 'addresses')}
                    className={`px-3.5 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer ${
                      dashTab === t.id
                        ? 'bg-[#C7A56B] text-[#0B0B0B]'
                        : 'text-[#858585] hover:text-[#F5F1E9]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {dashTab === 'bookings' && (
              <div className="space-y-3">
                {bookings.length === 0 ? (
                  <p className="text-xs text-[#858585] p-6 rounded-lg bg-[#0B0B0B] border border-white/10 text-center">
                    No bookings found yet. Configure your car and submit a booking below.
                  </p>
                ) : (
                  bookings.map((b) => {
                    const paymentUi = getMyBookingPaymentPanelUiState(
                      b,
                      expandedPaymentBookingId
                    );
                    return (
                    <div
                      key={b.id}
                      className="p-4 rounded-lg bg-[#0B0B0B] border border-white/10 text-xs space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono-tech text-[#C7A56B] font-semibold">
                          {b.bookingNumber}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-white/10 font-mono-tech text-[10px]">
                            {b.bookingStatus}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#C7A56B]/15 text-[#C7A56B] font-mono-tech text-[10px]">
                            {b.paymentStatus}
                          </span>
                        </div>
                      </div>
                      <div className="text-[#F5F1E9]">
                        {b.occasion} · {b.carType} · {b.bookingDate.slice(0, 10)} at{' '}
                        {b.bookingTime}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[#858585]">
                        <span>
                          Total: {formatINR(b.totalAmount)} · Advance: {formatINR(b.advanceAmount)}
                        </span>
                        <div className="flex items-center gap-3">
                          {paymentUi.showToggle && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedPaymentBookingId((prev) =>
                                  prev === b.id ? null : b.id
                                )
                              }
                              className="text-[#C7A56B] hover:underline font-medium cursor-pointer"
                            >
                              {paymentUi.toggleLabel}
                            </button>
                          )}
                          {['PENDING', 'CONFIRMED'].includes(b.bookingStatus) && (
                            <button
                              type="button"
                              onClick={() => handleCancelBooking(b.id)}
                              className="text-red-300 hover:underline cursor-pointer"
                            >
                              Cancel Booking
                            </button>
                          )}
                        </div>
                      </div>
                      {paymentUi.showPanel && (
                        <div className="pt-2">
                          <BookingPaymentPanel
                            compact
                            booking={b}
                            customer={{
                              fullName: user.fullName,
                              email: user.email,
                              phone: user.phone,
                            }}
                            onBookingUpdated={(updated) => {
                              setBookings((prev) =>
                                prev.map((item) =>
                                  item.id === updated.id ? updated : item
                                )
                              );
                            }}
                          />
                        </div>
                      )}
                    </div>
                    );
                  })
                )}
              </div>
            )}

            {dashTab === 'addresses' && (
              <div className="space-y-4">
                <form onSubmit={handleAddAddress} className="p-4 rounded-lg bg-[#0B0B0B] border border-white/10 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="Label (Home, Office)"
                      className="rounded-lg bg-[#151515] border border-white/15 px-3 py-2 text-xs text-[#F5F1E9]"
                    />
                    <input
                      type="text"
                      value={newLandmark}
                      onChange={(e) => setNewLandmark(e.target.value)}
                      placeholder="Landmark (optional)"
                      className="rounded-lg bg-[#151515] border border-white/15 px-3 py-2 text-xs text-[#F5F1E9]"
                    />
                  </div>
                  <input
                    type="text"
                    required
                    minLength={10}
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="Full Ahmedabad address (min 10 characters)"
                    className="w-full rounded-lg bg-[#151515] border border-white/15 px-3 py-2 text-xs text-[#F5F1E9]"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-[#C7A56B] text-[#0B0B0B] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" /> Save Address
                  </button>
                </form>

                <div className="space-y-2">
                  {addresses.map((addr) => (
                    <div
                      key={addr.id}
                      className="p-3.5 rounded-lg bg-[#0B0B0B] border border-white/10 flex items-start justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-semibold text-[#C7A56B]">{addr.label}</div>
                        <div className="text-[#F5F1E9] mt-0.5">{addr.fullAddress}</div>
                        {addr.landmark && (
                          <div className="text-[#858585] mt-0.5">Landmark: {addr.landmark}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteAddress(addr.id)}
                        className="text-[#858585] hover:text-red-400 cursor-pointer"
                        aria-label="Delete address"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {dashTab === 'profile' && (
              <div className="p-5 rounded-lg bg-[#0B0B0B] border border-white/10 space-y-2.5 text-xs">
                <div className="flex items-center gap-2 text-[#C7A56B]">
                  <ShieldCheck className="h-4 w-4" />
                  <span>{user.role} Account</span>
                </div>
                <div>
                  <span className="text-[#858585]">Name:</span> {user.fullName}
                </div>
                <div>
                  <span className="text-[#858585]">Email:</span> {user.email}
                </div>
                <div>
                  <span className="text-[#858585]">Phone:</span> +91 {user.phone}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
