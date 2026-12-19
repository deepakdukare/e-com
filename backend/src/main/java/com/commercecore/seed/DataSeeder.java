package com.commercecore.seed;

import com.commercecore.config.AppProperties;
import com.commercecore.domain.*;
import com.commercecore.domain.Enums.*;
import com.commercecore.repository.*;
import com.commercecore.security.AesGcmEncryption;
import com.commercecore.service.AnalyticsEtlService;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

@Component
public class DataSeeder implements ApplicationRunner {

    private final AppProperties props;
    private final VendorRepository vendorRepo;
    private final UserRepository userRepo;
    private final CategoryRepository categoryRepo;
    private final WarehouseRepository warehouseRepo;
    private final ProductRepository productRepo;
    private final SkuRepository skuRepo;
    private final PriceHistoryRepository priceHistoryRepo;
    private final InventoryLevelRepository inventoryRepo;
    private final StockMovementRepository movementRepo;
    private final OrderRepository orderRepo;
    private final ShipmentRepository shipmentRepo;
    private final PasswordEncoder passwordEncoder;
    private final AesGcmEncryption encryption;
    private final AnalyticsEtlService etlService;

    public DataSeeder(AppProperties props,
                      VendorRepository vendorRepo,
                      UserRepository userRepo,
                      CategoryRepository categoryRepo,
                      WarehouseRepository warehouseRepo,
                      ProductRepository productRepo,
                      SkuRepository skuRepo,
                      PriceHistoryRepository priceHistoryRepo,
                      InventoryLevelRepository inventoryRepo,
                      StockMovementRepository movementRepo,
                      OrderRepository orderRepo,
                      ShipmentRepository shipmentRepo,
                      PasswordEncoder passwordEncoder,
                      AesGcmEncryption encryption,
                      AnalyticsEtlService etlService) {
        this.props = props;
        this.vendorRepo = vendorRepo;
        this.userRepo = userRepo;
        this.categoryRepo = categoryRepo;
        this.warehouseRepo = warehouseRepo;
        this.productRepo = productRepo;
        this.skuRepo = skuRepo;
        this.priceHistoryRepo = priceHistoryRepo;
        this.inventoryRepo = inventoryRepo;
        this.movementRepo = movementRepo;
        this.orderRepo = orderRepo;
        this.shipmentRepo = shipmentRepo;
        this.passwordEncoder = passwordEncoder;
        this.encryption = encryption;
        this.etlService = etlService;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (!props.isSeedDemoData() || vendorRepo.count() > 0) {
            if (vendorRepo.count() > 0) {
                etlService.runEtlAggregationPass();
            }
            return;
        }

        // 1. Vendors
        Vendor apex = new Vendor();
        apex.setId("vend_apex");
        apex.setTenantId("tenant_apex");
        apex.setName("Apex Electronics Co.");
        apex.setSlug("apex-electronics");
        apex.setEmail("ops@apexelectronics.io");
        apex.setSettings("{\"currency\":\"USD\",\"timezone\":\"America/New_York\"}");

        Vendor nordic = new Vendor();
        nordic.setId("vend_nordic");
        nordic.setTenantId("tenant_nordic");
        nordic.setName("Nordic Home & Living");
        nordic.setSlug("nordic-home");
        nordic.setEmail("hello@nordichome.io");
        nordic.setSettings("{\"currency\":\"USD\",\"timezone\":\"Europe/Copenhagen\"}");

        vendorRepo.saveAll(List.of(apex, nordic));

        // 2. Users (Password123!)
        String hash = passwordEncoder.encode("Password123!");
        userRepo.saveAll(List.of(
                makeUser("usr_admin", "platform", null, "admin@platform.io", hash, "Platform CTO Admin", UserRole.ADMIN, "[]"),
                makeUser("usr_apex_owner", "tenant_apex", "vend_apex", "owner@apexelectronics.io", hash, "Elena Vance", UserRole.VENDOR_OWNER, "[]"),
                makeUser("usr_apex_mgr", "tenant_apex", "vend_apex", "manager@apexelectronics.io", hash, "Marcus Chen", UserRole.VENDOR_MANAGER, "[]"),
                makeUser("usr_apex_wh", "tenant_apex", "vend_apex", "warehouse@apexelectronics.io", hash, "Samira Patel", UserRole.WAREHOUSE_MANAGER, "[\"wh_apex_east\"]"),
                makeUser("usr_nordic_owner", "tenant_nordic", "vend_nordic", "owner@nordichome.io", hash, "Freja Lindqvist", UserRole.VENDOR_OWNER, "[]"),
                makeUser("usr_customer", "platform", null, "customer@shopper.io", hash, "Jordan Taylor", UserRole.CUSTOMER, "[]")
        ));

        // 3. Categories
        Category electronics = makeCategory("cat_elec", "tenant_apex", "Electronics", "electronics", null, "Consumer electronics and accessories");
        Category audio = makeCategory("cat_audio", "tenant_apex", "Audio & Acoustics", "audio-acoustics", "cat_elec", "Headphones, speakers, and DACs");
        Category compute = makeCategory("cat_compute", "tenant_apex", "Workstation Hardware", "workstation-hardware", "cat_elec", "Monitors, hubs, and mechanical keyboards");
        Category homeLiving = makeCategory("cat_home", "tenant_nordic", "Home & Living", "home-living", null, "Scandinavian furniture and lighting");
        categoryRepo.saveAll(List.of(electronics, audio, compute, homeLiving));

        // 4. Warehouses
        Warehouse whEast = makeWarehouse("wh_apex_east", "tenant_apex", "vend_apex", "Newark East Fulfillment Center", "EWR-01", "Newark, NJ");
        Warehouse whWest = makeWarehouse("wh_apex_west", "tenant_apex", "vend_apex", "Oakland Pacific Hub", "OAK-02", "Oakland, CA");
        Warehouse whNordic = makeWarehouse("wh_nordic_eu", "tenant_nordic", "vend_nordic", "Copenhagen Port Depot", "CPH-01", "Copenhagen, DK");
        warehouseRepo.saveAll(List.of(whEast, whWest, whNordic));

        // 5. Products & SKUs
        Product p1 = makeProduct("prod_apex_01", "tenant_apex", "vend_apex", "AeroPro ANC Headphones",
                "Reference wireless active noise-cancelling studio headphones with 40h battery life.",
                new BigDecimal("299.00"), "APX-AUD-100", ProductStatus.ACTIVE, List.of(audio));
        Product p2 = makeProduct("prod_apex_02", "tenant_apex", "vend_apex", "KeyForge 75 Mechanical Keyboard",
                "Hot-swappable gasket-mount aluminum mechanical keyboard with tactile switches.",
                new BigDecimal("189.00"), "APX-KEY-200", ProductStatus.ACTIVE, List.of(compute));
        Product p3 = makeProduct("prod_apex_03", "tenant_apex", "vend_apex", "ThunderDock Pro 14-in-1 Hub",
                "Dual 4K 120Hz Thunderbolt workstation dock with 100W PD charging.",
                new BigDecimal("249.00"), "APX-DOC-300", ProductStatus.ACTIVE, List.of(compute));
        Product p4 = makeProduct("prod_apex_04", "tenant_apex", "vend_apex", "VoltCell Solid-State Power Bank",
                "Compact 20,000mAh fast-charging battery pack (draft release).",
                new BigDecimal("89.00"), "APX-PWR-400", ProductStatus.DRAFT, List.of(electronics));
        Product p5 = makeProduct("prod_nordic_01", "tenant_nordic", "vend_nordic", "Fjord Solid Oak Pendant Lamp",
                "Hand-turned Nordic oak dining pendant with warm matte brass diffuser.",
                new BigDecimal("340.00"), "NRD-LMP-100", ProductStatus.ACTIVE, List.of(homeLiving));
        Product p6 = makeProduct("prod_nordic_02", "tenant_nordic", "vend_nordic", "Vinter Merino Throw Blanket",
                "100% ethically sourced merino wool weave throw.",
                new BigDecimal("145.00"), "NRD-TXT-200", ProductStatus.ACTIVE, List.of(homeLiving));
        productRepo.saveAll(List.of(p1, p2, p3, p4, p5, p6));

        Sku s1a = makeSku("sku_apex_01a", "tenant_apex", "vend_apex", p1.getId(), "APX-AUD-100-BLK", "{\"color\":\"Obsidian Black\"}", new BigDecimal("299.00"), new BigDecimal("142.00"));
        Sku s1b = makeSku("sku_apex_01b", "tenant_apex", "vend_apex", p1.getId(), "APX-AUD-100-SLV", "{\"color\":\"Brushed Silver\"}", new BigDecimal("319.00"), new BigDecimal("148.00"));
        Sku s2a = makeSku("sku_apex_02a", "tenant_apex", "vend_apex", p2.getId(), "APX-KEY-200-TAC", "{\"switch\":\"Tactile Brown\"}", new BigDecimal("189.00"), new BigDecimal("85.00"));
        Sku s3a = makeSku("sku_apex_03a", "tenant_apex", "vend_apex", p3.getId(), "APX-DOC-300-PRO", "{\"ports\":\"14-in-1\"}", new BigDecimal("249.00"), new BigDecimal("110.00"));
        Sku s4a = makeSku("sku_apex_04a", "tenant_apex", "vend_apex", p4.getId(), "APX-PWR-400-20K", "{\"capacity\":\"20000mAh\"}", new BigDecimal("89.00"), new BigDecimal("38.00"));
        Sku s5a = makeSku("sku_nordic_01a", "tenant_nordic", "vend_nordic", p5.getId(), "NRD-LMP-100-OAK", "{\"finish\":\"Natural Oak\"}", new BigDecimal("340.00"), new BigDecimal("155.00"));
        Sku s6a = makeSku("sku_nordic_02a", "tenant_nordic", "vend_nordic", p6.getId(), "NRD-TXT-200-GRY", "{\"shade\":\"Fjord Grey\"}", new BigDecimal("145.00"), new BigDecimal("62.00"));
        skuRepo.saveAll(List.of(s1a, s1b, s2a, s3a, s4a, s5a, s6a));

        PriceHistory ph = new PriceHistory();
        ph.setId("ph_seed_1");
        ph.setTenantId("tenant_apex");
        ph.setSkuId(s1a.getId());
        ph.setOldPrice(new BigDecimal("329.00"));
        ph.setNewPrice(new BigDecimal("299.00"));
        ph.setChangedBy("owner@apexelectronics.io");
        ph.setReason("Q2 promotional pricing alignment");
        priceHistoryRepo.save(ph);

        // 6. Inventory levels (including LOW_STOCK, OUT_OF_STOCK, and expiring soon for alerts!)
        Instant in12Days = Instant.now().plus(12, ChronoUnit.DAYS);
        inventoryRepo.saveAll(List.of(
                makeInv("inv_1", "tenant_apex", "vend_apex", s1a.getId(), whEast.getId(), 84, 4, 15, InventoryState.IN_STOCK, null),
                makeInv("inv_2", "tenant_apex", "vend_apex", s1a.getId(), whWest.getId(), 42, 0, 10, InventoryState.IN_STOCK, null),
                makeInv("inv_3", "tenant_apex", "vend_apex", s1b.getId(), whEast.getId(), 7, 0, 12, InventoryState.LOW_STOCK, null),
                makeInv("inv_4", "tenant_apex", "vend_apex", s2a.getId(), whEast.getId(), 65, 2, 15, InventoryState.IN_STOCK, null),
                makeInv("inv_5", "tenant_apex", "vend_apex", s3a.getId(), whEast.getId(), 0, 0, 10, InventoryState.OUT_OF_STOCK, null),
                makeInv("inv_6", "tenant_apex", "vend_apex", s4a.getId(), whEast.getId(), 18, 0, 10, InventoryState.IN_STOCK, in12Days),
                makeInv("inv_7", "tenant_nordic", "vend_nordic", s5a.getId(), whNordic.getId(), 26, 1, 8, InventoryState.IN_STOCK, null),
                makeInv("inv_8", "tenant_nordic", "vend_nordic", s6a.getId(), whNordic.getId(), 5, 0, 10, InventoryState.LOW_STOCK, null)
        ));

        movementRepo.saveAll(List.of(
                makeMovement("mov_1", "tenant_apex", "vend_apex", s1a.getId(), whEast.getId(), MovementType.INBOUND, 90, 0, 90, "Initial warehouse receipt", "owner@apexelectronics.io"),
                makeMovement("mov_2", "tenant_apex", "vend_apex", s1a.getId(), whEast.getId(), MovementType.OUTBOUND, 5, 90, 85, "Fulfilled retail orders", "warehouse@apexelectronics.io"),
                makeMovement("mov_3", "tenant_apex", "vend_apex", s1a.getId(), whEast.getId(), MovementType.ADJUSTMENT, 1, 85, 84, "Cycle count shrinkage audit", "warehouse@apexelectronics.io")
        ));

        // 7. Seeded Orders & Shipments
        Order ord1 = makeOrder("ord_seed_1", "tenant_apex", "vend_apex", "usr_customer", "ORD-2026-1001",
                "Jordan Taylor", "customer@shopper.io", OrderStatus.DELIVERED, new BigDecimal("488.00"), "SETTLED",
                "{\"street\":\"450 Market St\",\"city\":\"San Francisco\",\"state\":\"CA\",\"zip\":\"94105\"}",
                Instant.now().minus(3, ChronoUnit.DAYS));
        OrderItem oi1 = makeOrderItem("oi_seed_1", ord1, s1a.getId(), p1.getName(), s1a.getSkuCode(), 1, new BigDecimal("299.00"));
        OrderItem oi2 = makeOrderItem("oi_seed_2", ord1, s2a.getId(), p2.getName(), s2a.getSkuCode(), 1, new BigDecimal("189.00"));
        ord1.setItems(List.of(oi1, oi2));

        Order ord2 = makeOrder("ord_seed_2", "tenant_apex", "vend_apex", "usr_customer", "ORD-2026-1002",
                "Jordan Taylor", "customer@shopper.io", OrderStatus.CONFIRMED, new BigDecimal("598.00"), "AUTHORIZED",
                "{\"street\":\"450 Market St\",\"city\":\"San Francisco\",\"state\":\"CA\",\"zip\":\"94105\"}",
                Instant.now().minus(1, ChronoUnit.DAYS));
        OrderItem oi3 = makeOrderItem("oi_seed_3", ord2, s1a.getId(), p1.getName(), s1a.getSkuCode(), 2, new BigDecimal("299.00"));
        ord2.setItems(List.of(oi3));

        Order ord3 = makeOrder("ord_seed_3", "tenant_nordic", "vend_nordic", null, "ORD-2026-2001",
                "Soren Kierkegaard", "soren@nordicclient.dk", OrderStatus.SHIPPED, new BigDecimal("340.00"), "AUTHORIZED",
                "{\"street\":\"Nyhavn 14\",\"city\":\"Copenhagen\",\"country\":\"DK\"}",
                Instant.now().minus(2, ChronoUnit.DAYS));
        OrderItem oi4 = makeOrderItem("oi_seed_4", ord3, s5a.getId(), p5.getName(), s5a.getSkuCode(), 1, new BigDecimal("340.00"));
        ord3.setItems(List.of(oi4));

        orderRepo.saveAll(List.of(ord1, ord2, ord3));

        Shipment sh1 = new Shipment();
        sh1.setId("ship_seed_1");
        sh1.setTenantId("tenant_apex");
        sh1.setOrder(ord1);
        sh1.setCarrier("FedEx Priority");
        sh1.setTrackingNumber("FDX-99018273");
        sh1.setLabelUrl("/api/v1/shipments/ship_seed_1/label.pdf");
        sh1.setStatus("DELIVERED");
        sh1.setShippedAt(Instant.now().minus(2, ChronoUnit.DAYS));
        sh1.setDeliveredAt(Instant.now().minus(1, ChronoUnit.DAYS));
        shipmentRepo.save(sh1);

        etlService.runEtlAggregationPass();
    }

