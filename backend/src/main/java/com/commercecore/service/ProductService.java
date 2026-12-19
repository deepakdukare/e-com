package com.commercecore.service;

import com.commercecore.domain.Category;
import com.commercecore.domain.Enums.ProductStatus;
import com.commercecore.domain.PriceHistory;
import com.commercecore.domain.Product;
import com.commercecore.domain.Sku;
import com.commercecore.domain.Vendor;
import com.commercecore.events.DomainEventBus;
import com.commercecore.exception.ApiException;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.repository.CategoryRepository;
import com.commercecore.repository.PriceHistoryRepository;
import com.commercecore.repository.ProductRepository;
import com.commercecore.repository.SkuRepository;
import com.commercecore.repository.VendorRepository;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.RbacGuard;
import com.commercecore.security.SecurityFilters;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;

@Service
public class ProductService {

    private static final Map<ProductStatus, Set<ProductStatus>> ALLOWED_STATUS_TRANSITIONS = Map.of(
            ProductStatus.DRAFT, Set.of(ProductStatus.ACTIVE, ProductStatus.ARCHIVED),
            ProductStatus.ACTIVE, Set.of(ProductStatus.ARCHIVED, ProductStatus.DRAFT),
            ProductStatus.ARCHIVED, Set.of(ProductStatus.DRAFT)
    );

    private final ProductRepository productRepository;
    private final SkuRepository skuRepository;
    private final PriceHistoryRepository priceHistoryRepository;
    private final CategoryRepository categoryRepository;
    private final VendorRepository vendorRepository;
    private final RbacGuard rbacGuard;
    private final CacheService cacheService;
    private final DomainEventBus eventBus;
    private final ObjectMapper objectMapper;
    private final javax.sql.DataSource dataSource;
    private volatile Boolean postgresDialect;

    public ProductService(ProductRepository productRepository,
                          SkuRepository skuRepository,
                          PriceHistoryRepository priceHistoryRepository,
                          CategoryRepository categoryRepository,
                          VendorRepository vendorRepository,
                          RbacGuard rbacGuard,
                          CacheService cacheService,
                          DomainEventBus eventBus,
                          ObjectMapper objectMapper,
                          javax.sql.DataSource dataSource) {
        this.productRepository = productRepository;
        this.skuRepository = skuRepository;
        this.priceHistoryRepository = priceHistoryRepository;
        this.categoryRepository = categoryRepository;
        this.vendorRepository = vendorRepository;
        this.rbacGuard = rbacGuard;
        this.cacheService = cacheService;
        this.eventBus = eventBus;
        this.objectMapper = objectMapper;
        this.dataSource = dataSource;
    }

    private boolean isPostgres() {
        Boolean cached = this.postgresDialect;
        if (cached != null) return cached;
        boolean pg = false;
        try (var conn = dataSource.getConnection()) {
            String prodName = conn.getMetaData().getDatabaseProductName();
            pg = prodName != null && prodName.toLowerCase().contains("postgresql");
        } catch (Exception ignored) {
        }
        this.postgresDialect = pg;
        return pg;
    }

    public Map<String, Object> listProducts(String vendorId, String cursor, int limit, String statusStr) {
        int safeLimit = Math.max(1, Math.min(limit, 100));
        ProductStatus status = parseStatusOrNull(statusStr);
        String cacheKey = "products:list:" + vendorId + ":" + safeLimit + ":" + (cursor == null ? "" : cursor) + ":" + status;

        return cacheService.getOrCompute(cacheKey, 3_600_000L, () -> {
            List<Product> rows;
            if (cursor != null && !cursor.isBlank()) {
                CursorToken decoded = decodeCursor(cursor);
                rows = productRepository.findAfterCursor(
                        vendorId, status, decoded.createdAt(), decoded.id(), PageRequest.of(0, safeLimit + 1));
            } else {
                rows = productRepository.findFirstPage(vendorId, status, PageRequest.of(0, safeLimit + 1));
            }

            boolean hasMore = rows.size() > safeLimit;
            List<Product> page = hasMore ? rows.subList(0, safeLimit) : rows;
            String nextCursor = null;
            if (hasMore && !page.isEmpty()) {
                Product last = page.get(page.size() - 1);
                nextCursor = encodeCursor(last.getId(), last.getCreatedAt());
            }

            Map<String, List<Sku>> skusByProduct = groupSkus(page);
            List<Map<String, Object>> data = page.stream()
                    .map(p -> toProductDto(p, skusByProduct.getOrDefault(p.getId(), List.of())))
                    .toList();

            Map<String, Object> res = new LinkedHashMap<>();
            res.put("data", data);
            res.put("hasMore", hasMore);
            res.put("nextCursor", nextCursor);
            return res;
        });
    }

