package com.commercecore.domain;

import jakarta.persistence.*;
import java.time.Instant;

@Entity
@Table(name = "archived_records", indexes = {
    @Index(name = "idx_archived_source", columnList = "source_table,archived_at")
})
public class ArchivedRecord {
    @Id
    private String id;

    @Column(name = "source_table", nullable = false)
    private String sourceTable;

    @Column(name = "source_id", nullable = false)
    private String sourceId;

    @Column(name = "tenant_id", nullable = false)
    private String tenantId;

    @Column(columnDefinition = "TEXT", nullable = false)
    private String payload;

    @Column(name = "archived_at", nullable = false)
    private Instant archivedAt = Instant.now();

    public String getId() { return id; }
    public void setId(String id) { this.id = id; }
    public String getSourceTable() { return sourceTable; }
    public void setSourceTable(String sourceTable) { this.sourceTable = sourceTable; }
    public String getSourceId() { return sourceId; }
    public void setSourceId(String sourceId) { this.sourceId = sourceId; }
    public String getTenantId() { return tenantId; }
    public void setTenantId(String tenantId) { this.tenantId = tenantId; }
    public String getPayload() { return payload; }
    public void setPayload(String payload) { this.payload = payload; }
    public Instant getArchivedAt() { return archivedAt; }
    public void setArchivedAt(Instant archivedAt) { this.archivedAt = archivedAt; }
}
