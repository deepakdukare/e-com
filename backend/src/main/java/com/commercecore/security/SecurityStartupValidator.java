package com.commercecore.security;

import com.commercecore.config.AppProperties;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.env.Environment;
import org.springframework.stereotype.Component;

import java.util.Arrays;
import java.util.Set;

@Component
public class SecurityStartupValidator {

    private static final Logger log = LoggerFactory.getLogger(SecurityStartupValidator.class);

    private static final Set<String> INSECURE_DEFAULTS = Set.of(
            "commerce-core-dev-jwt-secret-key-2026-minimum-32-chars",
            "commerce-core-prev-jwt-secret-key-2025-minimum-32-chars",
            "commerce-core-aes-256-encryption-key-2026",
            "commerce-core-prod-jwt-secret-key-2026-min-32-chars"
    );

    private final AppProperties props;
    private final Environment environment;

    public SecurityStartupValidator(AppProperties props, Environment environment) {
        this.props = props;
        this.environment = environment;
    }

    @PostConstruct
    public void validateOnStartup() {
        boolean isProd = Arrays.stream(environment.getActiveProfiles())
                .anyMatch("prod"::equalsIgnoreCase);
        validateRuntimeSecurity(props, isProd);
    }

    public static void validateRuntimeSecurity(AppProperties props, boolean isProd) {
        if (isBlankOrShort(props.getJwtSecret())
                || isBlankOrShort(props.getJwtPreviousSecret())
                || isBlankOrShort(props.getAesKey())) {
            throw new IllegalStateException(
                    "JWT_ACCESS_SECRET, JWT_PREVIOUS_SECRET, and AES_ENCRYPTION_KEY must all be configured with >= 32 characters");
        }

        boolean usesInsecureDefault = INSECURE_DEFAULTS.contains(props.getJwtSecret())
                || INSECURE_DEFAULTS.contains(props.getJwtPreviousSecret())
                || INSECURE_DEFAULTS.contains(props.getAesKey());

        if (isProd) {
            if (usesInsecureDefault) {
                throw new IllegalStateException(
                        "Production startup blocked: hardcoded dev/default JWT or AES secret detected");
            }
            if (props.isSeedDemoData()) {
                throw new IllegalStateException(
                        "Production startup blocked: app.seed-demo-data must be false in production");
            }
            if (props.getCorsOrigins() == null || props.getCorsOrigins().isBlank() || props.getCorsOrigins().contains("*")) {
                throw new IllegalStateException(
                        "Production startup blocked: app.cors-origins must define explicit non-wildcard origins");
            }
        } else if (usesInsecureDefault) {
            log.warn("Running in non-production profile with development fallback secrets. Override via environment variables before production deployment.");
        }
    }

    private static boolean isBlankOrShort(String value) {
        return value == null || value.isBlank() || value.length() < 32;
    }
}
