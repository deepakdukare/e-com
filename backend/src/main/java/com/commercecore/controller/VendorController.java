package com.commercecore.controller;

import com.commercecore.domain.Category;
import com.commercecore.domain.Enums.UserRole;
import com.commercecore.domain.Vendor;
import com.commercecore.domain.Warehouse;
import com.commercecore.events.DomainEventBus;
import com.commercecore.exception.ApiException;
import com.commercecore.exception.GlobalExceptionHandler;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.repository.CategoryRepository;
import com.commercecore.repository.VendorRepository;
import com.commercecore.repository.WarehouseRepository;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.RbacGuard;
import com.commercecore.security.SecurityFilters;
import com.commercecore.service.AuthService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.*;

@RestController
@RequestMapping({"/api/v1", "/api/v2"})
public class VendorController {

    private final VendorRepository vendorRepo;
    private final WarehouseRepository warehouseRepo;
    private final CategoryRepository categoryRepo;
    private final AuthService authService;
    private final RbacGuard rbacGuard;
    private final DomainEventBus eventBus;
    private final CacheService cacheService;
    private final ObjectMapper objectMapper;

    public VendorController(VendorRepository vendorRepo,
                            WarehouseRepository warehouseRepo,
                            CategoryRepository categoryRepo,
                            AuthService authService,
                            RbacGuard rbacGuard,
                            DomainEventBus eventBus,
                            CacheService cacheService,
                            ObjectMapper objectMapper) {
        this.vendorRepo = vendorRepo;
        this.warehouseRepo = warehouseRepo;
        this.categoryRepo = categoryRepo;
        this.authService = authService;
        this.rbacGuard = rbacGuard;
        this.eventBus = eventBus;
        this.cacheService = cacheService;
        this.objectMapper = objectMapper;
    }

    @GetMapping("/categories")
    public Map<String, Object> listCategories(@AuthenticationPrincipal AuthPrincipal user) {
        rbacGuard.requireAuthenticated(user);
        String scopeKey = (user.isAdmin() || user.isCustomer()) ? "all" : user.tenantId();
        return cacheService.getOrCompute("categories:" + scopeKey, 3_600_000L, () -> {
            List<Category> flat = (user.isAdmin() || user.isCustomer())
                    ? categoryRepo.findAllByOrderByNameAsc()
                    : categoryRepo.findByTenantIdOrderByNameAsc(user.tenantId());

            Map<String, Map<String, Object>> nodes = new LinkedHashMap<>();
            for (Category c : flat) {
                Map<String, Object> node = new LinkedHashMap<>();
                node.put("id", c.getId());
                node.put("tenantId", c.getTenantId());
                node.put("name", c.getName());
                node.put("slug", c.getSlug());
                node.put("parentId", c.getParentId());
                node.put("description", c.getDescription());
                node.put("_links", Map.of(
                        "self", Map.of("href", "/api/v1/categories"),
                        "collection", Map.of("href", "/api/v1/categories")
                ));
                node.put("children", new ArrayList<Map<String, Object>>());
                nodes.put(c.getId(), node);
            }

            List<Map<String, Object>> tree = new ArrayList<>();
            for (Map<String, Object> node : nodes.values()) {
                String pid = (String) node.get("parentId");
                if (pid != null && nodes.containsKey(pid)) {
                    @SuppressWarnings("unchecked")
                    List<Map<String, Object>> children = (List<Map<String, Object>>) nodes.get(pid).get("children");
                    children.add(node);
                } else {
                    tree.add(node);
                }
            }
            return Map.of("data", flat.stream().map(this::toCategoryDto).toList(), "tree", tree);
        });
    }

