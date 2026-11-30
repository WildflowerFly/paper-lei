export const stackSpineWidth = 36
const minimumPeek = 48

export function getStackLayout(width: number, count: number, active: number, allowPair: boolean) {
  if (active < 0 || active >= count) {
    return {
      secondary: undefined,
      first: 0,
      end: 0,
      startWidth: 0,
      endWidth: 0,
      startPeek: 0,
      endPeek: 0,
      startCandidate: undefined,
      endCandidate: undefined,
      contentWidth: width,
    }
  }
  const railLimit = Math.floor(width * 0.17)
  const rail = (tabs: number) => Math.min(tabs * stackSpineWidth, railLimit)
  const adjacent = active + 1 < count ? active + 1 : active - 1
  const available = (first: number, end: number) =>
    width - rail(first) - rail(count - end) - (end - first) * stackSpineWidth
  const revealAt = (contentWidth: number) => {
    const reveal = Math.min(440, Math.floor((contentWidth - 710) * (allowPair ? 0.24 : 0.48)))
    return reveal >= minimumPeek ? reveal : 0
  }
  const pairFirst = Math.min(active, adjacent)
  const pairEnd = Math.max(active, adjacent) + 1
  const pairWidth = available(pairFirst, pairEnd)
  const pairPeekCount = Number(pairFirst > 0) + Number(pairEnd < count)
  const secondary =
    allowPair && adjacent >= 0 && pairWidth - revealAt(pairWidth) * pairPeekCount >= 1040
      ? adjacent
      : undefined
  const first = Math.min(active, secondary ?? active)
  const end = Math.max(active, secondary ?? active) + 1
  const contentWidth = available(first, end)
  const startCandidate = first > 0 ? first - 1 : undefined
  const endCandidate = end < count ? end : undefined
  const peekCount = Number(startCandidate !== undefined) + Number(endCandidate !== undefined)
  const reveal = peekCount
    ? Math.min(revealAt(contentWidth), Math.floor(Math.max(0, contentWidth - 710) / peekCount))
    : 0
  const startPeek = startCandidate === undefined ? 0 : reveal
  const endPeek = endCandidate === undefined ? 0 : reveal
  const startWidth = rail(first - Number(startPeek > 0))
  const endWidth = rail(count - end - Number(endPeek > 0))
  return {
    secondary,
    first,
    end,
    startWidth,
    endWidth,
    startPeek,
    endPeek,
    startCandidate: startPeek ? startCandidate : undefined,
    endCandidate: endPeek ? endCandidate : undefined,
    contentWidth:
      width -
      startWidth -
      endWidth -
      (end - first + Number(startPeek > 0) + Number(endPeek > 0)) * stackSpineWidth -
      startPeek -
      endPeek,
  }
}
