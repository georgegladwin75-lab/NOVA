import assert from 'node:assert/strict';
import {
  buildDiscoveryResponse,
  isPrivateIPv4,
  parseDiscoveryRequest
} from '../server/network-discovery.js';

const nonce = '0123456789abcdef0123456789abcdef';
assert.equal(parseDiscoveryRequest(`NOVA_DISCOVER_V1:${nonce}`), nonce);
assert.equal(parseDiscoveryRequest('NOVA_DISCOVER_V1:invalid'), null);
assert.equal(parseDiscoveryRequest('OTHER_PROTOCOL:' + nonce), null);

assert.equal(isPrivateIPv4('192.168.1.20'), true);
assert.equal(isPrivateIPv4('10.0.0.5'), true);
assert.equal(isPrivateIPv4('172.20.0.4'), true);
assert.equal(isPrivateIPv4('169.254.1.4'), true);
assert.equal(isPrivateIPv4('100.64.1.2'), true, 'shared-address local networks are supported');
assert.equal(isPrivateIPv4('100.128.1.2'), false);
assert.equal(isPrivateIPv4('8.8.8.8'), false);
assert.equal(isPrivateIPv4('127.0.0.1'), false);
assert.equal(isPrivateIPv4('::1'), false);

const response = JSON.parse(buildDiscoveryResponse(nonce, {
  name: 'NOVA Phone',
  httpsPort: 8443
}));
assert.equal(response.protocol, 'nova-discovery');
assert.equal(response.version, 1);
assert.equal(response.nonce, nonce);
assert.equal(response.name, 'NOVA Phone');
assert.equal(response.httpsPort, 8443);
assert.equal(response.tlsRequired, true);
assert.equal(Object.hasOwn(response, 'token'), false, 'discovery must never reveal access tokens');
assert.throws(() => buildDiscoveryResponse(nonce, { httpsPort: 0 }), /HTTPS discovery port/);
assert.throws(() => buildDiscoveryResponse('bad', { httpsPort: 443 }), /nonce/);

console.log('All local network discovery tests passed.');
