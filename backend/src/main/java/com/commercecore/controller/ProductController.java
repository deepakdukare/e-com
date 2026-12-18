package com.commercecore.controller;

import com.commercecore.exception.GlobalExceptionHandler;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.RbacGuard;
import com.commercecore.service.ProductService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.util.Map;

@RestController
@RequestMapping({"/api/v1/vendors/{id}", "/api/v2/vendors/{id}"})
public class ProductController {

    private final ProductService productService;
    private final RbacGuard rbacGuard;

    public ProductController(ProductService productService, RbacGuard rbacGuard) {
        this.productService = productService;
        this.rbacGuard = rbacGuard;
    }

    @GetMapping("/products")
    public Map<String, Object> listProducts(@AuthenticationPrincipal AuthPrincipal user,
                                            @PathVariable("id") String vendorId,
                                            @RequestParam(defaultValue = "20") int limit,
                                            @RequestParam(required = false) String cursor,
                                            @RequestParam(required = false) String status) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_READ);
        rbacGuard.enforceVendorScope(user, vendorId, true);
        String effectiveStatus = status;
        if (user.isCustomer()) {
            if (status != null && !status.isBlank() && !"ACTIVE".equalsIgnoreCase(status.trim())) {
                throw com.commercecore.exception.ApiException.forbidden("Customers may only browse ACTIVE products");
            }
            effectiveStatus = "ACTIVE";
        }
        return productService.listProducts(vendorId, cursor, limit, effectiveStatus);
    }

    @GetMapping("/products/search")
    public Map<String, Object> searchProducts(@AuthenticationPrincipal AuthPrincipal user,
                                              @PathVariable("id") String vendorId,
                                              @RequestParam(defaultValue = "") String q,
                                              @RequestParam(defaultValue = "25") int limit,
                                              @RequestParam(required = false) String status) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_READ);
        rbacGuard.enforceVendorScope(user, vendorId, true);
        String effectiveStatus = status;
        if (user.isCustomer()) {
            if (status != null && !status.isBlank() && !"ACTIVE".equalsIgnoreCase(status.trim())) {
                throw com.commercecore.exception.ApiException.forbidden("Customers may only search ACTIVE products");
            }
            effectiveStatus = "ACTIVE";
        }
        return productService.searchProducts(vendorId, q, effectiveStatus, limit);
    }

    @GetMapping("/products/export")
    public ResponseEntity<String> exportCsv(@AuthenticationPrincipal AuthPrincipal user,
                                            @PathVariable("id") String vendorId) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_READ);
        rbacGuard.enforceVendorScope(user, vendorId, false);
        String csv = productService.exportCsv(vendorId);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"products-" + vendorId + ".csv\"")
                .contentType(MediaType.parseMediaType("text/csv"))
                .body(csv);
    }

    @PostMapping("/products/import")
    public ResponseEntity<Map<String, Object>> importCsv(@AuthenticationPrincipal AuthPrincipal user,
                                                         @PathVariable("id") String vendorId,
                                                         @RequestBody Map<String, String> body,
                                                         HttpServletRequest request) {
        Map<String, Object> res = productService.importCsv(
                user, vendorId, body.get("csv"),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.CREATED).body(res);
    }

    @PostMapping("/products")
    public ResponseEntity<Map<String, Object>> createProduct(@AuthenticationPrincipal AuthPrincipal user,
                                                             @PathVariable("id") String vendorId,
                                                             @RequestBody Map<String, Object> body,
                                                             HttpServletRequest request) {
        Map<String, Object> created = productService.createProduct(
                user, vendorId, body,
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.CREATED).body(created);
    }

    @GetMapping("/products/{productId}")
    public Map<String, Object> getProduct(@AuthenticationPrincipal AuthPrincipal user,
                                          @PathVariable("id") String vendorId,
                                          @PathVariable String productId) {
        rbacGuard.requirePermission(user, RbacGuard.PRODUCTS_READ);
        rbacGuard.enforceVendorScope(user, vendorId, true);
        return productService.getProduct(vendorId, productId, user.isCustomer());
    }

    @PutMapping("/products/{productId}")
    public Map<String, Object> updateProduct(@AuthenticationPrincipal AuthPrincipal user,
                                             @PathVariable("id") String vendorId,
                                             @PathVariable String productId,
                                             @RequestBody Map<String, Object> body,
                                             HttpServletRequest request) {
        return productService.updateProduct(
                user, vendorId, productId, body,
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @DeleteMapping("/products/{productId}")
    public Map<String, Object> deleteProduct(@AuthenticationPrincipal AuthPrincipal user,
                                             @PathVariable("id") String vendorId,
                                             @PathVariable String productId,
                                             HttpServletRequest request) {
        return productService.deleteProduct(
                user, vendorId, productId,
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @PostMapping("/products/{productId}/skus")
    public ResponseEntity<Map<String, Object>> addSku(@AuthenticationPrincipal AuthPrincipal user,
                                                      @PathVariable("id") String vendorId,
                                                      @PathVariable String productId,
                                                      @RequestBody Map<String, Object> body,
                                                      HttpServletRequest request) {
        Map<String, Object> sku = productService.addSku(
                user, vendorId, productId, body,
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.CREATED).body(sku);
    }

    @PutMapping("/skus/{skuId}/price")
    public Map<String, Object> updateSkuPrice(@AuthenticationPrincipal AuthPrincipal user,
                                              @PathVariable("id") String vendorId,
                                              @PathVariable String skuId,
                                              @RequestBody Map<String, Object> body,
                                              HttpServletRequest request) {
        BigDecimal price = body.get("price") != null ? new BigDecimal(String.valueOf(body.get("price"))) : null;
        String reason = body.get("reason") != null ? String.valueOf(body.get("reason")) : null;
        return productService.updateSkuPrice(
                user, vendorId, skuId, price, reason,
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @GetMapping("/skus/{skuId}/price-history")
    public Map<String, Object> getPriceHistory(@AuthenticationPrincipal AuthPrincipal user,
                                               @PathVariable("id") String vendorId,
                                               @PathVariable String skuId) {
        return Map.of("data", productService.getPriceHistory(user, vendorId, skuId));
    }
}
