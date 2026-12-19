package com.commercecore.config;

import com.commercecore.security.TenantContext;
import com.zaxxer.hikari.HikariDataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.context.EnvironmentAware;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import javax.sql.DataSource;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 1. Binds PostgreSQL session parameter `app.current_tenant_id` on every acquired JDBC connection
 *    so PostgreSQL Row-Level Security (RLS) policies in db/rls.sql are actively enforced per request.
 * 2. Routes `@Transactional(readOnly = true)` queries (such as Analytics & BI reads) to a dedicated
 *    read-replica pool when `READ_REPLICA_URL` is configured.
 */
@Configuration
public class RlsDataSourceConfig implements BeanPostProcessor, EnvironmentAware {

    private static final Logger log = LoggerFactory.getLogger(RlsDataSourceConfig.class);

    private Environment environment;
    private volatile DataSource readReplicaDataSource;
    private final AtomicBoolean replicaInitialized = new AtomicBoolean(false);

    @Override
    public void setEnvironment(Environment environment) {
        this.environment = environment;
    }

    @Override
    public Object postProcessAfterInitialization(Object bean, String beanName) throws BeansException {
        if (!(bean instanceof DataSource target)) {
            return bean;
        }
        AtomicBoolean checkedDialect = new AtomicBoolean(false);
        AtomicBoolean isPostgres = new AtomicBoolean(false);

        return Proxy.newProxyInstance(
                DataSource.class.getClassLoader(),
                new Class<?>[]{DataSource.class},
                (proxy, method, args) -> {
                    DataSource delegate = selectDelegate(target, method.getName());
                    Object result = method.invoke(delegate, args);
                    if ("getConnection".equals(method.getName()) && result instanceof Connection conn) {
                        if (!checkedDialect.get()) {
                            try {
                                String dbName = conn.getMetaData().getDatabaseProductName();
                                isPostgres.set(dbName != null && dbName.toLowerCase().contains("postgresql"));
                            } catch (SQLException ignored) {
                            } finally {
                                checkedDialect.set(true);
                            }
                        }
                        if (isPostgres.get()) {
                            String tenantId = TenantContext.getTenantIdOrPlatform();
                            bindTenantOnConnection(conn, tenantId);
                            return wrapConnectionForReset(conn);
                        }
                    }
                    return result;
                }
        );
    }

    private DataSource selectDelegate(DataSource primary, String methodName) {
        if (!"getConnection".equals(methodName) || !TransactionSynchronizationManager.isCurrentTransactionReadOnly()) {
            return primary;
        }
        DataSource replica = getOrInitReplica();
        return replica != null ? replica : primary;
    }

    private DataSource getOrInitReplica() {
        if (replicaInitialized.get()) {
            return readReplicaDataSource;
        }
        synchronized (this) {
            if (replicaInitialized.get()) {
                return readReplicaDataSource;
            }
            if (environment != null) {
                String replicaUrl = environment.getProperty("READ_REPLICA_URL", "");
                if (!replicaUrl.isBlank()) {
                    HikariDataSource ds = new HikariDataSource();
                    ds.setJdbcUrl(replicaUrl.trim());
                    ds.setUsername(environment.getProperty("PGUSER", "postgres"));
                    ds.setPassword(environment.getProperty("PGPASSWORD", "postgres"));
                    ds.setDriverClassName(environment.getProperty("spring.datasource.driver-class-name", "org.postgresql.Driver"));
                    ds.setMinimumIdle(20);
                    ds.setMaximumPoolSize(100);
                    ds.setReadOnly(true);
                    this.readReplicaDataSource = ds;
                    log.info("Configured dedicated read-replica Hikari pool for readOnly transactions");
                }
            }
            replicaInitialized.set(true);
            return readReplicaDataSource;
        }
    }

    static void bindTenantOnConnection(Connection conn, String tenantId) {
        try (PreparedStatement ps = conn.prepareStatement("SELECT set_config('app.current_tenant_id', ?, false)")) {
            ps.setString(1, tenantId != null ? tenantId : TenantContext.PLATFORM_TENANT);
            ps.execute();
        } catch (SQLException e) {
            log.warn("Failed to bind PostgreSQL RLS app.current_tenant_id={}: {}", tenantId, e.getMessage());
        }
    }

    private Connection wrapConnectionForReset(Connection target) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[]{Connection.class},
                (proxy, method, args) -> {
                    if ("close".equals(method.getName())) {
                        bindTenantOnConnection(target, "");
                    }
                    return method.invoke(target, args);
                }
        );
    }
}
