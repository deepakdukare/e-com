package com.commercecore.infrastructure;

import com.commercecore.events.DomainEventBus;
import com.commercecore.security.AuthPrincipal;
import com.commercecore.security.JwtKeyRing;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PostConstruct;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

@Component
public class WebSocketGateway extends TextWebSocketHandler {

    private final JwtKeyRing jwtKeyRing;
    private final DomainEventBus eventBus;
    private final ObjectMapper objectMapper;
    private final Set<ClientEntry> clients = ConcurrentHashMap.newKeySet();

    private record ClientEntry(WebSocketSession session, AuthPrincipal principal) {}

    public WebSocketGateway(JwtKeyRing jwtKeyRing, DomainEventBus eventBus, ObjectMapper objectMapper) {
        this.jwtKeyRing = jwtKeyRing;
        this.eventBus = eventBus;
        this.objectMapper = objectMapper;
    }

    @PostConstruct
    public void init() {
        eventBus.subscribe(this::broadcastEvent);
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) throws Exception {
        String token = extractToken(session.getUri());
        if (token == null) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("Missing token"));
            return;
        }
        AuthPrincipal principal;
        try {
            principal = jwtKeyRing.verifyAccessToken(token);
        } catch (Exception e) {
            session.close(CloseStatus.POLICY_VIOLATION.withReason("Invalid token"));
            return;
        }

        ClientEntry entry = new ClientEntry(session, principal);
        clients.add(entry);
        String hello = objectMapper.writeValueAsString(Map.of(
                "type", "ws.connected",
                "user", Map.of("sub", principal.sub(), "role", principal.role(),
                        "vendorId", principal.vendorId() != null ? principal.vendorId() : ""),
                "timestamp", Instant.now().toString()
        ));
        session.sendMessage(new TextMessage(hello));
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        clients.removeIf(c -> c.session().getId().equals(session.getId()));
    }

    private void broadcastEvent(DomainEventBus.DomainEvent event) {
        String json;
        try {
            json = objectMapper.writeValueAsString(Map.of("type", "domain.event", "event", event));
        } catch (Exception e) {
            return;
        }
        TextMessage msg = new TextMessage(json);
        for (ClientEntry entry : clients) {
            if (!entry.session().isOpen()) {
                clients.remove(entry);
                continue;
            }
            AuthPrincipal p = entry.principal();
            boolean allowed;
            if (p.isAdmin()) {
                allowed = true;
            } else if (p.isCustomer()) {
                Object customerId = event.payload() != null ? event.payload().get("customerId") : null;
                allowed = p.sub().equals(customerId);
            } else {
                allowed = event.vendorId() != null && event.vendorId().equals(p.vendorId());
            }
            if (!allowed) continue;
            try {
                synchronized (entry.session()) {
                    entry.session().sendMessage(msg);
                }
            } catch (Exception ignored) {
                clients.remove(entry);
            }
        }
    }

    public int getConnectedClientCount() {
        return (int) clients.stream().filter(c -> c.session().isOpen()).count();
    }

    private String extractToken(URI uri) {
        if (uri == null || uri.getQuery() == null) return null;
        for (String param : uri.getQuery().split("&")) {
            int idx = param.indexOf('=');
            if (idx > 0 && "token".equals(param.substring(0, idx))) {
                return URLDecoder.decode(param.substring(idx + 1), StandardCharsets.UTF_8);
            }
        }
        return null;
    }
}