    private User makeUser(String id, String tenantId, String vendorId, String email, String hash,
                          String name, UserRole role, String warehouses) {
        User u = new User();
        u.setId(id);
        u.setTenantId(tenantId);
        u.setVendorId(vendorId);
        u.setEmail(email);
        u.setPasswordHash(hash);
        u.setName(name);
        u.setRole(role);
        u.setAssignedWarehouseIds(warehouses);
        return u;
    }

    private Category makeCategory(String id, String tenantId, String name, String slug, String parentId, String desc) {
        Category c = new Category();
        c.setId(id);
        c.setTenantId(tenantId);
        c.setName(name);
        c.setSlug(slug);
        c.setParentId(parentId);
        c.setDescription(desc);
        return c;
    }

    private Warehouse makeWarehouse(String id, String tenantId, String vendorId, String name, String code, String loc) {
        Warehouse w = new Warehouse();
        w.setId(id);
        w.setTenantId(tenantId);
        w.setVendorId(vendorId);
        w.setName(name);
        w.setCode(code);
        w.setLocation(loc);
        return w;
    }

    private Product makeProduct(String id, String tenantId, String vendorId, String name, String desc,
                                BigDecimal price, String sku, ProductStatus status, List<Category> cats) {
        Product p = new Product();
        p.setId(id);
        p.setTenantId(tenantId);
        p.setVendorId(vendorId);
        p.setName(name);
        p.setDescription(desc);
        p.setBasePrice(price);
        p.setSku(sku);
        p.setStatus(status);
        p.setCategories(cats);
        return p;
    }

