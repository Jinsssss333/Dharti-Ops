-- Khata defers the balance on the original invoice. Only cash and UPI create receipts.
ALTER TABLE invoices ADD COLUMN khata boolean NOT NULL DEFAULT false,
  ADD COLUMN reminders integer NOT NULL DEFAULT 0 CHECK (reminders>=0),
  ADD COLUMN last_reminded_at timestamptz;
