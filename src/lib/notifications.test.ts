import { describe, expect, it } from 'vitest';
import {
  addNotification,
  deleteNotification,
  markAllNotificationsRead,
  markNotificationRead,
} from './notifications';

describe('Notification Management Store', () => {
  it('adds a notification and prevents duplicate notifications with the same dedupe key', () => {
    const first = addNotification([], {
      user_id: 'admin',
      audience: 'admin',
      title: 'New Booking',
      message: 'Aarav submitted COW-123456',
      notification_type: 'new_booking',
      related_booking_id: 'COW-123456',
    });

    expect(first.created).not.toBeNull();
    expect(first.list).toHaveLength(1);

    // Duplicate event for the same booking and type should be ignored
    const duplicate = addNotification(first.list, {
      user_id: 'admin',
      audience: 'admin',
      title: 'New Booking',
      message: 'Aarav submitted COW-123456',
      notification_type: 'new_booking',
      related_booking_id: 'COW-123456',
    });

    expect(duplicate.created).toBeNull();
    expect(duplicate.list).toHaveLength(1);
  });

  it('marks individual and audience-wide notifications as read and deletes them', () => {
    const r1 = addNotification([], {
      user_id: 'admin',
      audience: 'admin',
      title: 'New Booking',
      message: 'Booking 1',
      notification_type: 'new_booking',
      related_booking_id: 'COW-111111',
    });
    const r2 = addNotification(r1.list, {
      user_id: 'customer',
      audience: 'customer',
      title: 'Submitted',
      message: 'Booking 1 submitted',
      notification_type: 'booking_submitted',
      related_booking_id: 'COW-111111',
    });
    const r3 = addNotification(r2.list, {
      user_id: 'admin',
      audience: 'admin',
      title: 'Confirmed',
      message: 'Booking 1 confirmed',
      notification_type: 'booking_confirmed',
      related_booking_id: 'COW-111111',
    });

    const idToMark = r1.created!.notification_id;
    const afterOneRead = markNotificationRead(r3.list, idToMark);
    expect(
      afterOneRead.find((n) => n.notification_id === idToMark)?.is_read
    ).toBe(true);

    // Mark all admin read should leave customer notification unread
    const afterAdminRead = markAllNotificationsRead(afterOneRead, 'admin');
    expect(
      afterAdminRead.filter((n) => n.audience === 'admin').every((n) => n.is_read)
    ).toBe(true);
    expect(
      afterAdminRead.find((n) => n.audience === 'customer')?.is_read
    ).toBe(false);

    const afterDelete = deleteNotification(afterAdminRead, idToMark);
    expect(afterDelete).toHaveLength(2);
  });
});

