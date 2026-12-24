package com.nkj.billing.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

/**
 * Generates monthly, gapless customer-facing IDs.
 *
 * The counter row is updated inside the caller's transaction, so a rollback
 * also rolls back the allocated number. Reusing an existing customer never
 * calls this generator.
 */
@Service
public class CustomerCodeGenerator {
    private static final ZoneId SHOP_ZONE = ZoneId.of("Asia/Kolkata");
    private static final DateTimeFormatter PERIOD_FORMAT =
            DateTimeFormatter.ofPattern("MMyy", Locale.ROOT);

    private final JdbcTemplate jdbc;

    public CustomerCodeGenerator(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public String nextCode() {
        String period = YearMonth.now(SHOP_ZONE).format(PERIOD_FORMAT);

        Integer sequence = jdbc.query("""
                INSERT INTO public.customer_code_sequences(period_code, last_sequence)
                VALUES (?, 1)
                ON CONFLICT (period_code)
                DO UPDATE SET
                    last_sequence = public.customer_code_sequences.last_sequence + 1,
                    updated_at = NOW()
                WHERE public.customer_code_sequences.last_sequence < 9999
                RETURNING last_sequence
                """,
                rs -> rs.next() ? rs.getInt("last_sequence") : null,
                period);

        if (sequence == null) {
            throw new IllegalStateException(
                    "The monthly customer ID limit of 9,999 has been reached for " + period + ".");
        }

        return "NKJ-CUS-" + period + "-" + String.format(Locale.ROOT, "%04d", sequence);
    }
}
