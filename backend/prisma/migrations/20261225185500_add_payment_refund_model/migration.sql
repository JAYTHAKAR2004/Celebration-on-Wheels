-- CreateEnum
CREATE TYPE "RefundMode" AS ENUM ('MANUAL_LEDGER', 'RAZORPAY_GATEWAY');

-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('INITIATED', 'PENDING', 'PROCESSED', 'FAILED');

-- AlterTable
ALTER TABLE "Booking" ALTER COLUMN "bookingNumber" SET DEFAULT concat('COW-', upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)));

-- CreateTable
CREATE TABLE "PaymentRefund" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "mode" "RefundMode" NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'INITIATED',
    "idempotencyKey" TEXT,
    "gatewayRefundId" TEXT,
    "reason" TEXT NOT NULL,
    "initiatedBy" TEXT,
    "failureReason" TEXT,
    "gatewayPayload" JSONB,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PaymentRefund_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefund_idempotencyKey_key" ON "PaymentRefund"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentRefund_gatewayRefundId_key" ON "PaymentRefund"("gatewayRefundId");

-- CreateIndex
CREATE INDEX "PaymentRefund_paymentId_idx" ON "PaymentRefund"("paymentId");

-- CreateIndex
CREATE INDEX "PaymentRefund_bookingId_idx" ON "PaymentRefund"("bookingId");

-- CreateIndex
CREATE INDEX "PaymentRefund_status_idx" ON "PaymentRefund"("status");

-- CreateIndex
CREATE INDEX "PaymentRefund_createdAt_idx" ON "PaymentRefund"("createdAt");

-- AddForeignKey
ALTER TABLE "PaymentRefund" ADD CONSTRAINT "PaymentRefund_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

