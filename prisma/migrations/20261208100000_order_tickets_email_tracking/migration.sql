-- AlterTable
ALTER TABLE "Order" ADD COLUMN "ticketsEmailedAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN "ticketsEmailError" TEXT;

-- CreateIndex
CREATE INDEX "Order_status_ticketsEmailedAt_paidAt_idx" ON "Order"("status", "ticketsEmailedAt", "paidAt");
