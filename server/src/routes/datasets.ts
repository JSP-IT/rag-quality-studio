import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { attachment, body, ifMatch, pageQuery, reportLanguage, slug, withEtag, type AppContext } from '../context.ts';
import { datasetInput, questionInput } from '../domain/validation.ts';
import { datasetDocument, importDatasetDocument, questionsCsv, questionsFromCsv } from '../services/transfer.ts';

const BIG_BODY = { bodyLimit: 20 * 1024 * 1024 };
type Params = { id: string };

export async function registerDatasetRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { store } = ctx;

  app.get('/api/v1/datasets', async (req) => {
    const { limit, cursor } = pageQuery(req);
    return store.listDatasets(limit, cursor);
  });

  app.post('/api/v1/datasets', async (req, reply) => {
    const dataset = store.createDataset(body(datasetInput, req.body));
    reply.status(201);
    return withEtag(reply, dataset);
  });

  app.post('/api/v1/datasets/import', BIG_BODY, async (req, reply) => {
    const dataset = importDatasetDocument(store, req.body);
    reply.status(201);
    return withEtag(reply, dataset);
  });

  app.get<{ Params: Params }>('/api/v1/datasets/:id', async (req, reply) => withEtag(reply, store.requireDataset(req.params.id)));

  app.put<{ Params: Params }>('/api/v1/datasets/:id', async (req, reply) =>
    withEtag(reply, store.updateDataset(req.params.id, body(datasetInput, req.body), ifMatch(req))),
  );

  app.delete<{ Params: Params }>('/api/v1/datasets/:id', async (req, reply) => {
    store.deleteDataset(req.params.id, ifMatch(req));
    return reply.status(204).send();
  });

  app.get<{ Params: Params }>('/api/v1/datasets/:id/export', async (req, reply) => {
    const dataset = store.requireDataset(req.params.id);
    const format = (req.query as Record<string, string | undefined>).format ?? 'json';
    const name = `dataset-${slug(dataset.name)}`;
    if (format === 'csv') {
      attachment(reply, `${name}.csv`, 'text/csv; charset=utf-8');
      return questionsCsv(store, dataset.id, reportLanguage(req));
    }
    attachment(reply, `${name}.json`, 'application/json; charset=utf-8');
    return JSON.stringify(datasetDocument(store, dataset, ctx.appVersion), null, 2);
  });

  app.get<{ Params: Params }>('/api/v1/datasets/:id/questions', async (req) => {
    store.requireDataset(req.params.id);
    const { limit, cursor } = pageQuery(req);
    return store.listQuestions(req.params.id, limit, cursor);
  });

  app.post<{ Params: Params }>('/api/v1/datasets/:id/questions', async (req, reply) => {
    const question = store.createQuestion(req.params.id, body(questionInput, req.body));
    reply.status(201);
    return withEtag(reply, question);
  });

  app.post<{ Params: Params }>('/api/v1/datasets/:id/questions/import', BIG_BODY, async (req, reply) => {
    store.requireDataset(req.params.id);
    const { csv } = body(z.object({ csv: z.string().min(1).max(10 * 1024 * 1024) }), req.body);
    const created = store.importQuestions(req.params.id, questionsFromCsv(csv));
    reply.status(201);
    return { imported: created.length };
  });

  app.get<{ Params: Params }>('/api/v1/questions/:id', async (req, reply) => withEtag(reply, store.requireQuestion(req.params.id)));

  app.put<{ Params: Params }>('/api/v1/questions/:id', async (req, reply) =>
    withEtag(reply, store.updateQuestion(req.params.id, body(questionInput, req.body), ifMatch(req))),
  );

  app.delete<{ Params: Params }>('/api/v1/questions/:id', async (req, reply) => {
    store.deleteQuestion(req.params.id, ifMatch(req));
    return reply.status(204).send();
  });
}
