/**
 * Stripe-live runs wait until `stripe listen` logged `[200] POST` for each completion event. When one is
 * missing, this says which event, what the listener recorded for it and which server line explains it (W454).
 */
export interface LogRow { at: number; line: string }
export interface ExpectedEvent { type: string; id: string }

const SERVER_ERROR = /Error processing|PAYMENT_DB_FAILURE|Processing failed|Payment processing failed|deadlock|serialization|\b500\b/i;
const SERVER_WINDOW_MS = 120_000;

export const isAcknowledged = (event: ExpectedEvent, listener: LogRow[]): boolean =>
  listener.some(row => row.line.includes('[200] POST') && row.line.includes(event.id));

export const unacknowledged = (events: ExpectedEvent[], listener: LogRow[]): ExpectedEvent[] =>
  events.filter(event => !isAcknowledged(event, listener));

function clean(line: string): string {
  return line.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]').replace(/(?:sk|pk|rk)_(?:test|live)_\w+|whsec_\w+/g, '[redacted]').slice(0, 240);
}

export function describeUnacknowledged(missing: ExpectedEvent[], listener: LogRow[], server: LogRow[]): string {
  const parts = missing.map(event => {
    const heard = listener.filter(row => row.line.includes(event.id));
    const received = server.filter(row => row.line.includes(event.id));
    const from = received[0]?.at;
    const errors = server.filter(row => SERVER_ERROR.test(row.line)
      && (from === undefined ? false : row.at >= from - 1000 && row.at <= from + SERVER_WINDOW_MS));
    return [
      `${event.type} ${event.id} not acknowledged with [200]`,
      `  listener: ${heard.length ? heard.map(row => clean(row.line)).join(' || ') : `no line mentions ${event.id}`}`,
      `  server: ${received.length ? received.map(row => clean(row.line)).join(' || ') : `no line mentions ${event.id}`}`,
      ...errors.slice(0, 3).map(row => `  server error line: ${clean(row.line)}`),
    ].join('\n');
  });
  return `${parts.join('\n')}\n  listener lines in total: ${listener.length}, server lines in total: ${server.length}`;
}
