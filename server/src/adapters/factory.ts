import type { Endpoint } from '../domain/types.ts';
import { FixtureAdapter } from './fixture.ts';
import { RestAdapter } from './rest.ts';
import type { Transport } from './transport.ts';
import { AdapterError, type RetrievalAdapter } from './types.ts';

/** The adapter of an endpoint. Adding an adapter kind means adding a case here; see docs/adapters.md. */
export function createAdapter(endpoint: Endpoint, secret: string | null, transport: Transport): RetrievalAdapter {
  switch (endpoint.adapter) {
    case 'rest':
      return new RestAdapter(endpoint.settings, secret, transport);
    case 'fixture':
      if (!endpoint.settings.fixture) throw new AdapterError('template', 'The endpoint has no fixture document');
      return new FixtureAdapter(endpoint.settings.fixture);
    default:
      throw new AdapterError('template', `Unknown adapter ${String(endpoint.adapter)}`);
  }
}
