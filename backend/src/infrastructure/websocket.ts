import http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { DomainEvent, eventBus } from '../events/eventBus';
import { jwtKeyRing } from '../security/jwtKeyRing';
import { AuthPayload } from '../types/domain';

interface AuthenticatedClient {
  socket: WebSocket;
  user: AuthPayload;
}

class RealTimeGateway {
  private wss: WebSocketServer | null = null;
  private clients = new Set<AuthenticatedClient>();
  private unsubscribeBus: (() => void) | null = null;

  public attach(server: http.Server): void {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (socket, req) => {
      try {
        const url = new URL(req.url || '/ws', 'http://localhost');
        const token = url.searchParams.get('token');
        if (!token) {
          socket.close(1008, 'Authentication token required');
          return;
        }
        const user = jwtKeyRing.verify(token);
        const client: AuthenticatedClient = { socket, user };
        this.clients.add(client);

        socket.send(
          JSON.stringify({
            type: 'ws.connected',
            userId: user.sub,
            role: user.roles[0],
            vendorId: user.vendor_id,
            timestamp: new Date().toISOString(),
          })
        );

        socket.on('close', () => {
          this.clients.delete(client);
        });
      } catch {
        socket.close(1008, 'Invalid token');
      }
    });

    this.unsubscribeBus = eventBus.subscribe('*', (event) => {
      this.broadcastEvent(event);
    });
  }

  public broadcastEvent(event: DomainEvent): void {
    if (this.clients.size === 0) return;
    const message = JSON.stringify({ type: 'domain.event', event });

    for (const client of this.clients) {
      if (client.socket.readyState !== WebSocket.OPEN) continue;
      const isAdmin = client.user.roles.includes('ADMIN');
      const matchesVendor =
        !event.vendorId || client.user.vendor_id === event.vendorId;
      if (isAdmin || matchesVendor) {
        client.socket.send(message);
      }
    }
  }

  public getConnectedCount(): number {
    return this.clients.size;
  }

  public close(): void {
    if (this.unsubscribeBus) {
      this.unsubscribeBus();
      this.unsubscribeBus = null;
    }
    for (const client of this.clients) {
      client.socket.close();
    }
    this.clients.clear();
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
  }
}

export const realTimeGateway = new RealTimeGateway();
