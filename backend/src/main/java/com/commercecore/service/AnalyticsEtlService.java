package com.commercecore.service;

import com.commercecore.domain.*;
import com.commercecore.domain.Enums.OrderStatus;
import com.commercecore.repository.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * Extract-Transform-Load (ETL) pipeline aggregating operational tables into
 * OLAP-ready `analytics_daily_snapshots` rollups.
 */
@Service
public class AnalyticsEtlService {

    private static final DateTimeFormatter DAY_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd").withZone(ZoneOffset.UTC);

    private final VendorRepository vendorRepo;
    private final OrderRepository orderRepo;
    private final SkuRepository skuRepo;
    private final InventoryLevelRepository inventoryRepo;
    private final AnalyticsSnapshotRepository snapshotRepo;

    public AnalyticsEtlService(VendorRepository vendorRepo,
                               OrderRepository orderRepo,
                               SkuRepository skuRepo,
                               InventoryLevelRepository inventoryRepo,
                               AnalyticsSnapshotRepository snapshotRepo) {
        this.vendorRepo = vendorRepo;
        this.orderRepo = orderRepo;
        this.skuRepo = skuRepo;
        this.inventoryRepo = inventoryRepo;
        this.snapshotRepo = snapshotRepo;
    }

    @Transactional
    public int runEtlAggregationPass() {
        List<Vendor> vendors = vendorRepo.findAll();
        int upserted = 0;

        for (Vendor vendor : vendors) {
            List<Order> orders = orderRepo.findByVendorId(vendor.getId());
            Map<String, Sku> skuMap = new HashMap<>();
            skuRepo.findByVendorId(vendor.getId()).forEach(s -> skuMap.put(s.getId(), s));
            int onHand = inventoryRepo.findByVendorIdOrderByUpdatedAtDesc(vendor.getId()).stream()
                    .mapToInt(InventoryLevel::getQuantity)
                    .sum();

            Map<String, DayRollup> byDay = new TreeMap<>();
            for (Order o : orders) {
                String day = DAY_FMT.format(o.getCreatedAt());
                DayRollup r = byDay.computeIfAbsent(day, k -> new DayRollup());
                r.totalOrders++;
                if (o.getStatus() == OrderStatus.SHIPPED || o.getStatus() == OrderStatus.DELIVERED) {
                    r.fulfilledOrders++;
                }
                if (o.getStatus() != OrderStatus.CANCELLED && o.getStatus() != OrderStatus.FAILED) {
                    r.revenue = r.revenue.add(o.getTotalAmount());
                    for (OrderItem oi : o.getItems()) {
                        Sku sku = skuMap.get(oi.getSkuId());
                        if (sku != null) {
                            r.cogs = r.cogs.add(sku.getCostPrice().multiply(BigDecimal.valueOf(oi.getQuantity())));
                        }
                    }
                }
            }

            if (byDay.isEmpty()) {
                byDay.put(DAY_FMT.format(Instant.now()), new DayRollup());
            }

            for (Map.Entry<String, DayRollup> entry : byDay.entrySet()) {
                String date = entry.getKey();
                DayRollup r = entry.getValue();
                AnalyticsSnapshot snap = snapshotRepo.findByVendorIdAndSnapshotDate(vendor.getId(), date)
                        .orElseGet(() -> {
                            AnalyticsSnapshot created = new AnalyticsSnapshot();
                            created.setId("etl_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
                            created.setTenantId(vendor.getTenantId());
                            created.setVendorId(vendor.getId());
                            created.setSnapshotDate(date);
                            return created;
                        });
                snap.setTotalOrders(r.totalOrders);
                snap.setFulfilledOrders(r.fulfilledOrders);
                snap.setGrossRevenue(r.revenue);
                snap.setCogs(r.cogs);
                snap.setUnitsOnHand(onHand);
                snap.setUpdatedAt(Instant.now());
                snapshotRepo.save(snap);
                upserted++;
            }
        }
        return upserted;
    }

    private static class DayRollup {
        int totalOrders = 0;
        int fulfilledOrders = 0;
        BigDecimal revenue = BigDecimal.ZERO;
        BigDecimal cogs = BigDecimal.ZERO;
    }
}