    public Map<String, Object> searchProducts(String vendorId, String query, String statusStr, int limit) {
        int safeLimit = Math.max(1, Math.min(limit, 50));
        ProductStatus status = parseStatusOrNull(statusStr);
        String qRaw = query == null ? "" : query.trim();
        String qClean = qRaw.toLowerCase();
        String[] tokens = qClean.isEmpty() ? new String[0] : qClean.split("\\s+");

        List<Product> found;
        String searchEngine;
        if (isPostgres() && !qRaw.isEmpty()) {
            searchEngine = "postgres-tsvector-gin";
            found = productRepository.searchProductsPostgresFts(
                    vendorId, status != null ? status.name() : null, qRaw, "%" + qClean + "%", safeLimit);
        } else if (tokens.length > 1) {
            searchEngine = "multi-token-ranked";
            List<Product> candidates = productRepository.searchProducts(vendorId, status, "%" + tokens[0] + "%", PageRequest.of(0, 200));
            Map<String, List<Sku>> candSkus = groupSkus(candidates);
            found = candidates.stream()
                    .filter(p -> {
                        StringBuilder corpus = new StringBuilder();
                        corpus.append(p.getName() != null ? p.getName().toLowerCase() : "").append(' ')
                              .append(p.getDescription() != null ? p.getDescription().toLowerCase() : "").append(' ')
                              .append(p.getSku() != null ? p.getSku().toLowerCase() : "");
                        for (Sku s : candSkus.getOrDefault(p.getId(), List.of())) {
                            corpus.append(' ').append(s.getSkuCode().toLowerCase());
                        }
                        String haystack = corpus.toString();
                        for (String t : tokens) {
                            if (!haystack.contains(t)) return false;
                        }
                        return true;
                    })
                    .limit(safeLimit)
                    .toList();
        } else {
            searchEngine = "sql-indexed-like";
            String likeParam = "%" + qClean + "%";
            found = productRepository.searchProducts(vendorId, status, likeParam, PageRequest.of(0, safeLimit));
        }

        Map<String, List<Sku>> skusByProduct = groupSkus(found);
        List<Map<String, Object>> data = found.stream()
                .map(p -> toProductDto(p, skusByProduct.getOrDefault(p.getId(), List.of())))
                .toList();

        Map<String, Object> res = new LinkedHashMap<>();
        res.put("query", query == null ? "" : query);
        res.put("engine", searchEngine);
        res.put("count", data.size());
        res.put("data", data);
        return res;
    }

    public Map<String, Object> getProduct(String vendorId, String productId) {
        return getProduct(vendorId, productId, false);
    }

