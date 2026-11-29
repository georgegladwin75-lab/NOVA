import assert from 'node:assert/strict';
import { assertApprovalOwner } from '../server/jarvis/approval-ownership.js';

const record = { ownerId: 'paired-android-1' };
assert.equal(assertApprovalOwner(record, 'paired-android-1'), true);
assert.throws(() => assertApprovalOwner(record, 'another-device'), error => error.status === 403);
assert.throws(() => assertApprovalOwner(record, ''), error => error.status === 403);
assert.throws(() => assertApprovalOwner(null, 'paired-android-1'), error => error.status === 404);
console.log('Approval ownership tests passed.');
