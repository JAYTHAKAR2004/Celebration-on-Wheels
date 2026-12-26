import dotenv from 'dotenv';

dotenv.config();

function resolveTestDatabaseUrl(): string {
  const explicitTestUrl = process.env.TEST_DATABASE_URL?.trim();
  if (explicitTestUrl) {
    return explicitTestUrl;
  }

  const configured = process.env.DATABASE_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      const dbName = parsed.pathname.replace(/^\//, '');
      if (!dbName.endsWith('_test')) {
        parsed.pathname = '/celebration_on_wheels_test';
      }
      return parsed.toString();
    } catch {
      // Fallback below if malformed
    }
  }

  return 'postgresql://postgres:test@localhost:5432/celebration_on_wheels_test?schema=public';
}

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = resolveTestDatabaseUrl();
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ||
  'test-access-secret-key-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ||
  'test-refresh-secret-key-at-least-32-characters-long';
process.env.BCRYPT_ROUNDS = '4';
// Explicitly set to empty string (not delete) so `import 'dotenv/config'` in env.ts
// never re-populates RAZORPAY_KEY_ID from local .env during Jest runs.
process.env.RAZORPAY_KEY_ID = '';
process.env.RAZORPAY_KEY_SECRET = 'test_razorpay_secret_key_123';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_123';
