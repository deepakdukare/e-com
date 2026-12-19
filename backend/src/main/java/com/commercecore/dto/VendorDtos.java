package com.commercecore.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public final class VendorDtos {

    private VendorDtos() {}

    public record CreateCategoryRequest(
            @NotBlank(message = "name is required")
            @Size(max = 120, message = "name must be at most 120 characters")
            String name,

            @NotBlank(message = "slug is required")
            @Size(max = 120, message = "slug must be at most 120 characters")
            String slug,

            String parentId,

            @Size(max = 500, message = "description must be at most 500 characters")
            String description
    ) {}

    public record CreateVendorRequest(
            @NotBlank(message = "name is required")
            @Size(max = 150, message = "name must be at most 150 characters")
            String name,

            @NotBlank(message = "slug is required")
            @Size(max = 120, message = "slug must be at most 120 characters")
            String slug,

            @NotBlank(message = "email is required")
            @Email(message = "email must be valid")
            String email,

            Object settings
    ) {}

    public record CreateWarehouseRequest(
            @NotBlank(message = "name is required")
            @Size(max = 120, message = "name must be at most 120 characters")
            String name,

            @NotBlank(message = "code is required")
            @Size(max = 40, message = "code must be at most 40 characters")
            String code,

            @Size(max = 200, message = "location must be at most 200 characters")
            String location
    ) {}
}
