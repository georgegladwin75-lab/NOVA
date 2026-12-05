export function createNOVADraftHistoryHandler({ listHistory }) {
  if (typeof listHistory !== 'function') {
    throw new TypeError('A draft history reader is required.');
  }

  return async function novaDraftHistoryHandler(req, res) {
    if (req.auth?.kind !== 'master') {
      return res.status(403).json({ error: 'Only the master device can view outbound action history.' });
    }

    const limit = req.query?.limit === undefined ? 100 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return res.status(400).json({ error: 'limit must be an integer from 1 to 200.' });
    }

    try {
      const events = await listHistory({ limit });
      return res.json({ events });
    } catch {
      return res.status(503).json({ error: 'Outbound action history is temporarily unavailable.' });
    }
  };
}
