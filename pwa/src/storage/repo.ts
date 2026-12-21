import { db } from './db'
import { toUpload, type GameState } from '../game/engine'
import { normalise, titleCase } from '../players/match'
import type { CachedGroup, DeviceSettings, GroupKey, StoredGame, User } from '../types'
import type { PlaystylesResponse } from '../stats/playstyles'

/** `id` is the game's upload id, fixed at game start so re-saving a finished game is idempotent. */
export type CurrentGame = { groupKey: GroupKey; state: GameState; id?: string }

async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined
}
async function kvSet(key: string, value: unknown): Promise<void> {
  await db.kv.put({ key, value })
}

export const getGroups = (): Promise<CachedGroup[]> => db.groups.toArray()
export const getGroup = (key: GroupKey): Promise<CachedGroup | undefined> => db.groups.get(key)

export async function createLocalGroup(name: string, maxPenaltyPoints: number): Promise<CachedGroup> {
  const user = await getUser()
  const group: CachedGroup = {
    key: `local:${crypto.randomUUID()}`,
    kind: 'local',
    name,
    creator: user?.username ?? '',
    maxPenaltyPoints,
    playerNames: [],
    pendingPlayers: [],
  }
  await db.groups.add(group)
  return group
}

export async function renameLocalGroup(key: GroupKey, name: string): Promise<void> {
  await db.groups.update(key, { name })
}

export async function deleteLocalGroup(key: GroupKey): Promise<void> {
  if (!key.startsWith('local:')) throw new Error('Only local groups can be deleted')
  await db.transaction('rw', db.groups, db.games, async () => {
    await db.games.where('groupKey').equals(key).delete()
    await db.groups.delete(key)
  })
}

export async function getGames(key: GroupKey): Promise<StoredGame[]> {
  const games = await db.games.where('groupKey').equals(key).toArray()
  return games.sort((a, b) => (a.started_at < b.started_at ? 1 : a.started_at > b.started_at ? -1 : 0))
}

const movedKey = (key: GroupKey) => `moved:${key}`

/** Remembers that an approved local group became a server group, for screens and games still using the old key. */
export async function setGroupMoved(from: GroupKey, to: GroupKey): Promise<void> {
  await kvSet(movedKey(from), to)
}

/** The key a group has now: the server key when it was a local group that has been approved since. */
export async function resolveGroupKey(key: GroupKey): Promise<GroupKey> {
  return (await kvGet<GroupKey>(movedKey(key))) ?? key
}

/**
 * Stores a finished game (and queues it for upload for server groups) and clears the current game,
 * all in one transaction. Depends only on the key, not on the group row, so a group that vanished
 * mid-game cannot lose the result. Saving the same id again returns the stored game.
 */
export async function saveFinishedGame(startKey: GroupKey, state: GameState, user: User, gameId?: string): Promise<StoredGame> {
  const id = gameId ?? crypto.randomUUID()
  return db.transaction('rw', db.games, db.outbox, db.groups, db.kv, async () => {
    const existing = await db.games.get(id)
    if (existing) {
      await db.kv.delete('currentGame')
      return existing
    }
    const key = await resolveGroupKey(startKey)
    const serverId = key.startsWith('server:') ? Number(key.slice('server:'.length)) : null
    const upload = toUpload(state, id, serverId ?? 0)
    const game: StoredGame = { ...upload, group_id: serverId ?? 0, recorded_by: user.username, groupKey: key }
    if (serverId === null && !(await db.groups.get(key))) {
      // The local group was deleted mid-game: recreate a stub so the game stays visible.
      await db.groups.add({
        key,
        kind: 'local',
        name: 'Herstelde groep',
        creator: user.username,
        maxPenaltyPoints: state.maxPenaltyPoints,
        playerNames: [...state.players],
        pendingPlayers: [],
      })
    }
    await db.games.add(game)
    if (serverId !== null) await db.outbox.add({ id, groupKey: key, upload, status: 'pending' })
    await db.kv.delete('currentGame')
    return game
  })
}

