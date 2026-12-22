package com.nkj.billing.service;

import java.time.ZoneId;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Stores the exact values served by GET /rates once per Kolkata calendar day.
 * The public GET path also performs an idempotent catch-up snapshot if the
 * free web service was asleep when this scheduled trigger was due.
 */
@Component
public class DailyHomepageRateSnapshotJob {
    private static final Logger log = LoggerFactory.getLogger(DailyHomepageRateSnapshotJob.class);
    private static final ZoneId SHOP_ZONE = ZoneId.of("Asia/Kolkata");

    private final MetalRateService rates;

    public DailyHomepageRateSnapshotJob(MetalRateService rates) {
        this.rates = rates;
    }

    @Scheduled(cron = "0 55 23 * * *", zone = "Asia/Kolkata")
    public void saveDailyHomepageSnapshot() {
        boolean saved = rates.captureHomepageRatesForToday();
        if (saved) {
            log.info("Saved the daily public homepage gold, silver and diamond rate snapshot for {}.",
                    java.time.LocalDate.now(SHOP_ZONE));
        } else {
            log.debug("Daily public homepage rate snapshot was already saved or the rates are not yet verified.");
        }
    }
}
