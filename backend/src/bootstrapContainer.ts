import { container } from './container';
import { analyticsRepository } from './repositories/analyticsRepository';
import { auditLogRepository } from './repositories/auditLogRepository';
import { inventoryRepository } from './repositories/inventoryRepository';
import { orderRepository } from './repositories/orderRepository';
import { productRepository } from './repositories/productRepository';
import { userRepository } from './repositories/userRepository';
import { vendorRepository } from './repositories/vendorRepository';
import { AnalyticsService, analyticsService } from './services/analyticsService';
import { AuthService, authService } from './services/authService';
import { inventoryService } from './services/inventoryService';
import { orderService } from './services/orderService';
import { productService } from './services/productService';

export const TOKENS = {
  VendorRepository: 'VendorRepository',
  UserRepository: 'UserRepository',
  ProductRepository: 'ProductRepository',
  InventoryRepository: 'InventoryRepository',
  OrderRepository: 'OrderRepository',
  AnalyticsRepository: 'AnalyticsRepository',
  AuditLogRepository: 'AuditLogRepository',
  AuthService: 'AuthService',
  ProductService: 'ProductService',
  InventoryService: 'InventoryService',
  OrderService: 'OrderService',
  AnalyticsService: 'AnalyticsService',
} as const;

let bootstrapped = false;

export function bootstrapContainer(): void {
  if (bootstrapped) return;
  bootstrapped = true;

  container.register(TOKENS.VendorRepository, vendorRepository);
  container.register(TOKENS.UserRepository, userRepository);
  container.register(TOKENS.ProductRepository, productRepository);
  container.register(TOKENS.InventoryRepository, inventoryRepository);
  container.register(TOKENS.OrderRepository, orderRepository);
  container.register(TOKENS.AnalyticsRepository, analyticsRepository);
  container.register(TOKENS.AuditLogRepository, auditLogRepository);

  container.register(
    TOKENS.AuthService,
    authService || new AuthService(userRepository, vendorRepository, auditLogRepository)
  );
  container.register(TOKENS.ProductService, productService);
  container.register(TOKENS.InventoryService, inventoryService);
  container.register(TOKENS.OrderService, orderService);
  container.register(
    TOKENS.AnalyticsService,
    analyticsService || new AnalyticsService(analyticsRepository, inventoryRepository)
  );
}