    public Map<String, Object> getProduct(String vendorId, String productId, boolean activeOnly) {
        Product p = productRepository.findByIdAndVendorIdAndDeletedAtIsNull(productId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Product not found"));
        if (activeOnly && p.getStatus() != ProductStatus.ACTIVE) {
            throw ApiException.notFound("Product not found");
        }
        List<Sku> skus = skuRepository.findByProductIdOrderByCreatedAtAsc(p.getId());
        return toProductDto(p, skus);
    }

    @Transactional
    public Map<String, Object> createProduct(AuthPrincipal user, String vendorId, Map<String, Object> body,
                                             String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        Vendor vendor = vendorRepository.findById(vendorId)
                .orElseThrow(() -> ApiException.notFound("Vendor not found"));

        String name = stringVal(body.get("name"));
        String skuCode = stringVal(body.get("sku"));
        BigDecimal price = decimalVal(body.get("basePrice") != null ? body.get("basePrice") : body.get("price"));
        if (name == null || name.isBlank() || skuCode == null || skuCode.isBlank() || price == null || price.compareTo(BigDecimal.ZERO) < 0) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Product name, sku, and non-negative price are required");
        }
        if (productRepository.findByVendorIdAndSkuAndDeletedAtIsNull(vendorId, skuCode.trim()).isPresent()
                || skuRepository.findByVendorIdAndSkuCode(vendorId, skuCode.trim()).isPresent()) {
            throw ApiException.conflict("SKU_EXISTS", "SKU code already exists for this vendor");
        }

        ProductStatus status = ProductStatus.DRAFT;
        if (body.get("status") != null) {
            status = parseStatus(String.valueOf(body.get("status")));
        }

        Product product = new Product();
        product.setId("prod_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        product.setTenantId(vendor.getTenantId());
        product.setVendorId(vendor.getId());
        product.setName(SecurityFilters.sanitizeHtml(name.trim()));
        product.setDescription(body.get("description") != null ? SecurityFilters.sanitizeHtml(String.valueOf(body.get("description"))) : "");
        product.setBasePrice(price);
        product.setSku(skuCode.trim());
        product.setStatus(status);
        product.setAttributes(writeJsonSafe(body.get("attributes"), "{}"));
        product.setVersion(1);

        if (body.get("categoryIds") instanceof List<?> rawCats && !rawCats.isEmpty()) {
            List<String> ids = rawCats.stream().map(String::valueOf).toList();
            product.setCategories(resolveTenantCategories(ids, vendor.getTenantId()));
        }

        productRepository.save(product);

        Sku defaultSku = new Sku();
        defaultSku.setId("sku_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        defaultSku.setTenantId(vendor.getTenantId());
        defaultSku.setVendorId(vendor.getId());
        defaultSku.setProductId(product.getId());
        defaultSku.setSkuCode(skuCode.trim());
        defaultSku.setVariantAttributes(writeJsonSafe(body.get("variantAttributes"), "{}"));
        defaultSku.setPrice(price);
        BigDecimal cost = decimalVal(body.get("costPrice"));
        defaultSku.setCostPrice(cost != null ? cost : BigDecimal.ZERO);
        skuRepository.save(defaultSku);

        cacheService.invalidatePrefix("products:");
        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("product.created", vendor.getTenantId(), vendor.getId(),
                Map.of("id", product.getId(), "name", product.getName(), "sku", product.getSku(), "status", product.getStatus().name()),
                user.sub(), user.email(), requestId, ipAddress);

        return toProductDto(product, List.of(defaultSku));
    }

    @Transactional
    public Map<String, Object> updateProduct(AuthPrincipal user, String vendorId, String productId,
                                             Map<String, Object> body, String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        Product product = productRepository.findByIdAndVendorIdAndDeletedAtIsNull(productId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Product not found"));

        if (body.containsKey("name") && body.get("name") != null) {
            product.setName(SecurityFilters.sanitizeHtml(String.valueOf(body.get("name")).trim()));
        }
        if (body.containsKey("description") && body.get("description") != null) {
            product.setDescription(SecurityFilters.sanitizeHtml(String.valueOf(body.get("description"))));
        }
        if (body.containsKey("basePrice") || body.containsKey("price")) {
            BigDecimal nextPrice = decimalVal(body.get("basePrice") != null ? body.get("basePrice") : body.get("price"));
            if (nextPrice == null || nextPrice.compareTo(BigDecimal.ZERO) < 0) {
                throw ApiException.badRequest("VALIDATION_ERROR", "Price must be non-negative");
            }
            product.setBasePrice(nextPrice);
        }
        if (body.containsKey("attributes")) {
            product.setAttributes(writeJsonSafe(body.get("attributes"), product.getAttributes()));
        }
        if (body.containsKey("status") && body.get("status") != null) {
            ProductStatus nextStatus = parseStatus(String.valueOf(body.get("status")));
            if (nextStatus != product.getStatus()) {
                Set<ProductStatus> allowed = ALLOWED_STATUS_TRANSITIONS.getOrDefault(product.getStatus(), Set.of());
                if (!allowed.contains(nextStatus)) {
                    throw ApiException.badRequest("INVALID_STATUS_TRANSITION",
                            "Cannot transition product from " + product.getStatus() + " to " + nextStatus);
                }
                product.setStatus(nextStatus);
            }
        }
        if (body.get("categoryIds") instanceof List<?> rawCats) {
            List<String> ids = rawCats.stream().map(String::valueOf).toList();
            product.setCategories(resolveTenantCategories(ids, product.getTenantId()));
        }

        product.setVersion(product.getVersion() + 1);
        product.setUpdatedAt(Instant.now());
        productRepository.save(product);

        cacheService.invalidatePrefix("products:");
        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("product.updated", product.getTenantId(), vendorId,
                Map.of("id", product.getId(), "version", product.getVersion(), "status", product.getStatus().name()),
                user.sub(), user.email(), requestId, ipAddress);

        return toProductDto(product, skuRepository.findByProductIdOrderByCreatedAtAsc(product.getId()));
    }

    private List<Category> resolveTenantCategories(List<String> ids, String tenantId) {
        if (ids.isEmpty()) return List.of();
        List<Category> cats = categoryRepository.findAllById(ids);
        if (cats.size() != new HashSet<>(ids).size()) {
            throw ApiException.badRequest("INVALID_CATEGORY", "One or more category IDs do not exist");
        }
        for (Category c : cats) {
            if (!tenantId.equals(c.getTenantId())) {
                throw ApiException.forbidden("Cross-tenant category assignment denied: " + c.getId());
            }
        }
        return cats;
    }

    @Transactional
    public Map<String, Object> deleteProduct(AuthPrincipal user, String vendorId, String productId,
                                             String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        Product product = productRepository.findByIdAndVendorIdAndDeletedAtIsNull(productId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Product not found"));
        product.setDeletedAt(Instant.now());
        product.setStatus(ProductStatus.ARCHIVED);
        product.setUpdatedAt(Instant.now());
        productRepository.save(product);

        cacheService.invalidatePrefix("products:");
        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("product.deleted", product.getTenantId(), vendorId,
                Map.of("id", product.getId(), "sku", product.getSku()),
                user.sub(), user.email(), requestId, ipAddress);
        return Map.of("deleted", true, "id", product.getId());
    }

    @Transactional
    public Map<String, Object> addSku(AuthPrincipal user, String vendorId, String productId,
                                      Map<String, Object> body, String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        Product product = productRepository.findByIdAndVendorIdAndDeletedAtIsNull(productId, vendorId)
                .orElseThrow(() -> ApiException.notFound("Product not found"));

        String skuCode = stringVal(body.get("skuCode"));
        BigDecimal price = decimalVal(body.get("price"));
        if (skuCode == null || skuCode.isBlank() || price == null || price.compareTo(BigDecimal.ZERO) < 0) {
            throw ApiException.badRequest("VALIDATION_ERROR", "skuCode and non-negative price are required");
        }
        if (skuRepository.findByVendorIdAndSkuCode(vendorId, skuCode.trim()).isPresent()) {
            throw ApiException.conflict("SKU_EXISTS", "SKU code already exists");
        }

        Sku sku = new Sku();
        sku.setId("sku_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        sku.setTenantId(product.getTenantId());
        sku.setVendorId(vendorId);
        sku.setProductId(product.getId());
        sku.setSkuCode(skuCode.trim());
        sku.setVariantAttributes(writeJsonSafe(body.get("variantAttributes"), "{}"));
        sku.setPrice(price);
        BigDecimal cost = decimalVal(body.get("costPrice"));
        sku.setCostPrice(cost != null ? cost : BigDecimal.ZERO);
        skuRepository.save(sku);

        cacheService.invalidatePrefix("products:");
        cacheService.invalidatePrefix("analytics:");
        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("sku.created", product.getTenantId(), vendorId,
                Map.of("id", sku.getId(), "productId", product.getId(), "skuCode", sku.getSkuCode(), "price", sku.getPrice()),
                user.sub(), user.email(), requestId, ipAddress);

        return toSkuDto(sku);
    }

    @Transactional
    public Map<String, Object> updateSkuPrice(AuthPrincipal user, String vendorId, String skuId,
                                            BigDecimal newPrice, String reason, String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_PRICE_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        if (newPrice == null || newPrice.compareTo(BigDecimal.ZERO) < 0) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Valid non-negative price is required");
        }
        Sku sku = skuRepository.findById(skuId)
                .filter(s -> vendorId.equals(s.getVendorId()))
                .orElseThrow(() -> ApiException.notFound("SKU not found"));

        BigDecimal oldPrice = sku.getPrice();
        sku.setPrice(newPrice);
        sku.setUpdatedAt(Instant.now());
        skuRepository.save(sku);

        PriceHistory history = new PriceHistory();
        history.setId("ph_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        history.setTenantId(sku.getTenantId());
        history.setSkuId(sku.getId());
        history.setOldPrice(oldPrice);
        history.setNewPrice(newPrice);
        history.setChangedBy(user.email());
        history.setReason(reason != null ? reason : "Manual price update");
        priceHistoryRepository.save(history);

        cacheService.invalidatePrefix("products:");
        cacheService.invalidatePrefix("analytics:");
        cacheService.invalidatePrefix("analytics:");
        eventBus.publish("sku.price_updated", sku.getTenantId(), vendorId,
                Map.of("id", sku.getId(), "oldPrice", oldPrice, "newPrice", newPrice),
                user.sub(), user.email(), requestId, ipAddress);

        return Map.of("sku", toSkuDto(sku), "history", history);
    }

    public List<PriceHistory> getPriceHistory(AuthPrincipal user, String vendorId, String skuId) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_READ);
        rbacGuard.enforceVendorScope(user, vendorId, true);
        Sku sku = skuRepository.findById(skuId)
                .filter(s -> vendorId.equals(s.getVendorId()))
                .orElseThrow(() -> ApiException.notFound("SKU not found"));
        return priceHistoryRepository.findBySkuIdOrderByCreatedAtDesc(sku.getId());
    }

    @Transactional
    public Map<String, Object> importCsv(AuthPrincipal user, String vendorId, String csv,
                                         String requestId, String ipAddress) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_WRITE);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        if (csv == null || csv.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "csv content is required");
        }
        String[] lines = csv.split("\\r?\\n");
        if (lines.length < 2) {
            throw ApiException.badRequest("VALIDATION_ERROR", "CSV must contain a header and at least one row");
        }

        List<Map<String, Object>> created = new ArrayList<>();
        List<Map<String, Object>> errors = new ArrayList<>();
        List<String> headerCols = parseCsvLine(lines[0]);
        String[] headers = headerCols.stream().map(s -> s.trim().toLowerCase()).toArray(String[]::new);

        for (int i = 1; i < lines.length; i++) {
            String rawLine = lines[i].trim();
            if (rawLine.isEmpty()) continue;
            List<String> cols = parseCsvLine(rawLine);
            Map<String, String> row = new HashMap<>();
            for (int c = 0; c < Math.min(headers.length, cols.size()); c++) {
                row.put(headers[c], cols.get(c).trim());
            }
            try {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("name", row.get("name"));
                payload.put("description", row.getOrDefault("description", ""));
                payload.put("sku", row.get("sku"));
                payload.put("basePrice", row.getOrDefault("price", row.getOrDefault("baseprice", "0")));
                payload.put("status", row.getOrDefault("status", "DRAFT"));
                created.add(createProduct(user, vendorId, payload, requestId, ipAddress));
            } catch (Exception ex) {
                errors.add(Map.of("line", i + 1, "message", ex.getMessage() != null ? ex.getMessage() : "Invalid row"));
            }
        }

        return Map.of(
                "importedCount", created.size(),
                "errorCount", errors.size(),
                "errors", errors,
                "created", created
        );
    }

