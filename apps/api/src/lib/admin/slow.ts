const LIMIT = 500;
const since = new Date();
const byRoute = new Map<string, { route: string; count: number; total: number; max: number; last: Date; lastPath: string }>();
const recent: { route: string; path: string; ms: number; status: number; at: Date }[] = [];

export function record(method: string, route: string, url: string, ms: number, status: number): void {
  if (ms < LIMIT) return;
  const key = `${method} ${route}`;
  const path = url.split('?')[0];
  const row = byRoute.get(key) || { route: key, count: 0, total: 0, max: 0, last: new Date(), lastPath: path };
  row.count += 1;
  row.total += ms;
  row.max = Math.max(row.max, ms);
  row.last = new Date();
  row.lastPath = path;
  byRoute.set(key, row);
  if (byRoute.size > 300) byRoute.delete([...byRoute.values()].sort((a, b) => a.last.getTime() - b.last.getTime())[0].route);
  recent.unshift({ route: key, path, ms: Math.round(ms), status, at: new Date() });
  if (recent.length > 50) recent.length = 50;
}

export function report() {
  return {
    limit: LIMIT,
    since,
    routes: [...byRoute.values()].map((r) => ({ route: r.route, count: r.count, avg: Math.round(r.total / r.count), max: Math.round(r.max), last: r.last, path: r.lastPath }))
      .sort((a, b) => b.count * b.avg - a.count * a.avg),
    recent,
  };
}
