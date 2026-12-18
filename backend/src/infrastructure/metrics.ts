import { NextFunction, Request, Response } from 'express';

interface RouteStats {
  count: number;
  errors: number;
  latenciesMs: number[];
}

class MetricsRegistry {
  private routes = new Map<string, RouteStats>();
  private counters = new Map<string, number>();

  public recordHttp(method: string, route: string, statusCode: number, durationMs: number) {
    const key = `${method} ${route}`;
    let stats = this.routes.get(key);
    if (!stats) {
      stats = { count: 0, errors: 0, latenciesMs: [] };
      this.routes.set(key, stats);
    }
    stats.count += 1;
    if (statusCode >= 400) stats.errors += 1;
    stats.latenciesMs.push(durationMs);
    if (stats.latenciesMs.length > 500) {
      stats.latenciesMs.shift();
    }
  }

  public incCounter(name: string, by = 1) {
    this.counters.set(name, (this.counters.get(name) || 0) + by);
  }

  private percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
    return Number(sorted[idx].toFixed(2));
  }

  public getSummary() {
    const routeMetrics: Array<{
      route: string;
      count: number;
      errors: number;
      p50Ms: number;
      p95Ms: number;
      p99Ms: number;
    }> = [];

    for (const [route, stats] of this.routes.entries()) {
      const sorted = [...stats.latenciesMs].sort((a, b) => a - b);
      routeMetrics.push({
        route,
        count: stats.count,
        errors: stats.errors,
        p50Ms: this.percentile(sorted, 50),
        p95Ms: this.percentile(sorted, 95),
        p99Ms: this.percentile(sorted, 99),
      });
    }

    return {
      uptimeSeconds: Math.round(process.uptime()),
      memoryMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
      businessCounters: Object.fromEntries(this.counters.entries()),
      routes: routeMetrics,
    };
  }

  public toPrometheusText(): string {
    const lines: string[] = [
      '# HELP platform_uptime_seconds Process uptime in seconds',
      '# TYPE platform_uptime_seconds gauge',
      `platform_uptime_seconds ${Math.round(process.uptime())}`,
      '# HELP http_requests_total Total HTTP requests by route',
      '# TYPE http_requests_total counter',
    ];

    for (const [route, stats] of this.routes.entries()) {
      lines.push(`http_requests_total{route="${route}"} ${stats.count}`);
      lines.push(`http_request_errors_total{route="${route}"} ${stats.errors}`);
    }

    for (const [name, value] of this.counters.entries()) {
      lines.push(`# TYPE ${name} counter`);
      lines.push(`${name} ${value}`);
    }

    return lines.join('\n') + '\n';
  }
}

export const metrics = new MetricsRegistry();

export function requestTelemetry(req: Request, res: Response, next: NextFunction): void {
  const start = performance.now();
  res.on('finish', () => {
    const durationMs = performance.now() - start;
    const normalizedPath = req.route?.path
      ? `${req.baseUrl}${req.route.path}`
      : req.path;
    metrics.recordHttp(req.method, normalizedPath, res.statusCode, durationMs);
  });
  next();
}
