import { afterEach, expect, it, vi } from 'vitest'
import { createReadCache } from '../src/renderer/src/read-cache'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
afterEach(() => vi.restoreAllMocks())

it('deduplicates reads, reuses fresh data and keeps it during revalidation', async () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10_000)
  const first = deferred<string[]>(), next = deferred<string[]>()
  const load = vi.fn(() => first.promise).mockImplementationOnce(() => first.promise).mockImplementationOnce(() => next.promise)
  const cache = createReadCache(load, 300_000)
  const pending = cache.refresh('provider')
  await cache.refresh('provider')
  expect(load).toHaveBeenCalledTimes(1)
  first.resolve(['previous'])
  await pending
  await cache.refresh('provider')
  expect(load).toHaveBeenCalledTimes(1)
  clock.mockReturnValue(310_000)
  const revalidation = cache.refresh('provider')
  expect(cache.read('provider')).toMatchObject({ data: ['previous'], startedAt: 310_000 })
  next.resolve(['current'])
  await revalidation
  expect(cache.read('provider')).toEqual({ data: ['current'], updatedAt: 310_000 })
})

it('keeps the previous result when a refresh fails and supports retry', async () => {
  const failure = new Error('temporarily unavailable')
  const cache = createReadCache(vi.fn().mockResolvedValueOnce(['previous']).mockRejectedValueOnce(failure).mockResolvedValueOnce(['current']), 300_000)
  await cache.refresh('provider')
  await cache.refresh('provider', true)
  expect(cache.read('provider')).toMatchObject({ data: ['previous'], error: failure })
  await cache.refresh('provider', true)
  expect(cache.read('provider')?.data).toEqual(['current'])
  expect(cache.read('provider')?.error).toBeUndefined()
})

it('aborts an invalidated connection and ignores late results even if the key is reused', async () => {
  const old = deferred<string[]>(), current = deferred<string[]>()
  const load = vi.fn((_key: string, _signal: AbortSignal) => current.promise).mockImplementationOnce(() => old.promise)
  const cache = createReadCache(load, 300_000)
  const before = cache.refresh('account-a')
  cache.retain(new Set(['account-b']))
  expect(load.mock.calls[0][1].aborted).toBe(true)
  expect(cache.read('account-a')).toBeUndefined()
  const after = cache.refresh('account-a')
  old.resolve(['wrong account'])
  await before
  expect(cache.read('account-a')?.data).toBeUndefined()
  current.resolve(['correct account'])
  await after
  expect(cache.read('account-a')?.data).toEqual(['correct account'])
})
