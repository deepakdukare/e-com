package com.commercecore;

import com.commercecore.config.AppProperties;
import com.commercecore.exception.ApiException;
import com.commercecore.exception.AppError;
import com.commercecore.exception.GlobalExceptionHandler;
import com.commercecore.exception.ValidationError;
import com.commercecore.infrastructure.CacheService;
import com.commercecore.infrastructure.RedisCacheClient;
import com.commercecore.security.AuthPrincipal;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Path;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class BackendCoverageTest {

    @Test
    void globalExceptionHandlerCoversAllErrorBranches() {
        GlobalExceptionHandler handler = new GlobalExceptionHandler();
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/test");
        req.setAttribute("requestId", "req-err-1");
        req.setAttribute("authUser", new AuthPrincipal(
                "u1", "u1@test.io", "User", "t1", "v1",
                "ADMIN", List.of("ADMIN"), List.of("*"), List.of()));

        ValidationError ve = new ValidationError("Bad field");
        assertEquals(HttpStatus.BAD_REQUEST, ve.getStatus());
        ValidationError veDetails = new ValidationError("BAD_CODE", "Bad detail", List.of("x"));
        assertEquals(List.of("x"), veDetails.getDetails());
        AppError appErr = new AppError(HttpStatus.BAD_GATEWAY, "GW", "Gateway down");
        assertEquals("GW", appErr.getCode());
        ApiException rateLimit = ApiException.tooManyRequests("Slow down");
        assertEquals(HttpStatus.TOO_MANY_REQUESTS, rateLimit.getStatus());

        ResponseEntity<Map<String, Object>> apiResp = handler.handleApiException(
                ApiException.badRequest("VALIDATION_ERROR", "bad", List.of("f")), req);
        assertEquals(HttpStatus.BAD_REQUEST, apiResp.getStatusCode());

        @SuppressWarnings("unchecked")
        ConstraintViolation<Object> violation = mock(ConstraintViolation.class);
        Path path = mock(Path.class);
        when(path.toString()).thenReturn("skuCode");
        when(violation.getPropertyPath()).thenReturn(path);
        when(violation.getMessage()).thenReturn("must not be blank");
        ResponseEntity<Map<String, Object>> cvResp = handler.handleConstraintViolation(
                new ConstraintViolationException(Set.of(violation)), req);
        assertEquals(HttpStatus.BAD_REQUEST, cvResp.getStatusCode());

        ResponseEntity<Map<String, Object>> badJsonResp = handler.handleBadRequest(
                new HttpMessageNotReadableException("bad json", (org.springframework.http.HttpInputMessage) null), req);
        assertEquals(HttpStatus.BAD_REQUEST, badJsonResp.getStatusCode());

        ResponseEntity<Map<String, Object>> argResp = handler.handleBadRequest(
                new IllegalArgumentException("bad arg"), req);
        assertEquals(HttpStatus.BAD_REQUEST, argResp.getStatusCode());

        ResponseEntity<Map<String, Object>> conflictResp = handler.handleConflict(
                new DataIntegrityViolationException("dup"), req);
        assertEquals(HttpStatus.CONFLICT, conflictResp.getStatusCode());

        ResponseEntity<Map<String, Object>> unhandledResp = handler.handleUnhandled(
                new RuntimeException("boom"), req);
        assertEquals(HttpStatus.INTERNAL_SERVER_ERROR, unhandledResp.getStatusCode());
    }

    @Test
    void cacheServiceCoversRedisHitInvalidateClearAndSize() {
        RedisCacheClient redis = mock(RedisCacheClient.class);
        when(redis.isActive()).thenReturn(true);
        when(redis.get("cc:products:1")).thenReturn(Optional.of("{\"id\":\"p1\"}"));

        CacheService cache = new CacheService(redis, new ObjectMapper());
        Map<String, Object> fromRedis = cache.getOrCompute("products:1", 60_000L, () -> {
            throw new AssertionError("Should have returned cached Redis value");
        });
        assertEquals("p1", fromRedis.get("id"));

        when(redis.get("cc:local:1")).thenReturn(Optional.empty());
        assertEquals("val", cache.getOrCompute("local:1", 60_000L, () -> "val"));
        assertEquals("val", cache.getOrCompute("local:1", 60_000L, () -> "other"));
        assertEquals(1, cache.size());

        cache.invalidatePrefix("local:");
        assertEquals(0, cache.size());
        verify(redis).deleteByPrefix("cc:local:");

        cache.getOrCompute("local:2", 60_000L, () -> "v2");
        cache.clear();
        assertEquals(0, cache.size());
        verify(redis).deleteByPrefix("cc:");
    }

    @Test
    void appPropertiesCoversDefaultsAndMfaRoleMatching() {
        AppProperties props = new AppProperties();
        assertFalse(props.isMfaRequiredForRole(null));
        assertFalse(props.isMfaRequiredForRole(com.commercecore.domain.Enums.UserRole.ADMIN));
        props.setMfaEnforcedRoles("admin, , VENDOR_OWNER");
        assertTrue(props.isMfaRequiredForRole(com.commercecore.domain.Enums.UserRole.ADMIN));
        assertTrue(props.isMfaRequiredForRole(com.commercecore.domain.Enums.UserRole.VENDOR_OWNER));
        assertFalse(props.isMfaRequiredForRole(com.commercecore.domain.Enums.UserRole.CUSTOMER));
        props.setRedisPassword("secret");
        assertEquals("secret", props.getRedisPassword());
        props.setSessionIdleTimeoutMinutes(15);
        assertEquals(15, props.getSessionIdleTimeoutMinutes());
    }

    @Test
    void rlsDataSourceConfigCoversReadReplicaAndErrorFallback() throws Exception {
        com.commercecore.config.RlsDataSourceConfig config = new com.commercecore.config.RlsDataSourceConfig();
        org.springframework.mock.env.MockEnvironment env = new org.springframework.mock.env.MockEnvironment();
        config.setEnvironment(env);

        Object nonDataSource = new Object();
        assertSame(nonDataSource, config.postProcessAfterInitialization(nonDataSource, "other"));

        javax.sql.DataSource rawDs = mock(javax.sql.DataSource.class);
        java.sql.Connection pgConn = mock(java.sql.Connection.class);
        java.sql.DatabaseMetaData meta = mock(java.sql.DatabaseMetaData.class);
        java.sql.PreparedStatement ps = mock(java.sql.PreparedStatement.class);
        when(rawDs.getConnection()).thenReturn(pgConn);
        when(pgConn.getMetaData()).thenReturn(meta);
        when(meta.getDatabaseProductName()).thenReturn("PostgreSQL");
        when(pgConn.prepareStatement(any())).thenReturn(ps);
        doThrow(new java.sql.SQLException("boom")).when(ps).execute();

        javax.sql.DataSource wrapped = (javax.sql.DataSource) config.postProcessAfterInitialization(rawDs, "ds");
        java.sql.Connection conn = wrapped.getConnection();
        conn.close();
        verify(ps, atLeast(2)).execute();
    }
}
