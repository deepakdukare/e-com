package com.commercecore.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class ScheduledWorker {

    private static final Logger log = LoggerFactory.getLogger(ScheduledWorker.class);
    private final DataArchivalService archivalService;

    public ScheduledWorker(DataArchivalService archivalService) {
        this.archivalService = archivalService;
    }

    @Scheduled(fixedDelay = 300_000, initialDelay = 60_000)
    public void runPeriodicMaintenance() {
        try {
            archivalService.runArchivalPass();
        } catch (Exception e) {
            log.warn("Scheduled archival worker skipped: {}", e.getMessage());
        }
    }
}
