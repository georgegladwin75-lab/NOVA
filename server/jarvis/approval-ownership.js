function approvalError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// Every approval must be completed by the same authenticated account/device that created it.
export function assertApprovalOwner(record, ownerId) {
  if (!record) throw approvalError('Approval request not found or already used.', 404);
  if (typeof ownerId !== 'string' || !ownerId || record.ownerId !== ownerId) {
    throw approvalError('This approval request belongs to another authenticated account or device.', 403);
  }
  return true;
}
