// Tokens of programs. Administrators make and revoke them; those who may see the audit log see the list. Every one of these
// needs a level that a token of a program cannot have, or only reads.
import type { FastifyInstance } from 'fastify';
import { body, pageQuery, type AppContext } from '../context.ts';
import { tokenInput } from '../domain/validation.ts';
import { HttpError } from '../http.ts';
import { needs } from '../security/access.ts';

export async function registerTokenRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { tokens } = ctx;

  app.get('/api/v1/tokens', needs('audit'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    return tokens.list(limit, cursor);
  });

  app.post('/api/v1/tokens', needs('admin'), async (req, reply) => {
    const input = body(tokenInput, req.body);
    // While nobody signs in, anyone could leave a token behind that goes on working when signing in begins.
    if (req.auth?.kind === 'open') throw new HttpError(409, 'setup_required');
    const made = ctx.record(
      req,
      'token.created',
      () => tokens.create(input),
      ({ program }) => ({ id: program.id, name: program.name, details: { role: program.role, days: input.days } }),
    );
    return reply.status(201).send({ ...made.program, token: made.token });
  });

  app.delete<{ Params: { id: string } }>('/api/v1/tokens/:id', needs('admin'), async (req, reply) => {
    const program = tokens.get(req.params.id);
    ctx.record(req, 'token.revoked', () => tokens.revoke(program.id), () => ({ id: program.id, name: program.name }));
    return reply.status(204).send();
  });
}
