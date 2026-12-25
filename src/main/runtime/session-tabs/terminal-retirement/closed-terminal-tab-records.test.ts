import { expect, it } from 'vitest'
import { closeTabFirst } from '../../terminal/layout/bind-first-pane.test-fixture'
import {
  setupTerminals,
  WORKTREE_ID
} from '../../terminal/layout/orca-runtime-layout-owner-start-fixture'

const SELECTOR = `id:${WORKTREE_ID}`

async function setupPublishedTab() {
  const { runtime, terminals, showInWindow } = await setupTerminals(2)
  const [victim, sibling] = terminals
  await showInWindow(sibling!.tabId!)
  const list = () => runtime.listMobileSessionTabs(SELECTOR)
  const row = (await list()).tabs.find(
    (tab) => tab.type === 'terminal' && tab.parentTabId === victim!.tabId
  )
  if (row?.type !== 'terminal' || !row.ptyId) {
    throw new Error('the victim tab was not published')
  }
  return {
    runtime,
    list,
    tabId: row.parentTabId,
    ptyId: row.ptyId,
    record: [{ parentTabId: row.parentTabId }]
  }
}

// #40683: these closes used to publish a frame with no evidence, which clients read as a possible blip.
it('records a tab closed from a phone on the frame that drops it, and keeps the record', async () => {
  const { runtime, list, tabId, record } = await setupPublishedTab()
  await runtime.closeMobileSessionTab(SELECTOR, tabId, { reason: 'user', person: 'owner' })

  const closed = await list()
  expect(closed.tabs).toHaveLength(1)
  expect(closed.closedTerminalSurfaces).toEqual(record)

  await runtime.createTerminal(SELECTOR, {})
  const later = await list()
  expect(later.tabs).toHaveLength(2)
  expect(later.closedTerminalSurfaces).toEqual(record)
})

it('records saved closes on the first publication after a host restart', async () => {
  const { runtime, list, tabId, record } = await setupPublishedTab()
  await runtime.closeMobileSessionTab(SELECTOR, tabId, { reason: 'user', person: 'owner' })
  const { closedTerminalSurfaces: _closed, ...beforeRestart } = await list()

  // A restarted host holds no snapshot, only its saved session.
  runtime.mobileSessionTabsByWorktree.delete(WORKTREE_ID)
  const stored = runtime.storeMobileSessionSnapshot(WORKTREE_ID, { ...beforeRestart, tabs: [] })
  expect(stored.closedTerminalSurfaces).toEqual(record)
})

it('records a tab whose shell exited, which leaves no close tombstone', async () => {
  const { runtime, list, ptyId, record } = await setupPublishedTab()
  await runtime.onPtyExit(ptyId, 0)

  expect((await list()).closedTerminalSurfaces).toEqual(record)
})

// An unsaved or moved tab looks like this: gone from the layout, its shell still running.
it('records nothing for a tab that is only absent', async () => {
  const { runtime, list, tabId } = await setupPublishedTab()
  closeTabFirst(runtime, { worktreeId: WORKTREE_ID, tabId })

  await expect.poll(async () => (await list()).tabs.length).toBe(1)
  expect((await list()).closedTerminalSurfaces).toBeUndefined()
})
