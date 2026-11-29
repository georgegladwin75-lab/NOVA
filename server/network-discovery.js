import dgram from 'node:dgram';
import net from 'node:net';

export const NOVA_DISCOVERY_PORT = 45872;

export function parseDiscoveryRequest(message) {
  const value = Buffer.isBuffer(message) ? message.toString('utf8') : String(message || '');
  const match = /^NOVA_DISCOVER_V1:([a-f0-9]{32})$/i.exec(value.trim());
  return match ? match[1].toLowerCase() : null;
}

export function isPrivateIPv4(address) {
  if (net.isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127);
}

export function buildDiscoveryResponse(nonce, { name = 'NOVA server', httpsPort } = {}) {
  if (!/^[a-f0-9]{32}$/i.test(String(nonce || ''))) {
    throw new Error('Invalid discovery nonce.');
  }
  const port = Number(httpsPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('A valid HTTPS discovery port is required.');
  }
  const safeName = String(name || 'NOVA server')
    .replace(/[^\p{L}\p{N} ._-]/gu, '')
    .trim()
    .slice(0, 40) || 'NOVA server';
  return JSON.stringify({
    protocol: 'nova-discovery',
    version: 1,
    nonce: String(nonce).toLowerCase(),
    name: safeName,
    httpsPort: port,
    tlsRequired: true
  });
}

export function startNetworkDiscovery({
  httpsPort = process.env.NOVA_DISCOVERY_HTTPS_PORT,
  name = process.env.NOVA_DEVICE_NAME || 'NOVA server',
  enabled = true
} = {}) {
  if (!enabled) return () => {};
  const port = Number(httpsPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.log('[NOVA] Wi-Fi discovery disabled; configure NOVA_DISCOVERY_HTTPS_PORT behind a trusted HTTPS proxy.');
    return () => {};
  }

  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const recent = new Map();

  socket.on('message', (message, remote) => {
    const nonce = parseDiscoveryRequest(message);
    if (!nonce || !isPrivateIPv4(remote.address)) return;

    const now = Date.now();
    const last = recent.get(remote.address) || 0;
    if (now - last < 1500) return;
    recent.set(remote.address, now);

    if (recent.size > 128) {
      for (const [ip, time] of recent) {
        if (now - time > 30000) recent.delete(ip);
      }
    }

    let response;
    try {
      response = Buffer.from(buildDiscoveryResponse(nonce, { name, httpsPort: port }));
    } catch {
      return;
    }
    if (response.length > 512) return;
    socket.send(response, remote.port, remote.address, error => {
      if (error) console.warn('[NOVA] Discovery response failed:', error.message);
    });
  });

  socket.on('error', error => {
    console.warn('[NOVA] Wi-Fi discovery unavailable:', String(error.message || error).slice(0, 160));
  });

  socket.bind(NOVA_DISCOVERY_PORT, '0.0.0.0', () => {
    console.log(`[NOVA] Wi-Fi discovery listening on UDP ${NOVA_DISCOVERY_PORT}; HTTPS port ${port}`);
  });

  return () => {
    try { socket.close(); } catch {}
  };
}
