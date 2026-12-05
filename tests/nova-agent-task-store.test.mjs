import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-task-store-'));
process.env.STORAGE_DIR = temp;

try {
  const { loadNOVAAgentTasks, persistNOVAAgentTasks } =
    await import('../server/nova-agent-task-store.js?task-store-test');
  const parallelTaskStore = await import('../server/nova-agent-task-store.js?task-store-parallel');

  const tasks = [
    {
      id: 'active-1', status: 'running', createdAt: 100, updatedAt: 201,
      progress: [
        { stage: 'reasoning', message: 'PRIVATE PROMPT MUST NOT PERSIST', time: 200 },
        { stage: 'PRIVATE PROMPT MUST NOT BECOME A STAGE', message: 'secret', time: 201 }
      ],
      result: { text: 'PRIVATE MODEL OUTPUT MUST NOT PERSIST' },
      controller: new AbortController()
    },
    {
      id: 'done-1', status: 'completed', createdAt: 100, updatedAt: 300,
      progress: [{ stage: 'completed', message: 'PRIVATE OUTPUT', time: 300 }],
      result: { text: 'PRIVATE RESULT' }
    },
    {
      id: 'cancel-1', status: 'cancelled', createdAt: 100, updatedAt: 250,
      progress: [{ stage: 'cancelled', message: 'private detail', time: 250 }]
    }
  ];

  await persistNOVAAgentTasks(tasks);
  const filePath = path.join(temp, 'data', 'nova-agent-tasks.json');
  const file = await fs.readFile(filePath, 'utf8');
  assert.equal(file.includes('PRIVATE'), false);
  assert.equal(file.includes('private detail'), false);
  assert.equal(file.includes('result'), false);
  assert.match(file, /"stage":"working"/);
  assert.equal((await fs.stat(filePath)).mode & 0o777, 0o600);

  const oversizedTasks = Array.from({ length: 50 }, (_, index) => ({
    id: `large-${index}`,
    status: 'running',
    createdAt: 1,
    updatedAt: 100,
    progress: Array.from({ length: 20 }, () => ({
      stage: 'a'.repeat(40),
      time: 50
    }))
  }));
  await assert.rejects(
    () => persistNOVAAgentTasks(oversizedTasks),
    /exceeds its size limit/
  );
  assert.equal(await fs.readFile(filePath, 'utf8'), file,
    'an oversized snapshot must not replace the last valid snapshot');

  // A rejected write must not poison the serialized queue; a later valid
  // snapshot should still be accepted and become the new durable state.
  await persistNOVAAgentTasks([{
    id: 'after-failed-write', status: 'queued', createdAt: 400, updatedAt: 400, progress: []
  }]);
  const afterFailedWrite = await loadNOVAAgentTasks(450);
  assert.deepEqual(afterFailedWrite.map(item => item.id), ['after-failed-write']);

  // Restore the original fixture for recovery assertions below.
  await persistNOVAAgentTasks(tasks);
  const restored = await loadNOVAAgentTasks(500);
  assert.equal(restored.length, 3);
  assert.equal(restored[0].status, 'interrupted');
  assert.equal(restored[0].result, null);
  assert.equal(restored[0].controller, null);
  assert.equal(restored[0].updatedAt, 500);
  assert.equal(restored[0].progress.at(-1).stage, 'interrupted');

  assert.equal(restored[1].status, 'interrupted',
    'completed results are not represented as available after restart when outputs were not persisted');
  assert.match(restored[1].progress.at(-1).message, /not retained for privacy/);
  assert.equal(restored[2].status, 'cancelled');

  // Persisting the startup recovery snapshot creates a durable no-auto-resume
  // barrier: another restart must keep these tasks interrupted.
  await persistNOVAAgentTasks(restored);
  const restoredAgain = await loadNOVAAgentTasks(550);
  assert.equal(restoredAgain[0].status, 'interrupted');
  assert.equal(restoredAgain[1].status, 'interrupted');
  assert.equal(restoredAgain[0].result, null);
  assert.equal(restoredAgain[1].result, null);

  const clockRollback = await loadNOVAAgentTasks(50);
  assert.equal(clockRollback[0].updatedAt, 500,
    'restored task timestamps must not move backwards');
  assert.equal(clockRollback[0].progress.at(-1).time, 500);
  await assert.rejects(() => loadNOVAAgentTasks(NaN), /restore time must be finite/);

  // Concurrent snapshots must serialize; the later requested snapshot wins
  // without exposing a partially-written file to readers.
  await Promise.all([
    persistNOVAAgentTasks([{
      id: 'concurrent-first', status: 'queued', createdAt: 10, updatedAt: 10, progress: []
    }]),
    parallelTaskStore.persistNOVAAgentTasks([{
      id: 'concurrent-second', status: 'queued', createdAt: 20, updatedAt: 20, progress: []
    }])
  ]);
  const concurrentSnapshot = await loadNOVAAgentTasks(30);
  assert.deepEqual(concurrentSnapshot.map(item => item.id), ['concurrent-second']);

  // Restore the fixture snapshot for the remaining corruption and symlink checks.
  await persistNOVAAgentTasks(tasks);

  await assert.rejects(() => persistNOVAAgentTasks([
    { id: 'bad-status', status: 'unknown', createdAt: 1, updatedAt: 1, progress: [] }
  ]), /invalid task record/);
  await assert.rejects(() => persistNOVAAgentTasks([
    { id: 'bad-time', status: 'queued', createdAt: 1, updatedAt: NaN, progress: [] }
  ]), /invalid task record/);
  await assert.rejects(() => persistNOVAAgentTasks([
    { id: 'same-id', status: 'queued', createdAt: 1, updatedAt: 1, progress: [] },
    { id: 'same-id', status: 'failed', createdAt: 1, updatedAt: 1, progress: [] }
  ]), /duplicate task IDs/);
  await assert.rejects(() => persistNOVAAgentTasks([
    { id: 'reversed-time', status: 'queued', createdAt: 3, updatedAt: 2, progress: [] }
  ]), /invalid task record/);
  await assert.rejects(() => persistNOVAAgentTasks([
    { id: 'future-progress', status: 'running', createdAt: 1, updatedAt: 2,
      progress: [{ stage: 'working', time: 3 }] }
  ]), /invalid progress metadata/);

  await fs.writeFile(filePath, '{broken');
  await assert.rejects(() => loadNOVAAgentTasks(600), /corrupt/);

  await fs.writeFile(filePath, JSON.stringify({
    version: 1,
    tasks: [
      { id: 'duplicate', status: 'queued', createdAt: 1, updatedAt: 1, progress: [] },
      { id: 'duplicate', status: 'failed', createdAt: 2, updatedAt: 2, progress: [] }
    ]
  }));
  await assert.rejects(() => loadNOVAAgentTasks(650), /duplicate task IDs/);

  await fs.rm(filePath);
  await fs.symlink(path.join(temp, 'outside.json'), filePath);
  await assert.rejects(() => loadNOVAAgentTasks(700), /regular file/);
  console.log('NOVA task store privacy, validation, permissions, and restart recovery tests passed.');
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
