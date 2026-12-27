import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { attachment, body, type AppContext } from '../context.ts';
import { actorOf, needs } from '../security/access.ts';
import { loadDemo } from '../services/demo.ts';
import { exportInstallation, importInstallation } from '../services/transfer.ts';

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store, runner, audit } = ctx;

  /** Creates the demo: a dataset, two fixture endpoints and a finished baseline and candidate run. */
  app.post('/api/v1/demo', needs('admin', { config: { rateLimit: { max: 10, timeWindow: 60_000 } } }), async (req, reply) => {
    const { language } = body(z.object({ language: z.enum(['en', 'fi']).default('en') }), req.body);
    const created = await loadDemo(store, runner, language);
    audit.write(actorOf(req), 'demo.loaded', { id: created.datasetId });
    reply.status(201);
    return created;
  });

  /** Removes every demo record. */
  app.delete('/api/v1/demo', needs('admin'), async (req) => ctx.record(req, 'demo.removed', () => store.deleteDemo(), () => ({})));

  app.get('/api/v1/export', needs('admin'), async (req, reply) => {
    if (req.method !== 'HEAD') audit.write(actorOf(req), 'installation.exported');
    attachment(reply, `rag-quality-studio-export-${store.now().slice(0, 10)}.json`, 'application/json; charset=utf-8');
    return JSON.stringify(exportInstallation(store, ctx.appVersion), null, 2);
  });

  app.post('/api/v1/import', needs('admin', { bodyLimit: 100 * 1024 * 1024 }), async (req) => ({
    imported: ctx.record(req, 'installation.imported', () => importInstallation(store, req.body), (counts) => ({ details: counts })),
  }));
}
