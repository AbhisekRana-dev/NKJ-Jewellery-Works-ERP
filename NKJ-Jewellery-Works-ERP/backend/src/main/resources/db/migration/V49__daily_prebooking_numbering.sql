-- Give generated Pre-Booking references their own daily sequence.
-- Existing generated numbers are normalized per their embedded Kolkata date,
-- ordered by creation time. Manual references outside the NKJ-BKG date pattern
-- (for example, customer-supplied numeric references) remain untouched.

CREATE TABLE IF NOT EXISTS public.pre_booking_daily_sequences (
    booking_day DATE PRIMARY KEY,
    last_number BIGINT NOT NULL DEFAULT 0 CHECK (last_number >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Stop old/new application instances writing while legacy generated IDs and
-- their human-readable references are normalized in this transaction.
LOCK TABLE public.pre_booking_bills IN SHARE ROW EXCLUSIVE MODE;

CREATE TEMP TABLE pre_booking_number_migration_map
ON COMMIT DROP
AS
WITH numbered AS (
    SELECT
        id,
        booking_no AS old_booking_no,
        SUBSTRING(booking_no FROM '^NKJ-BKG-([0-9]{6})-') AS date_part,
        ROW_NUMBER() OVER (
            PARTITION BY SUBSTRING(booking_no FROM '^NKJ-BKG-([0-9]{6})-')
            ORDER BY created_at ASC, id ASC
        ) AS daily_number
    FROM public.pre_booking_bills
    WHERE booking_no ~ '^NKJ-BKG-[0-9]{6}-[0-9]+$'
)
SELECT
    id,
    old_booking_no,
    date_part,
    daily_number,
    'NKJ-BKG-' || date_part || '-' || LPAD(daily_number::TEXT, 2, '0') AS new_booking_no
FROM numbered;

-- Do not overwrite a non-generated/custom reference if it already occupies a
-- target number. Failing the migration is safer than silently changing that ID.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM pre_booking_number_migration_map mapping
          JOIN public.pre_booking_bills occupied
            ON occupied.booking_no = mapping.new_booking_no
         WHERE occupied.id <> mapping.id
           AND NOT EXISTS (
               SELECT 1
                 FROM pre_booking_number_migration_map moving
                WHERE moving.id = occupied.id
           )
    ) THEN
        RAISE EXCEPTION 'Cannot normalize Pre-Booking numbers: a generated daily number conflicts with an existing custom booking reference.';
    END IF;
END $$;

-- Keep all searchable financial references consistent with the new IDs.
UPDATE public.customer_ledger ledger
   SET notes = REPLACE(ledger.notes, mapping.old_booking_no, mapping.new_booking_no)
  FROM pre_booking_number_migration_map mapping
 WHERE ledger.notes IS NOT NULL
   AND POSITION(mapping.old_booking_no IN ledger.notes) > 0;

UPDATE public.cash_transactions cash
   SET source_reference = mapping.new_booking_no
  FROM pre_booking_number_migration_map mapping
 WHERE cash.source_module = 'PRE_BOOKINGS'
   AND cash.source_record_id = mapping.id;

-- Move old values aside first so rows can be safely renumbered without
-- transient collisions against their current unique booking_no constraint.
UPDATE public.pre_booking_bills booking
   SET booking_no = 'PENDING-MIGRATION-' || booking.id::TEXT
  FROM pre_booking_number_migration_map mapping
 WHERE booking.id = mapping.id;

UPDATE public.pre_booking_bills booking
   SET booking_no = mapping.new_booking_no
  FROM pre_booking_number_migration_map mapping
 WHERE booking.id = mapping.id;

-- Seed counters from the normalized history. A date with existing bookings
-- therefore continues at the next number; a new date starts at 01.
INSERT INTO public.pre_booking_daily_sequences (booking_day, last_number, updated_at)
SELECT TO_DATE(date_part, 'DDMMYY'), MAX(daily_number), NOW()
  FROM pre_booking_number_migration_map
 GROUP BY date_part
ON CONFLICT (booking_day)
DO UPDATE SET
    last_number = GREATEST(
        public.pre_booking_daily_sequences.last_number,
        EXCLUDED.last_number
    ),
    updated_at = NOW();
