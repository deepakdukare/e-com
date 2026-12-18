package com.commercecore.exception;

import org.springframework.http.HttpStatus;

public class ValidationError extends AppError {

    public ValidationError(String message) {
        super(HttpStatus.BAD_REQUEST, "VALIDATION_ERROR", message);
    }

    public ValidationError(String code, String message) {
        super(HttpStatus.BAD_REQUEST, code, message);
    }

    public ValidationError(String code, String message, Object details) {
        super(HttpStatus.BAD_REQUEST, code, message, details);
    }
}