    public String exportCsv(String vendorId) {
        List<Product> products = productRepository.findFirstPage(vendorId, null, PageRequest.of(0, 1000));
        StringBuilder sb = new StringBuilder("id,name,sku,basePrice,status,version,createdAt\n");
        for (Product p : products) {
            sb.append(csvEscape(p.getId())).append(',')
              .append(csvEscape(p.getName())).append(',')
              .append(csvEscape(p.getSku())).append(',')
              .append(p.getBasePrice()).append(',')
              .append(p.getStatus().name()).append(',')
              .append(p.getVersion()).append(',')
              .append(p.getCreatedAt()).append('\n');
        }
        return sb.toString();
    }

    public Map<String, Object> toProductDto(Product p, List<Sku> skus) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", p.getId());
        m.put("tenantId", p.getTenantId());
        m.put("vendorId", p.getVendorId());
        m.put("name", p.getName());
        m.put("description", p.getDescription());
        m.put("basePrice", p.getBasePrice());
        m.put("sku", p.getSku());
        m.put("status", p.getStatus().name());
        m.put("attributes", readJsonSafe(p.getAttributes(), Map.of()));
        m.put("version", p.getVersion());
        m.put("createdAt", p.getCreatedAt().toString());
        m.put("updatedAt", p.getUpdatedAt().toString());
        m.put("categories", p.getCategories().stream().map(c -> Map.of(
                "id", c.getId(), "name", c.getName(), "slug", c.getSlug()
        )).toList());
        m.put("categoryIds", p.getCategories().stream().map(Category::getId).toList());
        m.put("skus", skus.stream().map(this::toSkuDto).toList());
        m.put("_links", Map.of(
                "self", Map.of("href", "/api/v1/vendors/" + p.getVendorId() + "/products/" + p.getId()),
                "items", Map.of("href", "/api/v1/vendors/" + p.getVendorId() + "/products"),
                "skus", Map.of("href", "/api/v1/vendors/" + p.getVendorId() + "/products/" + p.getId() + "/skus"),
                "vendor", Map.of("href", "/api/v1/vendors/" + p.getVendorId())
        ));
        return m;
    }

    public Map<String, Object> toSkuDto(Sku s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", s.getId());
        m.put("tenantId", s.getTenantId());
        m.put("vendorId", s.getVendorId());
        m.put("productId", s.getProductId());
        m.put("skuCode", s.getSkuCode());
        m.put("variantAttributes", readJsonSafe(s.getVariantAttributes(), Map.of()));
        m.put("price", s.getPrice());
        m.put("costPrice", s.getCostPrice());
        m.put("active", s.isActive());
        m.put("isActive", s.isActive());
        m.put("createdAt", s.getCreatedAt().toString());
        return m;
    }

    private Map<String, List<Sku>> groupSkus(List<Product> products) {
        if (products.isEmpty()) return Map.of();
        List<String> productIds = products.stream().map(Product::getId).toList();
        List<Sku> skus = skuRepository.findByProductIdInOrderByCreatedAtAsc(productIds);
        Map<String, List<Sku>> grouped = new HashMap<>();
        for (Sku s : skus) {
            grouped.computeIfAbsent(s.getProductId(), k -> new ArrayList<>()).add(s);
        }
        return grouped;
    }

    private record CursorToken(String id, Instant createdAt) {}

    private String encodeCursor(String id, Instant createdAt) {
        try {
            String json = objectMapper.writeValueAsString(Map.of("id", id, "created_at", createdAt.toString()));
            return Base64.getEncoder().encodeToString(json.getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return "";
        }
    }

    private CursorToken decodeCursor(String cursor) {
        try {
            String json = new String(Base64.getDecoder().decode(cursor), StandardCharsets.UTF_8);
            Map<String, Object> map = objectMapper.readValue(json, new TypeReference<>() {});
            String id = String.valueOf(map.get("id"));
            String rawTs = String.valueOf(map.get("created_at"));
            Instant ts = rawTs.length() == 10
                    ? java.time.LocalDate.parse(rawTs).atStartOfDay(java.time.ZoneOffset.UTC).toInstant()
                    : Instant.parse(rawTs);
            return new CursorToken(id, ts);
        } catch (Exception e) {
            throw ApiException.badRequest("INVALID_CURSOR", "Malformed pagination cursor");
        }
    }

    private ProductStatus parseStatusOrNull(String s) {
        if (s == null || s.isBlank()) return null;
        return parseStatus(s);
    }

    private ProductStatus parseStatus(String s) {
        try {
            return ProductStatus.valueOf(s.trim().toUpperCase());
        } catch (IllegalArgumentException e) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Invalid product status: " + s);
        }
    }

    private String stringVal(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private BigDecimal decimalVal(Object v) {
        if (v == null) return null;
        try {
            return new BigDecimal(String.valueOf(v));
        } catch (Exception e) {
            return null;
        }
    }

    private String writeJsonSafe(Object val, String fallback) {
        if (val == null) return fallback;
        if (val instanceof String s) return s;
        try {
            return objectMapper.writeValueAsString(val);
        } catch (Exception e) {
            return fallback;
        }
    }

    private Object readJsonSafe(String json, Object fallback) {
        if (json == null || json.isBlank()) return fallback;
        try {
            return objectMapper.readValue(json, Object.class);
        } catch (Exception e) {
            return fallback;
        }
    }

    private String csvEscape(String val) {
        if (val == null) return "";
        return "\"" + val.replace("\"", "\"\"") + "\"";
    }

    static List<String> parseCsvLine(String line) {
        List<String> fields = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        boolean inQuotes = false;
        for (int i = 0; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (inQuotes) {
                if (ch == '"') {
                    if (i + 1 < line.length() && line.charAt(i + 1) == '"') {
                        current.append('"');
                        i++;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    current.append(ch);
                }
            } else {
                if (ch == '"') {
                    inQuotes = true;
                } else if (ch == ',') {
                    fields.add(current.toString());
                    current.setLength(0);
                } else {
                    current.append(ch);
                }
            }
        }
        fields.add(current.toString());
        return fields;
    }
}
