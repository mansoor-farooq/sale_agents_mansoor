// Unauthenticated baseline for the local API: /api/health (hits Postgres) and
// /api/metrics. No credentials are used. Run: k6 run -e BASE=http://localhost:5001 api-baseline.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE || 'http://localhost:5001';
const VUS = Number(__ENV.VUS || 10);
const DURATION = __ENV.DURATION || '60s';

export const options = {
  scenarios: {
    steady: { executor: 'constant-vus', vus: VUS, duration: DURATION },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export default function () {
  const h = http.get(`${BASE}/api/health`, { tags: { name: 'health' } });
  check(h, { 'health 200': (r) => r.status === 200, 'has request id': (r) => !!r.headers['X-Request-Id'] });
  if (Math.random() < 0.1) {
    const m = http.get(`${BASE}/api/metrics`, { tags: { name: 'metrics' } });
    check(m, { 'metrics 200': (r) => r.status === 200 });
  }
  sleep(0.1);
}
