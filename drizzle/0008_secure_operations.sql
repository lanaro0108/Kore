ALTER TABLE payments ADD COLUMN reconciliation_attempts INTEGER NOT NULL DEFAULT 0 CHECK (reconciliation_attempts >= 0);
--> statement-breakpoint
ALTER TABLE payments ADD COLUMN next_reconciliation_at TEXT;
--> statement-breakpoint
ALTER TABLE webhook_events ADD COLUMN owner TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE webhook_events ADD COLUMN payment_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX webhook_events_owner_received ON webhook_events (owner, received_at DESC);
--> statement-breakpoint
CREATE TABLE payment_creation_locks (
  owner TEXT NOT NULL,
  order_id TEXT NOT NULL,
  lock_token TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (owner, order_id)
);
--> statement-breakpoint
CREATE INDEX payments_idempotency_lookup ON payments (owner, idempotency_key);
--> statement-breakpoint
ALTER TABLE notifications ADD COLUMN processing_token TEXT;
--> statement-breakpoint
ALTER TABLE notifications ADD COLUMN processing_until TEXT;
--> statement-breakpoint
ALTER TABLE notifications ADD COLUMN next_attempt_at TEXT;
--> statement-breakpoint
CREATE INDEX notifications_retry_due ON notifications (status, next_attempt_at, processing_until);
--> statement-breakpoint
UPDATE notifications SET body_preview = '', error_message = '';
--> statement-breakpoint
UPDATE customer_tokens SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE used_at IS NULL AND EXISTS (
  SELECT 1 FROM notifications n
  WHERE n.owner = customer_tokens.owner AND n.reference_id = customer_tokens.customer_id
    AND ((n.template = 'verify_email' AND customer_tokens.purpose = 'verify_email')
      OR (n.template = 'reset_password' AND customer_tokens.purpose = 'reset_password'))
);
--> statement-breakpoint
UPDATE payment_events SET payload_json = '{}';
--> statement-breakpoint
UPDATE webhook_events SET payload_json = '{}', error_message = '';
--> statement-breakpoint
UPDATE fiscal_events SET payload_json = '{}', message = '';
--> statement-breakpoint
UPDATE invoices SET message = '';
--> statement-breakpoint
UPDATE order_invoices SET message = '';
--> statement-breakpoint
DELETE FROM rate_limits;
