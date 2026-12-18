package com.commercecore.exception;

import org.springframework.http.HttpStatus;

public class UnauthorizedError extends AppError {

    public UnauthorizedError(String message) {
        super(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", message);
    }
}
