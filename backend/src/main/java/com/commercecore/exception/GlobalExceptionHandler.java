package com.commercecore.exception;

import com.commercecore.security.AuthPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<Map<String, Object>> handleApiException(ApiException ex, HttpServletRequest request) {
        logContext("warn", ex.getCode(), ex.getMessage(), request, ex);
        return buildError(ex.getStatus(), ex.getCode(), ex.getMessage(), ex.getDetails(), request);
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<Map<String, Object>> handleValidation(MethodArgumentNotValidException ex, HttpServletRequest request) {
        List<Map<String, String>> fields = ex.getBindingResult().getFieldErrors().stream()
                .map(this::toFieldError)
                .toList();
        logContext("warn", "VALIDATION_ERROR", "Request validation failed", request, ex);
        return buildError(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Request validation failed", fields, request);
    }

    @ExceptionHandler(ConstraintViolationException.class)
    public ResponseEntity<Map<String, Object>> handleConstraintViolation(ConstraintViolationException ex, HttpServletRequest request) {
        List<Map<String, String>> fields = ex.getConstraintViolations().stream()
                .map(v -> Map.of(
                        "field", String.valueOf(v.getPropertyPath()),
                        "message", v.getMessage() != null ? v.getMessage() : "Invalid value"
                ))
                .toList();
        logContext("warn", "VALIDATION_ERROR", "Constraint validation failed", request, ex);
        return buildError(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", "Request validation failed", fields, request);
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class, IllegalArgumentException.class})
    public ResponseEntity<Map<String, Object>> handleBadRequest(Exception ex, HttpServletRequest request) {
        String safeMessage = (ex instanceof HttpMessageNotReadableException)
                ? "Malformed JSON request payload"
                : "Invalid request parameter";
        logContext("warn", "VALIDATION_ERROR", ex.getMessage(), request, ex);
        return buildError(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", safeMessage, null, request);
    }

    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<Map<String, Object>> handleConflict(DataIntegrityViolationException ex, HttpServletRequest request) {
        logContext("warn", "CONFLICT", "Constraint violation", request, ex);
        return buildError(HttpStatus.CONFLICT, "CONFLICT", "Resource conflicts with an existing record", null, request);
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<Map<String, Object>> handleUnhandled(Exception ex, HttpServletRequest request) {
        logContext("error", "INTERNAL_ERROR", ex.getMessage(), request, ex);
        return buildError(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An internal server error occurred", null, request);
    }

    private void logContext(String level, String code, String details, HttpServletRequest request, Exception ex) {
        String requestId = resolveRequestId(request);
        String operation = request.getMethod() + " " + request.getRequestURI();
        String user = "anonymous";
        Object authAttr = request.getAttribute("authUser");
        if (authAttr instanceof AuthPrincipal principal) {
            user = principal.email() + " (" + principal.sub() + ")";
        }
        if ("error".equals(level)) {
            log.error("Error code={} operation=\"{}\" user=\"{}\" requestId={} details=\"{}\"",
                    code, operation, user, requestId, details, ex);
        } else {
            log.warn("Handled error code={} operation=\"{}\" user=\"{}\" requestId={} details=\"{}\"",
                    code, operation, user, requestId, details);
        }
    }

    private Map<String, String> toFieldError(FieldError err) {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("field", err.getField());
        m.put("message", err.getDefaultMessage() != null ? err.getDefaultMessage() : "Invalid value");
        return m;
    }

    public static ResponseEntity<Map<String, Object>> buildError(HttpStatus status, String code, String message,
                                                                 Object details, HttpServletRequest request) {
        Map<String, Object> error = new LinkedHashMap<>();
        error.put("code", code);
        error.put("message", message);
        if (details != null) {
            error.put("details", details);
        }
        error.put("requestId", resolveRequestId(request));
        return ResponseEntity.status(status).body(Map.of("error", error));
    }

    public static String resolveRequestId(HttpServletRequest request) {
        Object attr = request.getAttribute("requestId");
        return attr != null ? attr.toString() : "unknown";
    }
}
