import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentStatusPayload } from '../scripts/push-agent-status.mjs';

// Synthetic fixtures only — deliberately stuffed with sensitive-looking fields
// that must never be copied into the payload.
const sensitive = [
  'SECRET-PROMPT-TEXT',
  'SECRET-MESSAGE-TEXT',
  'SECRET-TITLE',
  'secret@example.com',
  'account-id-12345',
  'pro-plan-secret',
  'SECRET-ERROR-TEXT',
  '/home/secret/private/path',
  'bot-uuid-9999',
  '2f6f-4f65-secret',
];

const botsJson = {
  ok: true,
  result: {
    bots: [
      {
        id: 'bot-uuid-9999',
        name: '집사',
        agent: 'claude',
        paused: false,
        specialty: `SECRET-PROMPT-TEXT ${sensitive[6]}`,
        linked: [{ email: 'secret@example.com' }],
      },
      {
        id: 'bot-uuid-1111',
        name: '사서',
        agent: 'claude',
        paused: false,
        specialty: 'SECRET-MESSAGE-TEXT',
      },
      { id: 'bot-uuid-2222', name: '경비', agent: 'opencode', paused: false },
    ],
  },
};

const agentsJson = {
  ok: true,
  result: {
    agents: [
      {
        orcaSessionId: 'orca_session_id:2f6f-4f65-secret',
        kind: 'chat',
        agent: 'claude',
        state: 'done',
        workspace: '집사',
        title: 'SECRET-TITLE',
        lastAssistantMessage: 'SECRET-MESSAGE-TEXT',
        worktreeId: '/home/secret/private/path',
        updatedAt: 1797984047288,
      },
      {
        orcaSessionId: 'orca_session_id:aaaa',
        kind: 'chat',
        agent: 'claude',
        state: 'blocked',
        workspace: '사서',
        title: '비밀번호 SECRET-PROMPT-TEXT',
      },
      {
        orcaSessionId: 'orca_session_id:bbbb',
        kind: 'chat',
        agent: 'opencode',
        state: 'working',
        workspace: '다른워크스페이스',
        title: 'SECRET-TITLE unrelated',
      },
    ],
  },
};

const workByBotName = {
  '집사': {
    ok: true,
    result: {
      items: [
        { id: 'w1', title: 'SECRET-TITLE work', state: 'working', dispatchId: 'ctx_secret' },
        { id: 'w2', title: 'SECRET-PROMPT-TEXT done work', state: 'completed' },
        { id: 'w3', title: 'another secret', state: 'working' },
      ],
      botName: '집사',
      workspaces: [{ id: 'ws-secret', name: '집사', agent: 'agent working' }],
    },
  },
  '사서': {
    ok: true,
    result: {
      items: [{ id: 'w4', title: 'SECRET-TITLE', state: 'working' }],
      botName: '사서',
    },
  },
  '경비': null, // source failed for this bot
};

const accountJson = {
  ok: true,
  result: {
    claude: { accounts: [], activeAccountId: 'account-id-12345' },
    rateLimits: {
      claude: {
        provider: 'claude',
        session: { usedPercent: 7, windowMinutes: 300, resetsAt: 1797998400000, resetDescription: '1:00 PM' },
        weekly: { usedPercent: 74, windowMinutes: 10080, resetsAt: 1798045200000, resetDescription: 'Thu 2:00 AM' },
        status: 'ok',
        planType: 'pro-plan-secret',
        error: null,
        usageMetadata: {
          attemptedAccount: { accountId: 'account-id-12345', runtime: 'host' },
          readingAccount: { accountId: 'account-id-12345' },
        },
      },
      antigravity: {
        provider: 'antigravity',
        session: null,
        weekly: null,
        status: 'unavailable',
        error: 'SECRET-ERROR-TEXT from agy CLI at /home/secret/private/path',
      },
      codex: {
        provider: 'codex',
        session: { usedPercent: 99, resetsAt: 1797998400000 },
        weekly: null,
        status: 'ok',
        error: 'SECRET-ERROR-TEXT codex',
      },
    },
  },
};

test('mapping: idle coordinator with running workers is WORKING; blocked stays NEEDS_ATTENTION', () => {
  const payload = buildAgentStatusPayload({ bots: botsJson, agents: agentsJson, workByBotName, account: accountJson });
  assert.deepEqual(payload, {
    bots: [
      { name: '집사', state: 'WORKING', activeWorkers: 2 },
      { name: '사서', state: 'NEEDS_ATTENTION', activeWorkers: 1 },
      { name: '경비', state: 'UNKNOWN', activeWorkers: 0 },
    ],
    usage: [
      {
        provider: 'claude',
        status: 'OK',
        windows: [
          { kind: 'SESSION', usedPercent: 7, resetsAt: new Date(1797998400000).toISOString() },
          { kind: 'WEEKLY', usedPercent: 74, resetsAt: new Date(1798045200000).toISOString() },
        ],
      },
      { provider: 'antigravity', status: 'UNAVAILABLE', windows: [] },
    ],
  });
});

