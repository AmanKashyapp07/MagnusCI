import http from 'k6/http';
import crypto from 'k6/crypto';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://127.0.0.1:5001';
const WEBHOOK_SECRET = __ENV.GITHUB_WEBHOOK_SECRET || 'magnus-local-webhook';

export const options = {
  stages: [
    { duration: '5s', target: Number(__ENV.VUS || 15) },
    { duration: '10s', target: Number(__ENV.VUS || 15) },
    { duration: '5s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<200'],
  },
};

export default function () {
  const deliveryId = `k6-${__VU}-${__ITER}-${Date.now()}`;
  const payload = JSON.stringify({
    ref: 'refs/heads/main',
    after: `k6-sha-${__VU}-${__ITER}`,
    repository: {
      name: 'magnus-ci-demo',
      owner: { login: 'demo' },
      clone_url: 'https://github.com/demo/magnus-ci-demo.git',
    },
  });
  const sig = 'sha256=' + crypto.hmac('sha256', WEBHOOK_SECRET, payload, 'hex');

  const res = http.post(`${BASE_URL}/api/webhooks/github`, payload, {
    headers: {
      'Content-Type': 'application/json',
      'X-GitHub-Event': 'push',
      'X-GitHub-Delivery': deliveryId,
      'X-Hub-Signature-256': sig,
    },
  });

  check(res, {
    'webhook accepted 202': (r) => r.status === 202,
  });

  sleep(0.2);
}
