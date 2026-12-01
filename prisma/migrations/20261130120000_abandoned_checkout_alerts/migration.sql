-- Additive only: one new table, nothing existing changes. Safe for the live database.
-- One row per unpaid checkout the order team has been emailed about, so each abandoned
-- checkout is reported once (see src/abandoned-checkouts).
CREATE TABLE IF NOT EXISTS "abandonedCheckoutAlerts" (
    "id" SERIAL NOT NULL,
    "orderId" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "abandonedCheckoutAlerts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "abandonedCheckoutAlerts_orderId_key" ON "abandonedCheckoutAlerts"("orderId");
