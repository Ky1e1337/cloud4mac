import { useEffect, useState } from 'react'

type History = { key: string; ids: string[] }

function read(key: string): History {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]')
    if (Array.isArray(saved))
      return {
        key,
        ids: saved
          .filter((id): id is string => typeof id === 'string' && /^\d+$/.test(id))
          .slice(0, 100),
      }
  } catch {}
  return { key, ids: [] }
}

/** The ids NetEase says this account played, newest first. */
async function fetchServerHistory(uid: string): Promise<string[]> {
  const reply = await window.together.call({
    method: 'userRecord',
    args: { uid, type: '0' },
  })
  if (!reply.ok) return []
  const data = reply.data as Record<string, any> | null
  const root = (data?.body ?? data) as Record<string, any> | null
  const rows = [root?.allData, root?.weekData].find(Array.isArray) ?? []
  return (rows as any[])
    .map((row) => row?.song?.id)
    .filter((id) => id != null && /^\d+$/.test(String(id)))
    .map(String)
}

/**
 * Recently played, from the account rather than from this machine.
 *
 * The local list stays as a complement: NetEase only records a play after the
 * track has run for a while, so the song started a minute ago is here and not
 * there yet. Local entries lead and the server list fills in the rest, which
 * matches what the phone app shows while staying instant.
 */
export function useRecentTracks(uid: string | null, playingId?: string) {
  const key = 'music-party-recent:' + (uid || 'guest')
  const [history, setHistory] = useState(() => read(key))
  const [server, setServer] = useState<{ uid: string | null; ids: string[] }>({
    uid: null,
    ids: [],
  })

  useEffect(() => {
    setHistory((previous) => {
      const current = previous.key === key ? previous : read(key)
      if (!playingId || current.ids[0] === playingId) return current
      return {
        key,
        ids: [playingId, ...current.ids.filter((id) => id !== playingId)].slice(0, 100),
      }
    })
  }, [key, playingId])

  useEffect(() => {
    if (history.key !== key) return
    try {
      localStorage.setItem(key, JSON.stringify(history.ids))
    } catch {}
  }, [history, key])

  useEffect(() => {
    if (!uid) return
    let alive = true
    void fetchServerHistory(uid)
      .then((ids) => {
        if (alive && ids.length) setServer({ uid, ids })
      })
      .catch(() => {
        /* Offline or signed out: the local list still works. */
      })
    return () => {
      alive = false
    }
  }, [uid])

  const local = key === history.key ? history.ids : []
  if (server.uid !== uid || server.ids.length === 0) return local

  const seen = new Set(local)
  const merged = [...local, ...server.ids.filter((id) => !seen.has(id))]
  return merged.slice(0, 100)
}