    private Sku makeSku(String id, String tenantId, String vendorId, String prodId, String code,
                        String attrs, BigDecimal price, BigDecimal cost) {
        Sku s = new Sku();
        s.setId(id);
        s.setTenantId(tenantId);
        s.setVendorId(vendorId);
        s.setProductId(prodId);
        s.setSkuCode(code);
        s.setVariantAttributes(attrs);
        s.setPrice(price);
        s.setCostPrice(cost);
        return s;
    }

    private InventoryLevel makeInv(String id, String tenantId, String vendorId, String skuId, String whId,
                                   int qty, int reserved, int reorder, InventoryState state, Instant expiry) {
        InventoryLevel il = new InventoryLevel();
        il.setId(id);
        il.setTenantId(tenantId);
        il.setVendorId(vendorId);
        il.setSkuId(skuId);
        il.setWarehouseId(whId);
        il.setQuantity(qty);
        il.setReservedQuantity(reserved);
        il.setReorderPoint(reorder);
        il.setState(state);
        il.setExpiryDate(expiry);
        return il;
    }

    private StockMovement makeMovement(String id, String tenantId, String vendorId, String skuId, String whId,
                                       MovementType type, int qty, int prev, int next, String reason, String by) {
        StockMovement m = new StockMovement();
        m.setId(id);
        m.setTenantId(tenantId);
        m.setVendorId(vendorId);
        m.setSkuId(skuId);
        m.setWarehouseId(whId);
        m.setType(type);
        m.setQuantity(qty);
        m.setPreviousQty(prev);
        m.setNewQty(next);
        m.setReason(reason);
        m.setInitiatedBy(by);
        return m;
    }

