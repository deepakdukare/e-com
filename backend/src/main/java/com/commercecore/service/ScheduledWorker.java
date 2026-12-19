package com.commercecore.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "app.worker.enabled", havingValue = "true", matchIfMissing = true)
public class ScheduledWorker {

    private static final Logger log = LoggerFactory.getLogger(ScheduledWorker.class);
    private final DataArchivalService archivalService;
    private final AnalyticsEtlService analyticsEtlService;

    public ScheduledWorker(DataArchivalService archivalService, AnalyticsEtlService analyticsEtlService) {
        this.archivalService = archivalService;
        this.analyticsEtlService = analyticsEtlService;
    }

    @Scheduled(fixedDelay = 300_000, initialDelay = 60_000)
    public void runPeriodicMaintenance() {
        try {
            archivalService.runArchivalPass();
            analyticsEtlService.runEtlAggregationPass();
        } catch (Exception e) {
            log.warn("Scheduled maintenance worker skipped: {}", e.getMessage());
        }
    }
}
