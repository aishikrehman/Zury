// Calls to Zury's API: JSON in and out, the form token on every change, errors as { status, error }.
import { shell } from './shell';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
}

export async function api<T = any>(url: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }), ...(method !== 'GET' && { 'x-csrf-token': shell.csrfToken || '' }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) throw new ApiError(res.status, (data && data.error) || res.statusText, data);
  return data as T;
}