    private Order makeOrder(String id, String tenantId, String vendorId, String customerId, String num,
                            String custName, String custEmail, OrderStatus status, BigDecimal total,
                            String payStatus, String rawShipping, Instant createdAt) {
        Order o = new Order();
        o.setId(id);
        o.setTenantId(tenantId);
        o.setVendorId(vendorId);
        o.setCustomerId(customerId);
        o.setOrderNumber(num);
        o.setCustomerName(custName);
        o.setCustomerEmail(custEmail);
        o.setStatus(status);
        o.setTotalAmount(total);
        o.setPaymentStatus(payStatus);
        o.setShippingAddress(encryption.encrypt(rawShipping));
        o.setCreatedAt(createdAt);
        o.setUpdatedAt(createdAt);
        return o;
    }

    private OrderItem makeOrderItem(String id, Order order, String skuId, String prodName, String skuCode, int qty, BigDecimal unitPrice) {
        OrderItem oi = new OrderItem();
        oi.setId(id);
        oi.setOrder(order);
        oi.setSkuId(skuId);
        oi.setProductName(prodName);
        oi.setSkuCode(skuCode);
        oi.setQuantity(qty);
        oi.setUnitPrice(unitPrice);
        oi.setTotalPrice(unitPrice.multiply(BigDecimal.valueOf(qty)));
        return oi;
    }
}
