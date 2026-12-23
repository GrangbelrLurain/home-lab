#!/usr/bin/env node
// VM reporter: reads Orca bot/agent/account state and PUTs an allowlisted
// summary to the widget API. Plain Node >= 18, no dependencies.
//
// Privacy: only bot names, coarse states, active-worker counts and provider
// usage percentages/reset times leave this machine. Message text, prompts,
// titles, emails, account IDs, plans, error text and paths are never sent,
// printed or stored. The push token is only read from the environment and
// sent in the Authorization header; it is never printed.

import { execFile } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const BOT_STATES = new Set(['WORKING', 'IDLE', 'NEEDS_ATTENTION', 'UNKNOWN']);
const ACTIVE_WORK_STATES = new Set(['working', 'running', 'active']);
const CLI_TIMEOUT_MS = 15000;
const HTTP_TIMEOUT_MS = 15000;
const MAX_BOTS = 10;

function asRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// --- Pure mapping (exported for tests) ------------------------------------

function extractBots(input) {
  // Accepts the raw `orca bot list --json` envelope, its `result`, or the bare array.
  if (Array.isArray(input)) return input;
  const record = asRecord(input);
  if (!record) return [];
  if (Array.isArray(record.bots)) return record.bots;
  const result = asRecord(record.result);
  if (result && Array.isArray(result.bots)) return result.bots;
  return [];
}

function extractAgents(input) {
  if (Array.isArray(input)) return input;
  const record = asRecord(input);
  if (!record) return [];
  if (Array.isArray(record.agents)) return record.agents;
  const result = asRecord(record.result);
  if (result && Array.isArray(result.agents)) return result.agents;
  return [];
}

function extractWorkItems(input) {
  // Accepts the raw `orca bot work list --json` envelope, its `result`, or null (source failed).
  if (input === null || input === undefined) return null;
  if (Array.isArray(input)) return input;
  const record = asRecord(input);
  if (!record) return null;
  if (Array.isArray(record.items)) return record.items;
  const result = asRecord(record.result);
  if (result && Array.isArray(result.items)) return result.items;
  return null;
}

function extractRateLimits(input) {
  // Accepts the raw `orca account list --json` envelope or its `result.rateLimits`.
  if (input === null || input === undefined) return null;
  const record = asRecord(input);
  if (!record) return null;
  if (asRecord(record.rateLimits)) return record.rateLimits;
  const result = asRecord(record.result);
  if (result && asRecord(result.rateLimits)) return result.rateLimits;
  if (asRecord(record.claude) || asRecord(record.antigravity)) return record;
  return null;
}

function mapChatState(rawState) {
  const state = typeof rawState === 'string' ? rawState.trim().toLowerCase() : '';
  if (state === 'working' || state === 'running' || state === 'active') return 'WORKING';
  if (state === 'blocked' || state === 'waiting') return 'NEEDS_ATTENTION';
  if (state === 'done' || state === 'idle' || state === 'completed' || state === 'complete' || state === 'finished') return 'IDLE';
  return 'UNKNOWN';
}

const CHAT_STATE_PRIORITY = { UNKNOWN: 0, IDLE: 1, WORKING: 2, NEEDS_ATTENTION: 3 };

function bestChatState(states) {
  let best = 'UNKNOWN';
  for (const state of states) {
    if (BOT_STATES.has(state) && CHAT_STATE_PRIORITY[state] > CHAT_STATE_PRIORITY[best]) best = state;
  }
  return best;
}

