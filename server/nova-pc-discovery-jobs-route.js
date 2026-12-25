import { createNOVAPCDiscoveryJobStore } from './nova-pc-discovery-jobs.js';
import { auditLog } from './jarvis/audit-log.js';

export function createNOVAPCDiscoveryJobsRouter(express, { store = createNOVAPCDiscoveryJobStore() } = {}) {
  const router = express.Router();

  const sendError = (res, error) => res.status(error.status || 500).json({
    error: error.status ? error.message : 'Discovery job request failed.'
  });

  router.post('/', async (req, res) => {
    try {
      const job = await store.create({
        actor: req.auth,
        targetOrigin: req.body?.targetOrigin,
        purpose: req.body?.purpose,
        scope: req.body?.scope
      });
      auditLog('PC_DISCOVERY_JOB_CREATED', 'read-only PC discovery job requested', {
        by: req.auth?.name, job: job.id, origin: job.targetOrigin
      });
      return res.status(201).json({ job });
    } catch (error) { return sendError(res, error); }
  });

  router.get('/', async (req, res) => {
    try { return res.json({ jobs: await store.list(req.auth) }); }
    catch (error) { return sendError(res, error); }
  });

  router.get('/:id', async (req, res) => {
    try { return res.json({ job: await store.get(req.params.id, req.auth) }); }
    catch (error) { return sendError(res, error); }
  });

  router.post('/:id/cancel', async (req, res) => {
    try {
      const job = await store.cancel(req.params.id, req.auth);
      auditLog('PC_DISCOVERY_JOB_CANCELLED', 'PC discovery job cancellation requested', {
        by: req.auth?.name, job: job.id
      });
      return res.json({ job });
    } catch (error) { return sendError(res, error); }
  });

  return router;
}
