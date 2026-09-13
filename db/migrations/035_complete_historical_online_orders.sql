-- Orders already present when fulfilment controls go live are historical.
-- Mark them locally as collected without replaying remote website updates.
UPDATE online_order_inbox
SET fulfilment_status = 'collected'
WHERE fulfilment_status = 'new';
