import assert from 'node:assert/strict';
import { getListenHost } from '../server/network-config.js';

assert.equal(getListenHost({}), '0.0.0.0', 'default must accept LAN and cloud ingress');
assert.equal(getListenHost({ NOVA_HOST: '' }), '0.0.0.0');
assert.equal(getListenHost({ NOVA_HOST: '127.0.0.1' }), '127.0.0.1', 'explicit host override is respected');
assert.equal(getListenHost({ NOVA_HOST: '192.168.1.20' }), '192.168.1.20');
assert.equal(getListenHost({ NOVA_HOST: '  ::  ' }), '::');
console.log('All network binding tests passed.');
