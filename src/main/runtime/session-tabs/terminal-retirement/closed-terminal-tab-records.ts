import type { RuntimeMobileSessionTabsSnapshot } from '../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { RuntimeMobileSessionTerminalTab } from '../../../../shared/remote-runtime/session-graph/runtime-mobile-session-tab-contracts'
import { hasClosedTerminalTabRecord } from '../../../../shared/workspace-layout/terminal-surfaces/closed-terminal-tab-tombstones'
import {
  appendClosedTerminalSurfaces,
  dropClosedSurfacesOfListedTabs
} from '../../../../shared/workspace-layout/terminal-surfaces/terminal-retirement-proof-ledger'
import type { WorkspaceSessionState } from '../../../../shared/workspace-session/workspace-session-state-types'
import { workspaceSessionListsTerminalTab } from '../../../../shared/workspace-session/workspace-session-terminal-tab-close'

export type TerminalTabCloseEvidence = {
  session: () => WorkspaceSessionState | null
  /** Whether the host certified the process exited, not merely disconnected. */
  ptyExited: (ptyId: string) => boolean
}

/** Rows of terminal tabs `existing` listed and `next` does not list at all, by tab. */
function droppedTerminalTabs(
  existing: RuntimeMobileSessionTabsSnapshot,
  next: RuntimeMobileSessionTabsSnapshot
): Map<string, RuntimeMobileSessionTerminalTab[]> {
  const listed = new Set(
    next.tabs.flatMap((tab) => (tab.type === 'terminal' ? [tab.parentTabId] : []))
  )
  const dropped = new Map<string, RuntimeMobileSessionTerminalTab[]>()
  for (const tab of existing.tabs) {
    if (tab.type === 'terminal' && !listed.has(tab.parentTabId)) {
      dropped.set(tab.parentTabId, [...(dropped.get(tab.parentTabId) ?? []), tab])
    }
  }
  return dropped
}

function everyPaneExited(
  panes: readonly RuntimeMobileSessionTerminalTab[],
  ptyExited: TerminalTabCloseEvidence['ptyExited']
): boolean {
  return panes.every((pane) => {
    const ptyId = pane.parentLayout?.ptyIdsByLeafId?.[pane.leafId] ?? pane.ptyId
    return ptyId ? ptyExited(ptyId) : false
  })
}

function isListedAnywhere(session: WorkspaceSessionState, tabId: string): boolean {
  return Object.keys(session.tabsByWorktree).some((worktreeId) =>
    workspaceSessionListsTerminalTab(session, worktreeId, tabId)
  )
}

/** Tabs of this worktree with a close tombstone, oldest first so the newest survive the cap. */
function tombstonedTabIds(session: WorkspaceSessionState, worktreeId: string): string[] {
  const tombstones = session.closedTerminalTabTombstonesByTabId ?? {}
  return Object.keys(tombstones)
    .filter((tabId) => hasClosedTerminalTabRecord(tombstones, tabId, worktreeId))
    .sort((a, b) => tombstones[a]!.closedAt - tombstones[b]!.closedAt)
}

/** Records the tabs the host closed, so clients need not infer a close from absence.
 *  Absence alone records nothing: an unsaved or moved tab is just as absent. */
export function recordClosedTerminalTabs(
  snapshot: RuntimeMobileSessionTabsSnapshot,
  existing: RuntimeMobileSessionTabsSnapshot | undefined,
  evidence: TerminalTabCloseEvidence
): RuntimeMobileSessionTabsSnapshot {
  if (existing?.tabs === snapshot.tabs) {
    return snapshot
  }
  // A recreated worktree's rows say nothing about its predecessor's tabs.
  const isRecreated =
    existing?.worktreeInstanceId !== undefined &&
    existing.worktreeInstanceId !== snapshot.worktreeInstanceId
  if (isRecreated) {
    return snapshot
  }
  const dropped = existing ? droppedTerminalTabs(existing, snapshot) : null
  const session = dropped?.size === 0 ? null : evidence.session()
  if (!session) {
    return snapshot
  }
  const tombstoned = tombstonedTabIds(session, snapshot.worktree)
  // A first publication has no predecessor to drop tabs from, so a restarted host replays its saved closes.
  const closedTabIds = dropped
    ? [...dropped].flatMap(([tabId, panes]) =>
        tombstoned.includes(tabId) || everyPaneExited(panes, evidence.ptyExited) ? [tabId] : []
      )
    : tombstoned
  const closed = dropClosedSurfacesOfListedTabs(
    closedTabIds
      .filter((tabId) => !isListedAnywhere(session, tabId))
      .map((parentTabId) => ({ parentTabId })),
    snapshot.tabs
  )
  return closed.length > 0
    ? {
        ...snapshot,
        closedTerminalSurfaces: appendClosedTerminalSurfaces(
          snapshot.closedTerminalSurfaces,
          closed
        )
      }
    : snapshot
}
