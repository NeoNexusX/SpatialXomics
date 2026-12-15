/** One lifetime per page. Superseding one intent never cancels a sibling. */
export class ZarrTasks {
  private lifetime = new AbortController()
  private current = new Map<string, AbortController>()

  start(name: string) {
    this.cancel(name)
    const controller = new AbortController()
    this.current.set(name, controller)
    return AbortSignal.any([this.lifetime.signal, controller.signal])
  }

  cancel(name: string) {
    this.current.get(name)?.abort()
    this.current.delete(name)
  }

  dispose() {
    this.lifetime.abort()
    this.current.clear()
  }
}
