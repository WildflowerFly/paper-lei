export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'conflict'

export type SaveRequest = {
  documentId: string
  revision: number
  save: () => Promise<void>
  onSaved: () => void
  onError?: (error: unknown) => void
}

type QueuedSave = SaveRequest & { resolve: () => void }

type SaveEntry = {
  paused: boolean
  queued?: QueuedSave
  running: boolean
}

export class SaveCoordinator {
  private readonly entries = new Map<string, SaveEntry>()
  private readonly statuses = new Map<string, SaveStatus>()

  constructor(
    private readonly onStatus: (documentId: string, status: SaveStatus, error?: unknown) => void,
  ) {}

  saveNow(request: SaveRequest) {
    const entry = this.entry(request.documentId)
    entry.paused = false
    return new Promise<void>((resolve) => {
      this.resolveQueued(entry)
      entry.queued = { ...request, resolve }
      if (!entry.running) void this.drain(request.documentId, entry)
    })
  }

  status(documentId: string) {
    return this.statuses.get(documentId) ?? 'idle'
  }

  resume(documentId: string) {
    const entry = this.entry(documentId)
    entry.paused = false
    this.setStatus(documentId, 'idle')
  }

  pause(documentId: string) {
    const entry = this.entry(documentId)
    this.resolveQueued(entry)
    entry.paused = true
    this.setStatus(documentId, 'conflict')
  }

  dispose() {
    for (const entry of this.entries.values()) this.resolveQueued(entry)
    this.entries.clear()
    this.statuses.clear()
  }

  private entry(documentId: string) {
    let entry = this.entries.get(documentId)
    if (!entry) {
      entry = { paused: false, running: false }
      this.entries.set(documentId, entry)
    }
    return entry
  }

  private async drain(documentId: string, entry: SaveEntry) {
    entry.running = true
    while (entry.queued) {
      const request = entry.queued
      entry.queued = undefined
      this.setStatus(documentId, 'saving')
      try {
        await request.save()
        request.onSaved()
        this.setStatus(documentId, entry.paused ? 'conflict' : entry.queued ? 'saving' : 'saved')
      } catch (error) {
        request.onError?.(error)
        entry.paused = true
        this.resolveQueued(entry)
        const code = (error as { code?: string } | null)?.code
        this.setStatus(
          documentId,
          code === 'CONFLICT' || code === 'CONFLICT_DURING_COMMIT' ? 'conflict' : 'error',
          error,
        )
      } finally {
        request.resolve()
      }
    }
    entry.running = false
  }

  private resolveQueued(entry: SaveEntry) {
    const queued = entry.queued
    entry.queued = undefined
    queued?.resolve()
  }

  private setStatus(documentId: string, status: SaveStatus, error?: unknown) {
    this.statuses.set(documentId, status)
    this.onStatus(documentId, status, error)
  }
}
