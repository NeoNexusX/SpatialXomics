/** Scroll `el` to the middle of `container`, leaving every outer scroll container alone. */
export function centerInContainer(el: HTMLElement, container: HTMLElement): void {
  const row = el.getBoundingClientRect()
  const view = container.getBoundingClientRect()
  container.scrollTop += row.top - view.top - (view.height - row.height) / 2
}
