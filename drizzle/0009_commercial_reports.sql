CREATE INDEX payments_created_report ON payments (owner, created_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX refunds_payment_status ON refunds (owner, payment_id, status);
--> statement-breakpoint
CREATE INDEX reconciliation_report ON reconciliations (owner, payment_id, status);
