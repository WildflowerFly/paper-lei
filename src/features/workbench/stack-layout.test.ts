import { describe, expect, it } from 'vitest'
import { getStackLayout } from './stack-layout'

describe('stack layout', () => {
  it('allocates leftover width to neighboring page previews without shrinking the reading area', () => {
    const wide = getStackLayout(1850, 6, 2, true)
    const medium = getStackLayout(1160, 6, 2, true)
    const narrow = getStackLayout(690, 6, 2, true)
    expect(wide.secondary).toBe(3)
    expect(wide.first).toBe(2)
    expect(wide.startCandidate).toBe(1)
    expect(wide.endCandidate).toBe(4)
    expect(wide).toMatchObject({ startWidth: 36, endWidth: 36 })
    expect(wide.contentWidth).toBeGreaterThanOrEqual(1160)
    expect(medium.startPeek).toBeLessThan(wide.startPeek)
    expect(medium.startPeek).toBeGreaterThan(0)
    expect(narrow).toMatchObject({ secondary: undefined, startPeek: 0, endPeek: 0 })
  })

  it('leaves no empty columns and pairs backwards when the last tab is active', () => {
    const pair = getStackLayout(1550, 4, 3, true)
    expect(pair).toMatchObject({
      secondary: 2,
      first: 2,
      startCandidate: 1,
      endWidth: 0,
      endPeek: 0,
    })
    expect(getStackLayout(1900, 1, 0, true)).toMatchObject({
      secondary: undefined,
      startPeek: 0,
      endPeek: 0,
    })
    expect(getStackLayout(1200, 0, -1, true).contentWidth).toBe(1200)
  })
})
