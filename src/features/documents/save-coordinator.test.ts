import { describe, expect, it, vi } from 'vitest'
import { SaveCoordinator } from './save-coordinator'

describe('SaveCoordinator', () => {
  function request(revision: number, save: () => Promise<void> = async () => undefined) {
    return { documentId: 'doc', revision, save: vi.fn(save), onSaved: vi.fn() }
  }

  function pendingWrite() {
    let resolve!: () => void
    const promise = new Promise<void>((complete) => (resolve = complete))
    return { promise, resolve }
  }

  it('serializes manual saves and keeps only the latest queued snapshot', async () => {
    const coordinator = new SaveCoordinator(() => undefined)
    const firstWrite = pendingWrite()
    const first = request(1, () => firstWrite.promise)
    const second = request(2)
    const latest = request(3)
    const saves = [first, second, latest].map((item) => coordinator.saveNow(item))

    expect(first.save).toHaveBeenCalledOnce()
    expect(second.save).not.toHaveBeenCalled()
    expect(latest.save).not.toHaveBeenCalled()
    firstWrite.resolve()
    await Promise.all(saves)

    expect(second.save).not.toHaveBeenCalled()
    expect(latest.save).toHaveBeenCalledOnce()
    expect(coordinator.status('doc')).toBe('saved')
  })

  it('reports failures without retrying and accepts a new manual save', async () => {
    const coordinator = new SaveCoordinator(() => undefined)
    const failing = request(1, async () => {
      throw new Error('disk full')
    })

    await coordinator.saveNow(failing)
    expect(failing.onSaved).not.toHaveBeenCalled()
    expect(failing.save).toHaveBeenCalledOnce()
    expect(coordinator.status('doc')).toBe('error')
    await coordinator.saveNow(request(2))
    expect(coordinator.status('doc')).toBe('saved')
  })

  it('processes a newer manual request even if the in-flight write fails', async () => {
    const coordinator = new SaveCoordinator(() => undefined)
    const firstWrite = pendingWrite()
    const first = coordinator.saveNow(
      request(1, async () => {
        await firstWrite.promise
        throw new Error('file busy')
      }),
    )
    const pending = request(2)
    const second = coordinator.saveNow(pending)

    firstWrite.resolve()
    await Promise.all([first, second])
    expect(pending.save).toHaveBeenCalledOnce()
    expect(coordinator.status('doc')).toBe('saved')
  })
})
