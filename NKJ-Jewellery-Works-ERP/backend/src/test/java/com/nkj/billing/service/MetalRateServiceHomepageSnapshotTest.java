package com.nkj.billing.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.Optional;

import com.nkj.billing.model.MetalRate;
import com.nkj.billing.realtime.RealtimeEventBroadcaster;
import com.nkj.billing.repo.MetalRateRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class MetalRateServiceHomepageSnapshotTest {
    private static final ZoneId SHOP_ZONE = ZoneId.of("Asia/Kolkata");

    private MetalRateRepository repository;
    private JdbcTemplate jdbc;
    private MetalRateService service;

    @BeforeEach
    void setUp() {
        repository = org.mockito.Mockito.mock(MetalRateRepository.class);
        jdbc = org.mockito.Mockito.mock(JdbcTemplate.class);
        service = new MetalRateService(
                repository,
                jdbc,
                org.mockito.Mockito.mock(AuthService.class),
                org.mockito.Mockito.mock(RealtimeEventBroadcaster.class));
    }

    @Test
    void publicHomepageReadStoresDailySnapshotEvenWhenRatesAreManual() {
        MetalRate activeRates = verifiedManualRates();
        when(repository.findById(1L)).thenReturn(Optional.of(activeRates));
        when(jdbc.queryForObject(
                contains("SELECT COUNT(*) FROM metal_rate_history"),
                eq(Integer.class),
                eq("HOMEPAGE_DAILY_SNAPSHOT"),
                any(LocalDate.class)))
            .thenReturn(0, 0, 1);
        when(jdbc.queryForObject(startsWith("SELECT id FROM metal_rates"), eq(Long.class), eq(1L)))
            .thenReturn(1L);
        when(jdbc.update(startsWith("INSERT INTO metal_rate_history"), any(Object[].class)))
            .thenReturn(1);
        when(jdbc.queryForObject(contains("SELECT diamond_rate FROM public.metal_rates"), eq(BigDecimal.class), eq(1L)))
            .thenReturn(new BigDecimal("68450.00"));

        Map<String, Object> rates = service.getPublicRates();

        assertTrue((Boolean) rates.get("homepageSnapshotPresent"));
        assertEquals(LocalDate.now(SHOP_ZONE), rates.get("homepageSnapshotDate"));
        assertEquals("MANUAL", rates.get("rateMode"));
        verify(jdbc).update(startsWith("INSERT INTO metal_rate_history"), any(Object[].class));
    }

    @Test
    void existingSnapshotPreventsDuplicateRowsForTheSameKolkataDate() {
        when(repository.findById(1L)).thenReturn(Optional.of(verifiedManualRates()));
        when(jdbc.queryForObject(
                contains("SELECT COUNT(*) FROM metal_rate_history"),
                eq(Integer.class),
                eq("HOMEPAGE_DAILY_SNAPSHOT"),
                any(LocalDate.class)))
            .thenReturn(1);
        when(jdbc.queryForObject(contains("SELECT diamond_rate FROM public.metal_rates"), eq(BigDecimal.class), eq(1L)))
            .thenReturn(new BigDecimal("68450.00"));

        Map<String, Object> rates = service.getPublicRates();

        assertTrue((Boolean) rates.get("homepageSnapshotPresent"));
        verify(jdbc, never()).update(startsWith("INSERT INTO metal_rate_history"), any(Object[].class));
    }

    @Test
    void unverifiedHomepageRatesAreNeverSavedAsMarketSnapshots() {
        MetalRate unverified = verifiedManualRates();
        unverified.setOwnerVerified(false);
        when(repository.findById(1L)).thenReturn(Optional.of(unverified));
        when(jdbc.queryForObject(
                contains("SELECT COUNT(*) FROM metal_rate_history"),
                eq(Integer.class),
                eq("HOMEPAGE_DAILY_SNAPSHOT"),
                any(LocalDate.class)))
            .thenReturn(0, 0);
        when(jdbc.queryForObject(startsWith("SELECT id FROM metal_rates"), eq(Long.class), eq(1L)))
            .thenReturn(1L);
        when(jdbc.queryForObject(contains("SELECT diamond_rate FROM public.metal_rates"), eq(BigDecimal.class), eq(1L)))
            .thenReturn(new BigDecimal("68450.00"));

        Map<String, Object> rates = service.getPublicRates();

        assertFalse((Boolean) rates.get("homepageSnapshotPresent"));
        verify(jdbc, never()).update(startsWith("INSERT INTO metal_rate_history"), any(Object[].class));
    }

    private MetalRate verifiedManualRates() {
        MetalRate rate = new MetalRate();
        rate.setGold24kRate(new BigDecimal("13700.00"));
        rate.setGold22kRate(new BigDecimal("12145.00"));
        rate.setSilverRate(new BigDecimal("152.00"));
        rate.setDiamondRate(new BigDecimal("68450.00"));
        rate.setRateMode("MANUAL");
        rate.setRateSource("Manual Admin Entry");
        rate.setOwnerVerified(true);
        rate.setRateDate(LocalDate.now(SHOP_ZONE));
        return rate;
    }
}
