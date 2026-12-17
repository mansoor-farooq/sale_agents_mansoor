import { Counter, Registry, collectDefaultMetrics } from 'prom-client';

/**
 * One registry for the whole API process. Module-level on purpose: the counters are
 * incremented from services whose constructors are built by hand in many specs, so
 * injecting a metrics service would change every one of those signatures.
 *
 * Labels stay low-cardinality (outcome, event). Never label by orgId or campaignId:
 * those are unbounded and belong in logs.
 */
export const registry = new Registry();

collectDefaultMetrics({ register: registry });

export const dispatchTotal = new Counter({
  name: 'infa_api_dispatch_total',
  help:
    'Campaign dispatches from the API to the agent, by outcome: ok, http_error, or unavailable ' +
    '(the call threw: agent unreachable, timeout, or an error while preparing the request).',
  labelNames: ['outcome'] as const,
  registers: [registry],
});

export const progressCallbacksTotal = new Counter({
  name: 'infa_api_progress_callbacks_total',
  help: 'Progress callbacks received from the agent, by event name.',
  labelNames: ['event'] as const,
  registers: [registry],
});

const KNOWN_PROGRESS_EVENTS = new Set([
  'campaign:progress',
  'campaign:completed',
  'campaign:failed',
  'dashboard:updated',
]);

/** Unknown names collapse to "other" so a misbehaving caller cannot create endless series. */
export function progressEventLabel(event: string | undefined): string {
  return event && KNOWN_PROGRESS_EVENTS.has(event) ? event : 'other';
}
