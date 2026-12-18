package com.commercecore.exception;

import org.springframework.http.HttpStatus;

public class ApiException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final Object details;

    public ApiException(HttpStatus status, String code, String message) {
        this(status, code, message, null);
    }

    public ApiException(HttpStatus status, String code, String message, Object details) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }

    public HttpStatus getStatus() { return status; }
    public String getCode() { return code; }
    public Object getDetails() { return details; }

    public static ApiException badRequest(String code, String message) {
        return new ValidationError(code, message);
    }

    public static ApiException badRequest(String code, String message, Object details) {
        return new ValidationError(code, message, details);
    }

    public static ApiException unauthorized(String message) {
        return new UnauthorizedError(message);
    }

    public static ApiException forbidden(String message) {
        return new AppError(HttpStatus.FORBIDDEN, "FORBIDDEN", message);
    }

    public static ApiException notFound(String message) {
        return new NotFoundError(message);
    }

    public static ApiException conflict(String code, String message) {
        return new AppError(HttpStatus.CONFLICT, code, message);
    }

    public static ApiException tooManyRequests(String message) {
        return new AppError(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMIT_EXCEEDED", message);
    }
}
