import { expect, it, vi } from 'vitest'
import { holdUpdates, onHoldChange, updatesHeld } from '../../src/util/updateHold'

it('holds until every holder released, and releasing twice counts once', () => {
  expect(updatesHeld()).toBe(false)
  const a = holdUpdates()
  const b = holdUpdates()
  a()
  a()
  expect(updatesHeld()).toBe(true)
  b()
  expect(updatesHeld()).toBe(false)
})

it('tells listeners when the hold changes, until they unsubscribe', () => {
  const seen = vi.fn()
  const off = onHoldChange(() => seen(updatesHeld()))
  const release = holdUpdates()
  release()
  expect(seen.mock.calls).toEqual([[true], [false]])
  off()
  holdUpdates()()
  expect(seen).toHaveBeenCalledTimes(2)
})
