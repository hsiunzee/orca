import { afterEach, beforeEach, expect, it } from 'vitest'
import type { RuntimeMobileSessionTabsResult } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { SleepingAgentSessionRecord } from '../../../../../shared/agent-session/lifecycle/agent-session-resume'
import type { RuntimeMobileSessionTerminalClientTab } from '../../../../../shared/remote-runtime/session-graph/runtime-mobile-session-tab-contracts'
import { toWebTerminalSurfaceTabId } from '../../../../../shared/workspace-layout/terminal-surface-id'
import { createTestStore } from '@/store/testing/app-store-test-fixture'
import { setFrameDrawnServerWorkspaces } from '../frame-drawn/frame-drawn-server-workspace-set'
import { applyWebSessionTabsSnapshot } from '../snapshots/snapshot-api'
import { resetMirroredTerminalTabsForTests } from '../terminal-handles/mirrored-terminal-tab-index'
import {
  ENV,
  LEAF_ID,
  makeSnapshot,
  NOW,
  resetWebSessionTabsSyncTestState,
  WT
} from '../testing/web-session-tabs-sync.test-fixture'

const KEPT = toWebTerminalSurfaceTabId('kept')
const GONE = toWebTerminalSurfaceTabId('gone')

function reset(): void {
  setFrameDrawnServerWorkspaces(ENV, new Set())
  resetMirroredTerminalTabsForTests()
  resetWebSessionTabsSyncTestState()
}
beforeEach(reset)
afterEach(reset)

const surface = (parentTabId: string): RuntimeMobileSessionTerminalClientTab => ({
  type: 'terminal',
  id: `${parentTabId}::${LEAF_ID}`,
  title: parentTabId,
  parentTabId,
  leafId: LEAF_ID,
  isActive: parentTabId === 'kept',
  status: 'ready',
  terminal: `term-${parentTabId}`
})

const sleeping = (tabId: string): SleepingAgentSessionRecord => ({
  paneKey: `${tabId}:${LEAF_ID}`,
  tabId,
  worktreeId: WT,
  agent: 'codex',
  providerSession: { key: 'session_id', id: `conversation-${tabId}` },
  prompt: '',
  state: 'done',
  capturedAt: NOW,
  updatedAt: NOW
})

/** A paired client holding a saved session and a host-loss marker for both of the host's tabs. */
function setupClient() {
  const store = createTestStore()
  const apply = (snapshot: RuntimeMobileSessionTabsResult): void =>
    store.setState(applyWebSessionTabsSnapshot(store.getState(), snapshot, ENV, NOW))
  apply(makeSnapshot([surface('kept'), surface('gone')]))
  store.setState({
    sleepingAgentSessionsByPaneKey: {
      [`${KEPT}:${LEAF_ID}`]: sleeping(KEPT),
      [`${GONE}:${LEAF_ID}`]: sleeping(GONE)
    },
    unverifiedPtyLossTabIds: { [KEPT]: true, [GONE]: true }
  })
  const held = () => ({
    sessions: Object.values(store.getState().sleepingAgentSessionsByPaneKey).map((r) => r.tabId),
    markers: Object.keys(store.getState().unverifiedPtyLossTabIds)
  })
  return { apply, held }
}

// #40683: the closed tab's saved agent kept its row in the sidebar.
it('drops the saved session and host-loss marker of a mirror a frame retires', () => {
  const { apply, held } = setupClient()
  apply(makeSnapshot([surface('kept')], { snapshotVersion: 2 }))
  expect(held()).toEqual({ sessions: [KEPT], markers: [KEPT] })
})

it('drops them in a frame-drawn workspace only once the host records the close', () => {
  setFrameDrawnServerWorkspaces(ENV, new Set([WT]))
  const omitted = setupClient()
  omitted.apply(makeSnapshot([surface('kept')], { snapshotVersion: 2 }))
  expect(omitted.held()).toEqual({ sessions: [KEPT, GONE], markers: [KEPT, GONE] })

  resetMirroredTerminalTabsForTests()
  const closed = setupClient()
  closed.apply(
    makeSnapshot([surface('kept')], {
      snapshotVersion: 2,
      closedTerminalSurfaces: [{ parentTabId: 'gone' }]
    })
  )
  expect(closed.held()).toEqual({ sessions: [KEPT], markers: [KEPT] })
})
