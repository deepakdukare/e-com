package com.commercecore.infrastructure;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxyUtil;
import ch.qos.logback.core.LayoutBase;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Valid JSON-lines Logback layout for ELK Stack / Logstash structured log ingestion.
 */
public class JsonLogLayout extends LayoutBase<ILoggingEvent> {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    @Override
    public String doLayout(ILoggingEvent event) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("timestamp", Instant.ofEpochMilli(event.getTimeStamp()).toString());
        record.put("level", event.getLevel().toString());
        record.put("service", "ecommerce-inventory-platform");
        record.put("thread", event.getThreadName());
        record.put("logger", event.getLoggerName());
        String reqId = event.getMDCPropertyMap() != null
                ? event.getMDCPropertyMap().getOrDefault("requestId", "none")
                : "none";
        record.put("requestId", reqId);
        record.put("message", event.getFormattedMessage());
        if (event.getThrowableProxy() != null) {
            record.put("exception", ThrowableProxyUtil.asString(event.getThrowableProxy()));
        }
        try {
            return MAPPER.writeValueAsString(record) + "\n";
        } catch (Exception e) {
            return "{\"level\":\"ERROR\",\"message\":\"Log serialization failed\"}\n";
        }
    }
}
