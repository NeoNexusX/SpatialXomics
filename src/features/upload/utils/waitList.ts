/** 等条件变化的一组协程：`wake()` 全部唤醒，各自回去重新检查条件 */
export class WaitList {
  private waiters: Array<() => void> = []

  wait(): Promise<void> {
    return new Promise((resolve) => this.waiters.push(resolve))
  }

  wake(): void {
    for (const resolve of this.waiters.splice(0)) resolve()
  }
}
