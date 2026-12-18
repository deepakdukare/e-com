package com.commercecore.exception;

import org.springframework.http.HttpStatus;

public class AppError extends ApiException {

    public AppError(HttpStatus status, String code, String message) {
        super(status, code, message);
    }

    public AppError(HttpStatus status, String code, String message, Object details) {
        super(status, code, message, details);
    }
}
