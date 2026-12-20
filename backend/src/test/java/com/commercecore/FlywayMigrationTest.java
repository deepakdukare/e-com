package com.commercecore;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.test.context.ActiveProfiles;

import static org.junit.jupiter.api.Assertions.*;

/**
 * Verifies Flyway {@code V1__baseline_schema.sql} satisfies Hibernate {@code ddl-auto: validate}
 * on an empty database, and confirms the PostgreSQL-only RLS/GIN migration exists on the classpath.
 */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:flyway_validate;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1",
        "spring.flyway.enabled=true",
        "spring.flyway.locations=classpath:db/migration",
        "spring.jpa.hibernate.ddl-auto=validate",
        "app.seed-demo-data=false"
})
@ActiveProfiles("test")
class FlywayMigrationTest {

    @Autowired
    private Flyway flyway;

    @Test
    void flywayBaselineMigrationPassesHibernateValidate() {
        assertNotNull(flyway.info().current(), "Flyway V1 migration must be applied");
        assertEquals("1", flyway.info().current().getVersion().getVersion());
        assertTrue(new ClassPathResource("db/migration-postgresql/V2__rls_and_pg_indexes.sql").exists(),
                "PostgreSQL V2 RLS/GIN migration must be packaged on classpath");
    }
}
