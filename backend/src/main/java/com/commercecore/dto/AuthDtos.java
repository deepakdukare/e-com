package com.commercecore.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class AuthDtos {

    private AuthDtos() {}

    public record LoginRequest(
            @NotBlank(message = "Email is required")
            @Email(message = "Email must be valid")
            String email,

            @NotBlank(message = "Password is required")
            String password,

            String mfaCode
    ) {}

    public record RegisterRequest(
            @NotBlank(message = "Name is required")
            @Size(max = 120, message = "Name must be at most 120 characters")
            String name,

            @NotBlank(message = "Email is required")
            @Email(message = "Email must be valid")
            String email,

            @NotBlank(message = "Password is required")
            @Size(min = 6, max = 128, message = "Password must be 6-128 characters")
            String password,

            String role,
            String vendorId
    ) {}

    public record RefreshRequest(String refreshToken) {}

    public record LogoutRequest(String refreshToken) {}

    public record UpdateProfileRequest(
            @NotBlank(message = "Name is required")
            @Size(max = 120, message = "Name must be at most 120 characters")
            String name
    ) {}

    public record MfaVerifyRequest(
            @NotBlank(message = "MFA code is required")
            String code
    ) {}

    public record ProvisionVendorUserRequest(
            @NotBlank(message = "Name is required")
            @Size(max = 120, message = "Name must be at most 120 characters")
            String name,

            @NotBlank(message = "Email is required")
            @Email(message = "Email must be valid")
            String email,

            @NotBlank(message = "Password is required")
            @Size(min = 8, max = 128, message = "Password must be 8-128 characters")
            String password,

            String role,
            List<String> assignedWarehouseIds
    ) {
        public Map<String, Object> toServiceMap() {
            Map<String, Object> map = new LinkedHashMap<>();
            map.put("name", name);
            map.put("email", email);
            map.put("password", password);
            if (role != null) map.put("role", role);
            if (assignedWarehouseIds != null) map.put("assignedWarehouseIds", assignedWarehouseIds);
            return map;
        }
    }
}