    @PostMapping("/categories")
    public ResponseEntity<Map<String, Object>> createCategory(@AuthenticationPrincipal AuthPrincipal user,
                                                              @RequestBody Map<String, String> body,
                                                              HttpServletRequest request) {
        rbacGuard.requireAnyRole(user, UserRole.ADMIN, UserRole.VENDOR_OWNER);
        String name = body.get("name");
        String slug = body.get("slug");
        if (name == null || name.isBlank() || slug == null || slug.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "name and slug are required");
        }
        String tenantId = user.tenantId() != null ? user.tenantId() : "platform";
        rbacGuard.enforceTenantScope(user, tenantId);
        String parentId = body.get("parentId");
        if (parentId != null && !parentId.isBlank()) {
            Category parent = categoryRepo.findById(parentId.trim())
                    .orElseThrow(() -> ApiException.badRequest("INVALID_CATEGORY", "Parent category not found"));
            if (!user.isAdmin() && !tenantId.equals(parent.getTenantId())) {
                throw ApiException.forbidden("Cross-tenant parent category denied");
            }
            parentId = parent.getId();
        } else {
            parentId = null;
        }
        if (categoryRepo.findByTenantIdAndSlug(tenantId, slug.trim()).isPresent()) {
            throw ApiException.conflict("CATEGORY_EXISTS", "Category slug already exists");
        }
        Category c = new Category();
        c.setId("cat_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        c.setTenantId(tenantId);
        c.setName(SecurityFilters.sanitizeHtml(name.trim()));
        c.setSlug(slug.trim().toLowerCase());
        c.setParentId(parentId);
        c.setDescription(SecurityFilters.sanitizeHtml(body.get("description")));
        categoryRepo.save(c);
        cacheService.invalidatePrefix("categories:");

        eventBus.publish("category.created", tenantId, user.vendorId(),
                Map.of("id", c.getId(), "name", c.getName(), "slug", c.getSlug()),
                user.sub(), user.email(), GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());

        return ResponseEntity.status(HttpStatus.CREATED).body(toCategoryDto(c));
    }

    @GetMapping("/vendors")
    public Map<String, Object> listVendors(@AuthenticationPrincipal AuthPrincipal user) {
        rbacGuard.requireAuthenticated(user);
        String scopeKey = (user.isAdmin() || user.isCustomer()) ? "all" : String.valueOf(user.vendorId());
        return cacheService.getOrCompute("vendors:" + scopeKey, 3_600_000L, () -> {
            List<Vendor> list;
            if (user.isAdmin() || user.isCustomer()) {
                list = vendorRepo.findAll();
            } else if (user.vendorId() != null) {
                list = vendorRepo.findById(user.vendorId()).map(List::of).orElse(List.of());
            } else {
                list = List.of();
            }
            return Map.of("data", list.stream().map(this::toVendorDto).toList());
        });
    }

    @PostMapping("/vendors")
    public ResponseEntity<Map<String, Object>> createVendor(@AuthenticationPrincipal AuthPrincipal user,
                                                            @RequestBody Map<String, Object> body,
                                                            HttpServletRequest request) {
        rbacGuard.requireAnyRole(user, UserRole.ADMIN);
        String name = body.get("name") != null ? String.valueOf(body.get("name")) : null;
        String slug = body.get("slug") != null ? String.valueOf(body.get("slug")) : null;
        String email = body.get("email") != null ? String.valueOf(body.get("email")) : null;
        if (name == null || name.isBlank() || slug == null || slug.isBlank() || email == null || email.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "name, slug, and email are required");
        }
        if (vendorRepo.findBySlug(slug.trim().toLowerCase()).isPresent()) {
            throw ApiException.conflict("VENDOR_EXISTS", "Vendor slug already exists");
        }
        Vendor v = new Vendor();
        String shortId = UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        v.setId("vend_" + shortId);
        v.setTenantId("tenant_" + shortId);
        v.setName(SecurityFilters.sanitizeHtml(name.trim()));
        v.setSlug(slug.trim().toLowerCase());
        v.setEmail(email.trim().toLowerCase());
        if (body.get("settings") != null) {
            try {
                v.setSettings(objectMapper.writeValueAsString(body.get("settings")));
            } catch (Exception ignored) {
            }
        }
        vendorRepo.save(v);
        cacheService.invalidatePrefix("vendors:");

        eventBus.publish("vendor.created", v.getTenantId(), v.getId(),
                Map.of("id", v.getId(), "name", v.getName(), "slug", v.getSlug()),
                user.sub(), user.email(), GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());

