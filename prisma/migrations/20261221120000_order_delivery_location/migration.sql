-- Delivery pin shared at checkout (a Google Maps link). Nullable, so existing
-- orders are untouched.
ALTER TABLE "salesProducts" ADD COLUMN "deliveryLocation" TEXT;
