// Network binding for local-network and hosted NOVA deployments.
// The backend must listen on all interfaces; authentication remains enforced by /api middleware.
export function getListenHost(env = process.env) {
  const configured = String(env.NOVA_HOST || '').trim();
  return configured || '0.0.0.0';
}
