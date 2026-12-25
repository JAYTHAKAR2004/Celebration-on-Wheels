-- AlterTable
ALTER TABLE "Booking" ALTER COLUMN "bookingNumber" SET DEFAULT concat('COW-', upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)));

-- CreateTable
CREATE TABLE "BookingIdempotency" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "bookingId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BookingIdempotency_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BookingIdempotency_bookingId_key" ON "BookingIdempotency"("bookingId");

-- CreateIndex
CREATE INDEX "BookingIdempotency_expiresAt_idx" ON "BookingIdempotency"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "BookingIdempotency_userId_key_key" ON "BookingIdempotency"("userId", "key");

-- AddForeignKey
ALTER TABLE "BookingIdempotency" ADD CONSTRAINT "BookingIdempotency_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingIdempotency" ADD CONSTRAINT "BookingIdempotency_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
