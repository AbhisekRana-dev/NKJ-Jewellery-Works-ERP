-- V51: transactional monthly customer codes and safe customer archiving.
-- Existing customer codes are intentionally preserved. Only new customers use
-- NKJ-CUS-MMYY-0001. The counter update participates in the customer transaction.
ALTER TABLE public.customers
    ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS archived_by VARCHAR(180);

CREATE TABLE IF NOT EXISTS public.customer_code_sequences (
    period_code VARCHAR(4) PRIMARY KEY,
    last_sequence INTEGER NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT ck_customer_code_period
        CHECK (period_code ~ '^(0[1-9]|1[0-2])[0-9]{2}$'),
    CONSTRAINT ck_customer_code_sequence
        CHECK (last_sequence BETWEEN 1 AND 9999)
);

-- Seed the counter if any monthly-format IDs already exist, preventing a
-- collision when this migration is applied to a partially upgraded database.
INSERT INTO public.customer_code_sequences(period_code, last_sequence)
SELECT
    substring(customer_code from 9 for 4) AS period_code,
    MAX(substring(customer_code from 14 for 4)::INTEGER) AS last_sequence
FROM public.customers
WHERE customer_code ~ '^NKJ-CUS-(0[1-9]|1[0-2])[0-9]{2}-[0-9]{4}$'
GROUP BY substring(customer_code from 9 for 4)
ON CONFLICT (period_code)
DO UPDATE SET
    last_sequence = GREATEST(
        public.customer_code_sequences.last_sequence,
        EXCLUDED.last_sequence
    ),
    updated_at = NOW();
