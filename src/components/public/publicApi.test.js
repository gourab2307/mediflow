import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
const { getPublicOverview } = await vite.ssrLoadModule('/src/components/public/publicApi.js')
test.after(() => vite.close())

const overview = { success: true, data: { hospital: { name: '', address: '', phone: '', email: '' }, counts: { activeDepartments: 1, activeDoctors: 2, availableDoctors: 1 } } }
const response = (status = 200) => ({ ok: status === 200, status, headers: new Headers(), text: async () => JSON.stringify(overview) })

test('normal public response uses one request', async (t) => {
  let calls = 0
  globalThis.fetch = async () => { calls += 1; return response() }
  t.after(() => { delete globalThis.fetch })
  assert.equal((await getPublicOverview()).counts.activeDoctors, 2)
  assert.equal(calls, 1)
})

test('temporary gateway failure recovers; validation and rate limits do not retry', async (t) => {
  t.after(() => { delete globalThis.fetch })
  let calls = 0
  globalThis.fetch = async () => { calls += 1; return response(calls === 1 ? 503 : 200) }
  assert.equal((await getPublicOverview()).counts.activeDoctors, 2)
  assert.equal(calls, 2)
  for (const status of [400, 401, 403, 429]) {
    calls = 0
    globalThis.fetch = async () => { calls += 1; return response(status) }
    await assert.rejects(getPublicOverview(), { status })
    assert.equal(calls, 1)
  }
})

test('navigation cancellation aborts the active request', async (t) => {
  t.after(() => { delete globalThis.fetch })
  const controller = new AbortController()
  let calls = 0
  globalThis.fetch = async (_url, { signal }) => {
    calls += 1
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  }
  const pending = getPublicOverview(controller.signal)
  controller.abort()
  await assert.rejects(pending)
  assert.equal(calls, 1)
})

test('cold start timeout retries within overall deadline', async (t) => {
  const originalTimeout = AbortSignal.timeout
  AbortSignal.timeout = (ms) => originalTimeout(ms === 30_000 ? 20 : 2_000)
  t.after(() => { AbortSignal.timeout = originalTimeout; delete globalThis.fetch })
  let calls = 0
  globalThis.fetch = async (_url, { signal }) => {
    calls += 1
    if (calls === 1) return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    return response()
  }
  assert.equal((await getPublicOverview()).counts.activeDoctors, 2)
  assert.equal(calls, 2)
})

test('network failure recovers and the overall deadline bounds a stalled request', async (t) => {
  const originalTimeout = AbortSignal.timeout
  t.after(() => { AbortSignal.timeout = originalTimeout; delete globalThis.fetch })
  let calls = 0
  globalThis.fetch = async () => { calls += 1; if (calls === 1) throw new TypeError('network failure'); return response() }
  assert.equal((await getPublicOverview()).counts.activeDoctors, 2)
  assert.equal(calls, 2)
  AbortSignal.timeout = (ms) => originalTimeout(ms === 90_000 ? 40 : ms)
  globalThis.fetch = async (_url, { signal }) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  await assert.rejects(getPublicOverview(), /taking too long/)
})

test('retry exhaustion stops after bounded attempts', async (t) => {
  const originalTimeout = AbortSignal.timeout
  AbortSignal.timeout = (ms) => originalTimeout(ms === 90_000 ? 20_000 : ms)
  t.after(() => { AbortSignal.timeout = originalTimeout; delete globalThis.fetch })
  let calls = 0
  globalThis.fetch = async () => { calls += 1; return response(503) }
  await assert.rejects(getPublicOverview(), /temporarily unavailable/)
  assert.equal(calls, 5)
})
