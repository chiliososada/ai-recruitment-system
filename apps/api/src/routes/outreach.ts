import type { FastifyInstance } from 'fastify';
import {
  CreateOutreachCampaignSchema,
  CreateOutreachContactSchema,
  ImportOutreachContactsSchema,
  OutreachDraftSchema,
  PreviewOutreachSchema,
  UnsubscribeSchema,
  UpdateOutreachContactSchema,
} from '@ars/shared';
import type { Deps } from '../deps.js';
import { parseOrThrow } from '../errors.js';
import { requireRole } from '../http/context.js';
import {
  cancelCampaign,
  createCampaign,
  createContact,
  deleteContact,
  getCampaign,
  getOutreachStatus,
  importContacts,
  listCampaigns,
  listContacts,
  previewMail,
  recordInviteVisit,
  sendTestMail,
  unsubscribe,
  updateContact,
} from '../services/outreach.js';

type IdParams = { Params: { id: string } };

/**
 * Partner outreach. `/admin/outreach/*` is the operator back office (admin role only);
 * `/outreach/*` are the public endpoints the mail links lead to.
 */
export function registerOutreachRoutes(app: FastifyInstance, deps: Deps): void {
  const test = deps.config.NODE_ENV === 'test';
  const sendLimit = { rateLimit: { max: test ? 100000 : 10, timeWindow: '1 minute' } };
  const publicLimit = { rateLimit: { max: test ? 100000 : 30, timeWindow: '1 minute' } };
  const admin = (req: Parameters<typeof requireRole>[0]) => requireRole(req, 'admin');

  app.get('/admin/outreach/status', async (req) => {
    admin(req);
    return getOutreachStatus(deps);
  });

  // Contacts
  app.get('/admin/outreach/contacts', async (req) => {
    admin(req);
    return listContacts(deps);
  });
  app.post('/admin/outreach/contacts', async (req, reply) => {
    const principal = admin(req);
    const contact = await createContact(
      deps,
      principal,
      parseOrThrow(CreateOutreachContactSchema, req.body),
    );
    return reply.code(201).send(contact);
  });
  app.patch<IdParams>('/admin/outreach/contacts/:id', async (req) => {
    admin(req);
    return updateContact(deps, req.params.id, parseOrThrow(UpdateOutreachContactSchema, req.body));
  });
  app.delete<IdParams>('/admin/outreach/contacts/:id', async (req, reply) => {
    admin(req);
    await deleteContact(deps, req.params.id);
    return reply.code(204).send();
  });
  app.post('/admin/outreach/contacts/import', async (req) => {
    const principal = admin(req);
    return importContacts(deps, principal, parseOrThrow(ImportOutreachContactsSchema, req.body));
  });

  // Compose
  app.post('/admin/outreach/preview', async (req) => {
    admin(req);
    return previewMail(deps, parseOrThrow(PreviewOutreachSchema, req.body));
  });
  app.post('/admin/outreach/test', { config: sendLimit }, async (req) => {
    const principal = admin(req);
    return sendTestMail(deps, principal, parseOrThrow(OutreachDraftSchema, req.body));
  });

  // Campaigns
  app.get('/admin/outreach/campaigns', async (req) => {
    admin(req);
    return listCampaigns(deps);
  });
  app.post('/admin/outreach/campaigns', { config: sendLimit }, async (req, reply) => {
    const principal = admin(req);
    const campaign = await createCampaign(
      deps,
      principal,
      parseOrThrow(CreateOutreachCampaignSchema, req.body),
    );
    return reply.code(201).send(campaign);
  });
  app.get<IdParams>('/admin/outreach/campaigns/:id', async (req) => {
    admin(req);
    return getCampaign(deps, req.params.id);
  });
  app.post<IdParams>('/admin/outreach/campaigns/:id/cancel', async (req) => {
    admin(req);
    return cancelCampaign(deps, req.params.id);
  });

  // Public: the registration page was opened from a mail link.
  app.post<{ Params: { token: string } }>(
    '/outreach/invites/:token/visit',
    { config: publicLimit },
    async (req, reply) => {
      const inviteToken = req.params.token.slice(0, 100);
      await recordInviteVisit(deps, inviteToken);
      return reply.code(204).send();
    },
  );

  // Public: opt-out from the unsubscribe page.
  app.post('/outreach/unsubscribe', { config: publicLimit }, async (req) => {
    const { token } = parseOrThrow(UnsubscribeSchema, req.body);
    await unsubscribe(deps, token);
    return { ok: true };
  });

  // Public: RFC 8058 one-click opt-out, POSTed by mail clients (form-encoded body).
  void app.register(async (scope) => {
    scope.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => done(null, body),
    );
    scope.post<{ Params: { token: string } }>(
      '/outreach/unsubscribe/:token',
      { config: publicLimit },
      async (req, reply) => {
        const { token } = parseOrThrow(UnsubscribeSchema, { token: req.params.token });
        await unsubscribe(deps, token);
        return reply.type('text/plain; charset=utf-8').send('配信を停止しました。');
      },
    );
  });
}
