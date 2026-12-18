package com.commercecore.exception;

import org.springframework.http.HttpStatus;

public class NotFoundError extends AppError {

    public NotFoundError(String message) {
        super(HttpStatus.NOT_FOUND, "NOT_FOUND", message);
    }
}
