import { removePaneKeys } from '@/store/slices/agent-status/pane-authority/agent-status-pane-keyed-records'
import { omitUnverifiedPtyLossTabIds } from '@/store/terminals/pty/terminal-unverified-pty-loss'
import { withoutSleepingSessionsOfTab } from '@/store/terminals/retirement/sleeping-session-tab-retirement'
import type { AppState } from '@/store/types'
import type { WebSessionTabsSyncState } from '../state'
import { isMirroredTerminalSurfaceId } from '../tab-projection/terminal-surfaces'

type SessionRecords = Pick<
  WebSessionTabsSyncState,
  'sleepingAgentSessionsByPaneKey' | 'unverifiedPtyLossTabIds'
>

/** closeTab's saved-session and host-loss cleanup, for mirrors whose tab the host closed. */
export function buildClosedMirrorSessionRecordsPatch(
  state: SessionRecords,
  /** It may already have dropped or rewritten saved sessions. */
  agentStatusPatch: SessionRecords | null,
  nextTabsByWorktree: AppState['tabsByWorktree'],
  closedTabIds: readonly string[],
  /** A tab id other owners share: only these panes of it are this host's. */
  scopedPaneKeysByTabId: ReadonlyMap<string, ReadonlySet<string>>
): SessionRecords | null {
  const isHeld = (tabId: string): boolean =>
    Object.values(nextTabsByWorktree).some((tabs) => tabs?.some((tab) => tab.id === tabId))
  const gone = closedTabIds.filter((tabId) => isMirroredTerminalSurfaceId(tabId) && !isHeld(tabId))
  if (gone.length === 0) {
    return null
  }
  const { unverifiedPtyLossTabIds } = state
  const sleepingAgentSessionsByPaneKey =
    agentStatusPatch?.sleepingAgentSessionsByPaneKey ?? state.sleepingAgentSessionsByPaneKey
  const patch: SessionRecords = {}
  if (sleepingAgentSessionsByPaneKey) {
    let next = sleepingAgentSessionsByPaneKey
    for (const tabId of gone) {
      const paneKeys = scopedPaneKeysByTabId.get(tabId)
      next = paneKeys ? removePaneKeys(next, paneKeys) : withoutSleepingSessionsOfTab(next, tabId)
    }
    if (next !== sleepingAgentSessionsByPaneKey) {
      patch.sleepingAgentSessionsByPaneKey = next
    }
  }
  if (unverifiedPtyLossTabIds) {
    const next = omitUnverifiedPtyLossTabIds(unverifiedPtyLossTabIds, gone)
    if (next !== unverifiedPtyLossTabIds) {
      patch.unverifiedPtyLossTabIds = next
    }
  }
  return Object.keys(patch).length > 0 ? patch : null
}
