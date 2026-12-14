package com.nkj.billing.controller;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.nkj.billing.service.MetalRateService;

@RestController
@RequestMapping("/api")
public class MetalRateController {
    private final MetalRateService service;
    private final com.nkj.billing.service.DailyAnandabazarRateJob dailyRateJob;

    public MetalRateController(
            MetalRateService service,
            com.nkj.billing.service.DailyAnandabazarRateJob dailyRateJob) {
        this.service = service;
        this.dailyRateJob = dailyRateJob;
    }

    /** Gold/silver values are per gram; the optional owner-managed diamond rate is per carat. */
    public record RateUpdateRequest(BigDecimal gold24kRate, BigDecimal gold22kRate, BigDecimal silverRate, BigDecimal diamondRate) {}

    /** Public rate-board update: 22K and silver are required; diamond per carat is optional; 24K is untouched. */
    public record RateBoardUpdateRequest(BigDecimal gold22kRate, BigDecimal silverRate, BigDecimal diamondRate) {}

    /** Internal ingestion contract from an authorized Kolkata rate-feed adapter. */
    public record KolkataRateImportRequest(
            BigDecimal gold24kRate,
            BigDecimal gold22kRate,
            BigDecimal silverRate,
            String unit,
            LocalDate publicationDate,
            LocalDateTime publishedAt,
            String sourceReference,
            String sourceName) {}

    @GetMapping("/rates")
    public Map<String, Object> getPublicRates() {
        return service.getPublicRates();
    }

    @GetMapping("/admin/rates/history")
    public List<Map<String, Object>> history() {
        return service.getHistory();
    }

    @PutMapping("/admin/rates")
    public Map<String, Object> updateRates(@RequestBody RateUpdateRequest request) {
        return service.updateManualRates(request);
    }

    @PutMapping("/admin/rates/board")
    public Map<String, Object> updateRateBoardRates(@RequestBody RateBoardUpdateRequest request) {
        if (request == null) throw new IllegalArgumentException("Gold and silver rates are required.");
        return service.updateRateBoardRates(request.gold22kRate(), request.silverRate(), request.diamondRate());
    }

    @PutMapping("/admin/rates/auto")
    public Map<String, Object> enableAutoMode() {
        service.enableAutoMode();
        // Switching back to AUTO immediately checks the latest verified
        // Kolkata sources; the same protected job also runs every morning.
        dailyRateJob.fetchDailyPublishedRates();
        return service.getPublicRates();
    }

}