test('mapping: sensitive fields from every source never appear in the payload', () => {
  const payload = buildAgentStatusPayload({ bots: botsJson, agents: agentsJson, workByBotName, account: accountJson });
  const serialized = JSON.stringify(payload);
  for (const secret of sensitive) {
    assert.ok(!serialized.includes(secret), `payload leaked: ${secret}`);
  }
  // only the allowlisted keys exist anywhere in the payload
  assert.deepEqual(Object.keys(payload).sort(), ['bots', 'usage']);
  for (const bot of payload.bots) assert.deepEqual(Object.keys(bot).sort(), ['activeWorkers', 'name', 'state']);
  for (const entry of payload.usage) {
    assert.deepEqual(Object.keys(entry).sort(), ['provider', 'status', 'windows']);
    for (const win of entry.windows) assert.deepEqual(Object.keys(win).sort(), ['kind', 'resetsAt', 'usedPercent']);
  }
});

test('mapping: chat states map working/waiting/done and missing chat is UNKNOWN', () => {
  const payload = buildAgentStatusPayload({
    bots: { result: { bots: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }] } },
    agents: {
      result: {
        agents: [
          { workspace: 'a', state: 'working' },
          { workspace: 'b', state: 'waiting' },
          { workspace: 'c', state: 'done' },
        ],
      },
    },
    workByBotName: {},
    account: null,
  });
  assert.deepEqual(payload.bots, [
    { name: 'a', state: 'WORKING', activeWorkers: 0 },
    { name: 'b', state: 'NEEDS_ATTENTION', activeWorkers: 0 },
    { name: 'c', state: 'IDLE', activeWorkers: 0 },
    { name: 'd', state: 'UNKNOWN', activeWorkers: 0 },
  ]);
  assert.deepEqual(payload.usage, [
    { provider: 'claude', status: 'UNAVAILABLE', windows: [] },
    { provider: 'antigravity', status: 'UNAVAILABLE', windows: [] },
  ]);
});

test('mapping: failed sources degrade instead of throwing', () => {
  assert.deepEqual(buildAgentStatusPayload({}), {
    bots: [],
    usage: [
      { provider: 'claude', status: 'UNAVAILABLE', windows: [] },
      { provider: 'antigravity', status: 'UNAVAILABLE', windows: [] },
    ],
  });
  assert.deepEqual(buildAgentStatusPayload({ bots: null, agents: null, workByBotName: null, account: null }).bots, []);
  // account source failed -> UNAVAILABLE, but bots still map from chat state
  const payload = buildAgentStatusPayload({
    bots: [{ name: '집사' }],
    agents: [{ workspace: '집사', state: 'working' }],
    workByBotName: {},
    account: { ok: false },
  });
  assert.deepEqual(payload.bots, [{ name: '집사', state: 'WORKING', activeWorkers: 0 }]);
  assert.deepEqual(payload.usage.map((u) => u.status), ['UNAVAILABLE', 'UNAVAILABLE']);
});

test('mapping: non-ok usage has no windows even when the source carried numbers', () => {
  const payload = buildAgentStatusPayload({
    bots: [],
    agents: [],
    workByBotName: {},
    account: {
      result: {
        rateLimits: {
          claude: { status: 'error', session: { usedPercent: 50, resetsAt: 1797998400000 }, weekly: null },
          antigravity: { status: 'ok', session: null, weekly: { usedPercent: 33, resetsAt: null } },
        },
      },
    },
  });
  assert.deepEqual(payload.usage, [
    { provider: 'claude', status: 'UNAVAILABLE', windows: [] },
    { provider: 'antigravity', status: 'OK', windows: [{ kind: 'WEEKLY', usedPercent: 33, resetsAt: null }] },
  ]);
});

test('mapping: bare arrays/results are accepted and worker states are counted case-insensitively', () => {
  const payload = buildAgentStatusPayload({
    bots: [{ name: '집사' }],
    agents: [{ workspace: '집사', state: 'idle' }],
    workByBotName: { '집사': { items: [{ state: 'Working' }, { state: 'RUNNING' }, { state: 'completed' }] } },
    account: { claude: { status: 'ok', session: { usedPercent: 12.6, resetsAt: 1797998400000 } } },
  });
  assert.deepEqual(payload.bots, [{ name: '집사', state: 'WORKING', activeWorkers: 2 }]);
  assert.deepEqual(payload.usage[0], {
    provider: 'claude',
    status: 'OK',
    windows: [{ kind: 'SESSION', usedPercent: 13, resetsAt: new Date(1797998400000).toISOString() }],
  });
});