        return ResponseEntity.status(HttpStatus.CREATED).body(toVendorDto(v));
    }

    @GetMapping("/vendors/{id}")
    public Map<String, Object> getVendor(@AuthenticationPrincipal AuthPrincipal user, @PathVariable String id) {
        rbacGuard.enforceVendorScope(user, id, true);
        Vendor v = vendorRepo.findById(id).orElseThrow(() -> ApiException.notFound("Vendor not found"));
        return toVendorDto(v);
    }

    @GetMapping("/vendors/{id}/warehouses")
    public Map<String, Object> listWarehouses(@AuthenticationPrincipal AuthPrincipal user, @PathVariable String id) {
        rbacGuard.enforceVendorScope(user, id, true);
        return Map.of("data", warehouseRepo.findByVendorIdOrderByCreatedAtAsc(id).stream()
                .map(this::toWarehouseDto).toList());
    }

    @PostMapping("/vendors/{id}/warehouses")
    public ResponseEntity<Map<String, Object>> createWarehouse(@AuthenticationPrincipal AuthPrincipal user,
                                                               @PathVariable String id,
                                                               @RequestBody Map<String, String> body,
                                                               HttpServletRequest request) {
        rbacGuard.requirePermission(user, RbacGuard.INVENTORY_WRITE);
        rbacGuard.enforceVendorScope(user, id, false);
        Vendor v = vendorRepo.findById(id).orElseThrow(() -> ApiException.notFound("Vendor not found"));
        rbacGuard.enforceTenantScope(user, v.getTenantId());

        String name = body.get("name");
        String code = body.get("code");
        if (name == null || name.isBlank() || code == null || code.isBlank()) {
            throw ApiException.badRequest("VALIDATION_ERROR", "Warehouse name and code are required");
        }
        if (warehouseRepo.findByVendorIdAndCode(id, code.trim().toUpperCase()).isPresent()) {
            throw ApiException.conflict("WAREHOUSE_EXISTS", "Warehouse code already exists for vendor");
        }
        Warehouse w = new Warehouse();
        w.setId("wh_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12));
        w.setTenantId(v.getTenantId());
        w.setVendorId(v.getId());
        w.setName(SecurityFilters.sanitizeHtml(name.trim()));
        w.setCode(code.trim().toUpperCase());
        w.setLocation(body.get("location") != null ? SecurityFilters.sanitizeHtml(body.get("location")) : "");
        warehouseRepo.save(w);

        eventBus.publish("warehouse.created", v.getTenantId(), v.getId(),
                Map.of("id", w.getId(), "code", w.getCode(), "name", w.getName()),
                user.sub(), user.email(), GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());

        return ResponseEntity.status(HttpStatus.CREATED).body(toWarehouseDto(w));
    }

    private Map<String, Object> toVendorDto(Vendor v) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", v.getId());
        m.put("uuid", v.getUuid());
        m.put("tenantId", v.getTenantId());
        m.put("name", v.getName());
        m.put("slug", v.getSlug());
        m.put("email", v.getEmail());
        m.put("status", v.getStatus());
        m.put("settings", v.getSettings());
        m.put("createdAt", v.getCreatedAt().toString());
        m.put("_links", Map.of(
                "self", Map.of("href", "/api/v1/vendors/" + v.getId()),
                "products", Map.of("href", "/api/v1/vendors/" + v.getId() + "/products"),
                "orders", Map.of("href", "/api/v1/vendors/" + v.getId() + "/orders"),
                "warehouses", Map.of("href", "/api/v1/vendors/" + v.getId() + "/warehouses")
        ));
        return m;
    }

    private Map<String, Object> toWarehouseDto(Warehouse w) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", w.getId());
        m.put("tenantId", w.getTenantId());
        m.put("vendorId", w.getVendorId());
        m.put("name", w.getName());
        m.put("code", w.getCode());
        m.put("location", w.getLocation());
        m.put("active", w.isActive());
        m.put("createdAt", w.getCreatedAt().toString());
        m.put("_links", Map.of(
                "self", Map.of("href", "/api/v1/vendors/" + w.getVendorId() + "/warehouses"),
                "vendor", Map.of("href", "/api/v1/vendors/" + w.getVendorId()),
                "inventory", Map.of("href", "/api/v1/inventory?warehouseId=" + w.getId())
        ));
        return m;
    }

    private Map<String, Object> toCategoryDto(Category c) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", c.getId());
        m.put("tenantId", c.getTenantId());
        m.put("name", c.getName());
        m.put("slug", c.getSlug());
        m.put("parentId", c.getParentId());
        m.put("description", c.getDescription());
        m.put("_links", Map.of(
                "self", Map.of("href", "/api/v1/categories"),
                "collection", Map.of("href", "/api/v1/categories")
        ));
        return m;
    }

    @PostMapping("/vendors/{id}/users")
    public ResponseEntity<Map<String, Object>> provisionUser(@AuthenticationPrincipal AuthPrincipal user,
                                                             @PathVariable String id,
                                                             @RequestBody Map<String, Object> body,
                                                             HttpServletRequest request) {
        Map<String, Object> created = authService.provisionVendorUser(
                user, id, body, GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }
}
