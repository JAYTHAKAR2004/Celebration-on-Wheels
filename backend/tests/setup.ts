process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.DATABASE_URL ||
  'postgresql://postgres:test@localhost:5432/celebration_on_wheels_test?schema=public';
process.env.JWT_ACCESS_SECRET =
  process.env.JWT_ACCESS_SECRET ||
  'test-access-secret-key-at-least-32-characters-long';
process.env.JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET ||
  'test-refresh-secret-key-at-least-32-characters-long';
process.env.BCRYPT_ROUNDS = '4';
delete process.env.RAZORPAY_KEY_ID;
process.env.RAZORPAY_KEY_SECRET = 'test_razorpay_secret_key_123';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_webhook_secret_123';
