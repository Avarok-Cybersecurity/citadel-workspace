-- The Checkout an existing Free tenant's admin opened to move it onto a paid plan
-- (control/upgrade-checkout.mjs): the session's id and the plan it was opened for. One per
-- tenant: the same plan asked again reuses it while it is open, another plan expires it at Stripe
-- first. NULL when none is open. Cleared by the webhook when a subscription the tenant held ends,
-- so a later upgrade starts afresh.
ALTER TABLE tenants ADD COLUMN upgrade_checkout TEXT;
ALTER TABLE tenants ADD COLUMN upgrade_plan TEXT;
