#!/usr/bin/env node
/**
 * Sync secrets from Doppler to Cloudflare Worker (wrangler.prd.jsonc).
 * 본인의 Doppler 프로젝트/구성 이름으로 아래 상수를 바꾸세요.
 *
 * Default mode is dry-run: queries KEY NAMES ONLY (no secret values are read).
 * Pass --apply to download JSON in memory and pipe directly to `wrangler secret bulk`.
 * Secret values are never printed, logged, or written to disk.
 *
 * Usage:
 *   node scripts/prd-secrets.mjs          # dry-run (key names only)
 *   node scripts/prd-secrets.mjs --apply  # upload secrets to Cloudflare Worker
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const DOPPLER_PROJECT = 'home-lab'
const DOPPLER_CONFIG = 'prd'
const WRANGLER_CONFIG = 'wrangler.prd.jsonc'

const apply = process.argv.includes('--apply')

function stripJsonComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
}

function getWranglerVarKeys(configPath) {
  try {
    const raw = readFileSync(resolve(configPath), 'utf8')
    const parsed = JSON.parse(stripJsonComments(raw))
    return new Set(Object.keys(parsed.vars ?? {}))
  } catch (error) {
    console.error(`[prd-secrets] Failed to read ${configPath}: ${error.message}`)
    process.exit(1)
  }
}

function shouldSkip(key, varKeys) {
  if (key.startsWith('DOPPLER_')) return 'Doppler 자동 주입 키'
  if (varKeys.has(key)) return `${WRANGLER_CONFIG} vars에 이미 정의됨`
  return null
}

function getDopplerKeyNamesOnly() {
  const out = execFileSync(
    'doppler',
    ['secrets', '--only-names', '--json', '-p', DOPPLER_PROJECT, '-c', DOPPLER_CONFIG],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const parsed = JSON.parse(out)
  if (Array.isArray(parsed)) return parsed.map((item) => (typeof item === 'string' ? item : item.name))
  return Object.keys(parsed)
}

function downloadDopplerSecretsJson() {
  const out = execFileSync(
    'doppler',
    ['secrets', 'download', '--no-file', '--format', 'json', '-p', DOPPLER_PROJECT, '-c', DOPPLER_CONFIG],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  )
  return JSON.parse(out)
}

const varKeys = getWranglerVarKeys(WRANGLER_CONFIG)

if (!apply) {
  const keys = getDopplerKeyNamesOnly().sort()
  const toUpload = []
  const skipped = []

  for (const key of keys) {
    const reason = shouldSkip(key, varKeys)
    if (reason) skipped.push({ key, reason })
    else toUpload.push(key)
  }

  console.log(`[prd-secrets] DRY-RUN (project=${DOPPLER_PROJECT}, config=${DOPPLER_CONFIG}, wrangler=${WRANGLER_CONFIG})`)
  console.log('[prd-secrets] 값은 조회하거나 출력하지 않습니다.')
  console.log(`\n전달 대상 키 (${toUpload.length}):`)
  for (const key of toUpload) console.log(`  - ${key}`)

  if (skipped.length > 0) {
    console.log(`\n제외된 키 (${skipped.length}):`)
    for (const { key, reason } of skipped) console.log(`  - ${key} (${reason})`)
  }

  console.log('\n실제 전달하려면 소유자 승인 후 실행하세요: node scripts/prd-secrets.mjs --apply')
  process.exit(0)
}

// --apply mode: stream filtered secrets JSON straight into wrangler secret bulk stdin.
const rawSecrets = downloadDopplerSecretsJson()
const filtered = {}
const uploadKeys = []
const skipped = []

for (const key of Object.keys(rawSecrets).sort()) {
  const reason = shouldSkip(key, varKeys)
  if (reason) {
    skipped.push({ key, reason })
    continue
  }
  const value = rawSecrets[key]
  if (typeof value !== 'string' || value.length === 0) {
    skipped.push({ key, reason: '빈 값' })
    continue
  }
  filtered[key] = value
  uploadKeys.push(key)
}

console.log(`[prd-secrets] APPLY 시작: ${uploadKeys.length}개 키 전달 (${skipped.length}개 제외)`)
if (skipped.length > 0) {
  for (const { key, reason } of skipped) console.log(`  - 제외: ${key} (${reason})`)
}
if (uploadKeys.length === 0) {
  console.error('[prd-secrets] 전달할 시크릿 키가 없습니다.')
  process.exit(1)
}

const wranglerBin = resolve('node_modules/wrangler/bin/wrangler.js')
const result = spawnSync(
  process.execPath,
  [wranglerBin, 'secret', 'bulk', '--config', WRANGLER_CONFIG],
  {
    input: JSON.stringify(filtered),
    encoding: 'utf8',
    stdio: ['pipe', 'inherit', 'inherit'],
  },
)

if (result.error) {
  console.error(`[prd-secrets] wrangler 실행 실패: ${result.error.message}`)
  process.exit(1)
}
if (result.status !== 0) {
  process.exit(result.status ?? 1)
}
console.log(`[prd-secrets] 완료: ${uploadKeys.length}개 키 전달됨.`)