export async function deleteLocalGame(id: string): Promise<void> {
  const game = await db.games.get(id)
  if (!game) return
  if (!game.groupKey.startsWith('local:')) throw new Error('Only games of local groups can be deleted')
  await db.games.delete(id)
}

export async function addPlayerName(key: GroupKey, name: string): Promise<'added' | 'exists'> {
  return db.transaction('rw', db.groups, async () => {
    const group = await db.groups.get(key)
    if (!group) throw new Error(`Unknown group ${key}`)
    const clean = titleCase(name)
    const n = normalise(clean)
    if (group.playerNames.some((p) => normalise(p) === n)) return 'exists'
    await db.groups.update(key, { playerNames: [...group.playerNames, clean] })
    return 'added'
  })
}

/** Adds a name to both playerNames and pendingPlayers (offline add on a server group). */
export async function addPendingPlayer(key: GroupKey, name: string): Promise<void> {
  await db.transaction('rw', db.groups, async () => {
    const group = await db.groups.get(key)
    if (!group) throw new Error(`Unknown group ${key}`)
    const clean = titleCase(name)
    const n = normalise(clean)
    const playerNames = group.playerNames.some((p) => normalise(p) === n) ? group.playerNames : [...group.playerNames, clean]
    const pendingPlayers = group.pendingPlayers.some((p) => normalise(p) === n)
      ? group.pendingPlayers
      : [...group.pendingPlayers, clean]
    await db.groups.update(key, { playerNames, pendingPlayers })
  })
}

export async function getCurrentGame(): Promise<CurrentGame | null> {
  return (await kvGet<CurrentGame>('currentGame')) ?? null
}
export async function setCurrentGame(v: CurrentGame | null): Promise<void> {
  if (v === null) await db.kv.delete('currentGame')
  else await kvSet('currentGame', v)
}

export const DEFAULT_SETTINGS: DeviceSettings = { confirmPenalty: false, showRematch: true, keepScreenOn: true }

/** Stored settings merged over the defaults, so options added later get their default on existing installs. */
export async function getSettings(): Promise<DeviceSettings> {
  return { ...DEFAULT_SETTINGS, ...(await kvGet<Partial<DeviceSettings>>('settings')) }
}
export const setSettings = (s: DeviceSettings): Promise<void> => kvSet('settings', s)

export async function getToken(): Promise<string | null> {
  return (await kvGet<string>('token')) ?? null
}
export const setToken = (t: string): Promise<void> => kvSet('token', t)

export async function getUser(): Promise<User | null> {
  return (await kvGet<User>('user')) ?? null
}
export const setUser = (u: User): Promise<void> => kvSet('user', u)

/** Logs out: drops token, user and etag; keeps groups, games and outbox. */
export async function clearAuth(): Promise<void> {
  await db.kv.bulkDelete(['token', 'user', 'etag'])
  // Group data of the previous account must not survive on a shared phone.
  await db.kv.where('key').startsWith('playstyles').delete()
}

export async function getCachedPlaystyles(key: GroupKey): Promise<PlaystylesResponse | undefined> {
  return kvGet<PlaystylesResponse>(`playstyles:${key}`)
}

export async function cachePlaystyles(key: GroupKey, r: PlaystylesResponse): Promise<void> {
  await kvSet(`playstyles:${key}`, r)
}

/** The cut-off of the last snapshot the player opened, for the "new playstyles" notice. */
export async function getPlaystylesSeen(key: GroupKey): Promise<string | undefined> {
  return kvGet<string>(`playstylesSeen:${key}`)
}

export async function setPlaystylesSeen(key: GroupKey, cutoff: string): Promise<void> {
  await kvSet(`playstylesSeen:${key}`, cutoff)
}

export async function forgetPlaystyles(key: GroupKey): Promise<void> {
  await db.kv.bulkDelete([`playstyles:${key}`, `playstylesSeen:${key}`])
}

export async function setLocalMaxPenalty(key: GroupKey, maxPenaltyPoints: number): Promise<void> {
  await db.groups.update(key, { maxPenaltyPoints })
}
