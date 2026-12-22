-- Record one durable daily snapshot of the rates displayed on the public homepage.
ALTER TABLE metal_rate_history
    ADD COLUMN IF NOT EXISTS snapshot_date DATE;

CREATE UNIQUE INDEX IF NOT EXISTS uq_metal_rate_homepage_snapshot_date
    ON metal_rate_history(snapshot_date)
    WHERE change_type = 'HOMEPAGE_DAILY_SNAPSHOT'
      AND snapshot_date IS NOT NULL;