function resetTimeToIso(value) {
  const numeric = finiteNumber(value);
  if (numeric !== null) {
    const date = new Date(numeric);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return null;
}

function mapUsage(provider, rateLimit) {
  const rate = asRecord(rateLimit);
  if (!rate || rate.status !== 'ok') {
    return { provider, status: 'UNAVAILABLE', windows: [] };
  }
  const windows = [];
  for (const [kind, key] of [['SESSION', 'session'], ['WEEKLY', 'weekly']]) {
    const win = asRecord(rate[key]);
    if (!win) continue;
    const used = finiteNumber(win.usedPercent);
    if (used === null) continue;
    windows.push({
      kind,
      usedPercent: Math.min(100, Math.max(0, Math.round(used))),
      resetsAt: resetTimeToIso(win.resetsAt),
    });
  }
  return { provider, status: 'OK', windows: windows.slice(0, 4) };
}

/**
 * Builds the allowlisted widget payload from raw Orca CLI outputs.
 *
 * input: {
 *   bots: raw bot list output (envelope, result or array); failures pass null/undefined.
 *   agents: raw agent list output; failures pass null/undefined.
 *   workByBotName: { [botName]: raw `bot work list` output | null }.
 *   account: raw account list output; failures pass null/undefined.
 * }
 * Only bot names, mapped states, active-worker counts, provider constants,
 * used percents and reset times are copied into the result.
 */
export function buildAgentStatusPayload(input = {}) {
  const botsRaw = extractBots(input.bots);
  const agentsRaw = input.agents === null || input.agents === undefined ? null : extractAgents(input.agents);
  const workByBotName = asRecord(input.workByBotName) ?? {};
  const rateLimits = extractRateLimits(input.account);

  const chatStatesByWorkspace = new Map();
  if (agentsRaw) {
    for (const entry of agentsRaw) {
      const agent = asRecord(entry);
      if (!agent || typeof agent.workspace !== 'string') continue;
      const workspace = agent.workspace.trim();
      if (!workspace) continue;
      const list = chatStatesByWorkspace.get(workspace) ?? [];
      list.push(mapChatState(agent.state));
      chatStatesByWorkspace.set(workspace, list);
    }
  }

  const seenNames = new Set();
  const bots = [];
  for (const entry of botsRaw) {
    const bot = asRecord(entry);
    if (!bot || typeof bot.name !== 'string') continue;
    const name = bot.name.trim().slice(0, 40);
    if (!name || seenNames.has(name)) continue;
    seenNames.add(name);

    const workItems = extractWorkItems(workByBotName[name]);
    let activeWorkers = 0;
    if (workItems) {
      for (const item of workItems) {
        const record = asRecord(item);
        const state = record && typeof record.state === 'string' ? record.state.trim().toLowerCase() : '';
        if (ACTIVE_WORK_STATES.has(state)) activeWorkers += 1;
      }
    }
    activeWorkers = Math.min(99, activeWorkers);

    // The coordinator chat itself is matched by workspace name. An idle
    // coordinator with a running worker still surfaces as WORKING, while a
    // chat that needs a person keeps NEEDS_ATTENTION.
    let state = agentsRaw ? bestChatState(chatStatesByWorkspace.get(name) ?? []) : 'UNKNOWN';
    if (activeWorkers > 0 && state !== 'NEEDS_ATTENTION') state = 'WORKING';

    bots.push({ name, state, activeWorkers });
    if (bots.length >= MAX_BOTS) break;
  }

  return {
    bots,
    usage: [
      mapUsage('claude', rateLimits?.claude),
      mapUsage('antigravity', rateLimits?.antigravity),
    ],
  };
}

// --- CLI collection --------------------------------------------------------

function runCli(command, args) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: CLI_TIMEOUT_MS, maxBuffer: 1024 * 1024, shell: false, windowsHide: true },
      (error, stdout) => {
        if (error) {
          resolve(null);
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch {
          resolve(null);
        }
      },
    );
  });
}

async function collectPayload(command) {
  const [botsJson, agentsJson, accountJson] = await Promise.all([
    runCli(command, ['bot', 'list', '--json']),
    runCli(command, ['agent', 'list', '--json']),
    runCli(command, ['account', 'list', '--json']),
  ]);
  const botEntries = extractBots(botsJson);
  const names = [];
  for (const entry of botEntries) {
    const bot = asRecord(entry);
    if (bot && typeof bot.name === 'string' && bot.name.trim()) names.push(bot.name.trim().slice(0, 40));
  }
  const workOutputs = await Promise.all(
    names.map((name) => runCli(command, ['bot', 'work', 'list', '--bot', name, '--json'])),
  );
  const workByBotName = {};
  names.forEach((name, index) => {
    workByBotName[name] = workOutputs[index];
  });
  return buildAgentStatusPayload({ bots: botsJson, agents: agentsJson, workByBotName, account: accountJson });
}

// --- Push ------------------------------------------------------------------

function isLocalhost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

function resolveEndpoint(base) {
  const url = new URL(base);
  const isHttps = url.protocol === 'https:';
  const isLocalHttp = url.protocol === 'http:' && isLocalhost(url.hostname);
  if (!isHttps && !isLocalHttp) throw new Error('base URL must use https (http is allowed only for localhost)');
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/v1/widget/agent-status`;
  url.search = '';
  url.hash = '';
  return url.toString();
}

async function pushPayload(endpoint, token, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'User-Agent': 'home-lab-widget-reporter/1.0',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return response.status;
  } finally {
    clearTimeout(timer);
  }
}

async function main(argv) {
  const dryRun = argv.includes('--dry-run');
  const unknownArgs = argv.filter((arg) => arg !== '--dry-run');
  if (unknownArgs.length > 0) {
    console.error('widget agent status: unknown argument');
    return 1;
  }

  const command = (process.env.ORCA_CLI_COMMAND || 'orca').trim() || 'orca';
  const payload = await collectPayload(command);

  if (dryRun) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  const base = (process.env.WIDGET_API_BASE || '').trim();
  const token = (process.env.WIDGET_PUSH_TOKEN || '').trim();
  if (!base || !token) {
    console.error('widget agent status: missing WIDGET_API_BASE or WIDGET_PUSH_TOKEN');
    return 1;
  }
  let endpoint;
  try {
    endpoint = resolveEndpoint(base);
  } catch {
    console.error('widget agent status: invalid WIDGET_API_BASE');
    return 1;
  }
  try {
    const status = await pushPayload(endpoint, token, payload);
    if (status < 200 || status >= 300) {
      console.error(`widget agent status: push failed (HTTP ${status})`);
      return 1;
    }
  } catch {
    console.error('widget agent status: push failed (network error)');
    return 1;
  }
  return 0;
}

const invokedAsScript =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedAsScript) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      console.error('widget agent status: failed');
      process.exitCode = 1;
    },
  );
}
