// Authenticated read baseline (GET only). Credentials come from -e K6_EMAIL / -e K6_PASSWORD
// (see results/k6-account.env, gitignored). One login in setup(); VUs reuse the bearer token.
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE || 'http://localhost:5001';
const PATHS = ['auth/me', 'leads', 'companies', 'icps', 'decision-makers'];

export const options = {
  scenarios: { steady: { executor: 'constant-vus', vus: Number(__ENV.VUS || 10), duration: __ENV.DURATION || '60s' } },
  thresholds: { http_req_failed: ['rate<0.01'], http_req_duration: ['p(95)<800'] },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
  const res = http.post(`${BASE}/api/auth/login`, JSON.stringify({ email: __ENV.K6_EMAIL, password: __ENV.K6_PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return { token: res.json('accessToken') };
}

export default function (data) {
  const params = { headers: { Authorization: `Bearer ${data.token}` } };
  for (const p of PATHS) {
    const r = http.get(`${BASE}/api/${p}`, { ...params, tags: { name: p } });
    check(r, { [`${p} 200`]: (x) => x.status === 200 });
  }
  sleep(0.1);
}
