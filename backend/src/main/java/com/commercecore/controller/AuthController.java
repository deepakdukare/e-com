package com.commercecore.controller;

import com.commercecore.config.AppProperties;
import com.commercecore.dto.AuthDtos.*;
import com.commercecore.exception.GlobalExceptionHandler;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.RbacGuard;
import com.commercecore.service.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping({"/api/v1/auth", "/api/v2/auth"})
public class AuthController {

    private final AuthService authService;
    private final RbacGuard rbacGuard;
    private final AppProperties props;

    public AuthController(AuthService authService, RbacGuard rbacGuard, AppProperties props) {
        this.authService = authService;
        this.rbacGuard = rbacGuard;
        this.props = props;
    }

    @GetMapping("/csrf-token")
    public Map<String, String> csrfToken(HttpServletResponse response) {
        String token = UUID.randomUUID().toString();
        setCookie(response, "XSRF-TOKEN", token, false, "/", 3600 * 24);
        return Map.of("csrfToken", token);
    }

    @PostMapping("/login")
    public Map<String, Object> login(@Valid @RequestBody LoginRequest body,
                                     HttpServletRequest request,
                                     HttpServletResponse response) {
        Map<String, Object> result = authService.login(
                body.email(), body.password(), body.mfaCode(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        attachSessionCookies(response, result);
        return result;
    }

    @PostMapping("/register")
    public ResponseEntity<Map<String, Object>> register(@Valid @RequestBody RegisterRequest body,
                                                        HttpServletRequest request,
                                                        HttpServletResponse response) {
        Map<String, Object> result = authService.register(
                body.name(), body.email(), body.password(),
                body.role(), body.vendorId(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        attachSessionCookies(response, result);
        return ResponseEntity.status(HttpStatus.CREATED).body(result);
    }

    @PostMapping("/refresh")
    public Map<String, Object> refresh(@CookieValue(value = "refreshToken", required = false) String cookieToken,
                                       @RequestBody(required = false) RefreshRequest body,
                                       HttpServletRequest request,
                                       HttpServletResponse response) {
        String token = (body != null && body.refreshToken() != null && !body.refreshToken().isBlank())
                ? body.refreshToken()
                : cookieToken;
        Map<String, Object> result = authService.refresh(
                token, GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        attachSessionCookies(response, result);
        return result;
    }

    @PostMapping("/logout")
    public Map<String, Boolean> logout(@CookieValue(value = "refreshToken", required = false) String cookieToken,
                                       @RequestBody(required = false) LogoutRequest body,
                                       HttpServletResponse response) {
        String token = (body != null && body.refreshToken() != null) ? body.refreshToken() : cookieToken;
        authService.logout(token);
        setCookie(response, "refreshToken", "", true, "/api", 0);
        return Map.of("success", true);
    }

    @GetMapping("/me")
    public Map<String, Object> me(@AuthenticationPrincipal AuthPrincipal user) {
        rbacGuard.requireAuthenticated(user);
        return Map.of("user", authService.principalToMap(user));
    }

    @PutMapping("/me")
    public Map<String, Object> updateMe(@AuthenticationPrincipal AuthPrincipal user,
                                        @Valid @RequestBody UpdateProfileRequest body,
                                        HttpServletRequest request) {
        AuthPrincipal updated = authService.updateProfile(
                user, body.name(),
                GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        return Map.of("user", authService.principalToMap(updated));
    }

    @PostMapping("/rotate-key")
    public Map<String, Object> rotateKey(@AuthenticationPrincipal AuthPrincipal user,
                                         HttpServletRequest request) {
        return authService.rotateKey(user, GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @GetMapping("/export-my-data")
    public Map<String, Object> exportMyData(@AuthenticationPrincipal AuthPrincipal user) {
        return authService.exportMyData(user);
    }

    @DeleteMapping("/me")
    public Map<String, Object> eraseMyData(@AuthenticationPrincipal AuthPrincipal user,
                                           HttpServletRequest request,
                                           HttpServletResponse response) {
        Map<String, Object> res = authService.eraseMyData(
                user, GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
        setCookie(response, "refreshToken", "", true, "/api", 0);
        return res;
    }

    @PostMapping("/mfa/enable")
    public Map<String, Object> enableMfa(@AuthenticationPrincipal AuthPrincipal user,
                                         HttpServletRequest request) {
        return authService.enableMfa(user, GlobalExceptionHandler.resolveRequestId(request), request.getRemoteAddr());
    }

    @PostMapping("/mfa/verify")
    public Map<String, Object> verifyMfa(@AuthenticationPrincipal AuthPrincipal user,
                                         @Valid @RequestBody MfaVerifyRequest body) {
        return authService.verifyMfa(user, body.code());
    }

    private void attachSessionCookies(HttpServletResponse response, Map<String, Object> bundle) {
        String refresh = String.valueOf(bundle.get("refreshToken"));
        String csrf = String.valueOf(bundle.get("csrfToken"));
        setCookie(response, "refreshToken", refresh, true, "/api", 7 * 24 * 3600);
        setCookie(response, "XSRF-TOKEN", csrf, false, "/", 7 * 24 * 3600);
    }

    private void setCookie(HttpServletResponse response, String name, String value, boolean httpOnly, String path, int maxAge) {
        ResponseCookie cookie = ResponseCookie.from(name, value)
                .httpOnly(httpOnly)
                .secure(props.isCookieSecure())
                .path(path)
                .maxAge(maxAge)
                .sameSite("Lax")
                .build();
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString());
    }
}
