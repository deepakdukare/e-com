package com.commercecore.infrastructure;

import com.commercecore.config.AppProperties;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Lightweight dependency-free Redis RESP2 TCP client supporting distributed caching
 * and atomic sliding-window rate limiting across horizontal API pods when REDIS_HOST is configured.
 */
@Component
public class RedisRespClient {

    private static final Logger log = LoggerFactory.getLogger(RedisRespClient.class);
    private static final int TIMEOUT_MS = 1500;

    private final AppProperties props;
    private volatile boolean reachable = false;

    public RedisRespClient(AppProperties props) {
        this.props = props;
    }

    @PostConstruct
    public void probe() {
        if (!isConfigured()) {
            this.reachable = false;
            return;
        }
        try {
            Object pong = execute("PING");
            this.reachable = "PONG".equalsIgnoreCase(String.valueOf(pong));
            if (this.reachable) {
                log.info("Connected to Redis 7 at {}:{}", props.getRedisHost(), props.getRedisPort());
            }
        } catch (Exception e) {
            this.reachable = false;
            log.warn("Redis configured at {}:{} but unreachable ({}); falling back to in-memory mode",
                    props.getRedisHost(), props.getRedisPort(), e.getMessage());
        }
    }

    public boolean isConfigured() {
        return props.getRedisHost() != null && !props.getRedisHost().isBlank();
    }

    public boolean isActive() {
        return isConfigured() && reachable;
    }

    public Optional<String> get(String key) {
        if (!isActive()) return Optional.empty();
        try {
            Object res = execute("GET", key);
            return res instanceof String s ? Optional.of(s) : Optional.empty();
        } catch (Exception e) {
            return Optional.empty();
        }
    }

    public void setEx(String key, long ttlSeconds, String value) {
        if (!isActive()) return;
        try {
            execute("SETEX", key, String.valueOf(Math.max(1L, ttlSeconds)), value);
        } catch (Exception ignored) {
        }
    }

    @SuppressWarnings("unchecked")
    public void deleteByPrefix(String prefix) {
        if (!isActive()) return;
        try {
            String cursor = "0";
            do {
                Object scanRes = execute("SCAN", cursor, "MATCH", prefix + "*", "COUNT", "200");
                if (!(scanRes instanceof List<?> outer) || outer.size() < 2) break;
                cursor = String.valueOf(outer.get(0));
                if (outer.get(1) instanceof List<?> keys && !keys.isEmpty()) {
                    List<String> delArgs = new ArrayList<>(keys.size() + 1);
                    delArgs.add("DEL");
                    for (Object k : keys) delArgs.add(String.valueOf(k));
                    execute(delArgs.toArray(String[]::new));
                }
            } while (!"0".equals(cursor));
        } catch (Exception ignored) {
        }
    }

    public Optional<Integer> incrementWindow(String key, int windowSeconds) {
        if (!isActive()) return Optional.empty();
        try {
            Object val = execute("INCR", key);
            if (val instanceof Long count) {
                if (count == 1L) {
                    execute("EXPIRE", key, String.valueOf(Math.max(1, windowSeconds)));
                }
                return Optional.of(count.intValue());
            }
        } catch (Exception ignored) {
        }
        return Optional.empty();
    }

    private Object execute(String... args) throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(props.getRedisHost().trim(), props.getRedisPort()), TIMEOUT_MS);
            socket.setSoTimeout(TIMEOUT_MS);
            OutputStream out = socket.getOutputStream();
            BufferedInputStream in = new BufferedInputStream(socket.getInputStream());

            if (props.getRedisPassword() != null && !props.getRedisPassword().isBlank()) {
                writeCommand(out, "AUTH", props.getRedisPassword());
                readReply(in);
            }
            writeCommand(out, args);
            return readReply(in);
        }
    }

    static byte[] encodeCommand(String... args) {
        StringBuilder sb = new StringBuilder();
        sb.append('*').append(args.length).append("\r\n");
        for (String arg : args) {
            byte[] bytes = arg.getBytes(StandardCharsets.UTF_8);
            sb.append('$').append(bytes.length).append("\r\n").append(arg).append("\r\n");
        }
        return sb.toString().getBytes(StandardCharsets.UTF_8);
    }

    private void writeCommand(OutputStream out, String... args) throws IOException {
        out.write(encodeCommand(args));
        out.flush();
    }

    private Object readReply(InputStream in) throws IOException {
        int b = in.read();
        if (b == -1) throw new IOException("Unexpected EOF from Redis");
        return switch (b) {
            case '+' -> readLine(in);
            case '-' -> throw new IOException("Redis error: " + readLine(in));
            case ':' -> Long.parseLong(readLine(in));
            case '$' -> {
                int len = Integer.parseInt(readLine(in));
                if (len < 0) yield null;
                byte[] buf = in.readNBytes(len);
                in.readNBytes(2); // CRLF
                yield new String(buf, StandardCharsets.UTF_8);
            }
            case '*' -> {
                int count = Integer.parseInt(readLine(in));
                if (count < 0) yield null;
                List<Object> list = new ArrayList<>(count);
                for (int i = 0; i < count; i++) {
                    list.add(readReply(in));
                }
                yield list;
            }
            default -> throw new IOException("Unsupported RESP type byte: " + (char) b);
        };
    }

    private String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        int prev = -1;
        int cur;
        while ((cur = in.read()) != -1) {
            if (prev == '\r' && cur == '\n') {
                byte[] arr = baos.toByteArray();
                return new String(arr, 0, Math.max(0, arr.length - 1), StandardCharsets.UTF_8);
            }
            baos.write(cur);
            prev = cur;
        }
        throw new IOException("Incomplete RESP line");
    }
}
