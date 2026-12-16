// VYRA Marketing hub (ZP-1200): what the screens need to know about the go-live switches. Server only.
import type { Db } from './audit'
import { liveAllowedByEnv, serverLiveReason } from './flags'
import { getSettings } from './settings'

export interface HubStatus {
  enabled: true
  /** The owner chose to see only Quick post (and the screens it needs). Nothing else changes. */
  quickPostOnly: boolean
  live: { env: boolean; envReason: string | null; settings: boolean; connectedChannels: number }
}

export async function getHubStatus(db: Db, env: Record<string, string | undefined> = process.env): Promise<HubStatus> {
  const settings = await getSettings(db)
  const connectedChannels = await db.marketingChannel.count({ where: { status: 'CONNECTED', credentialsEnc: { not: null } } })
  return { enabled: true, quickPostOnly: settings.quickPostOnly, live: { env: liveAllowedByEnv(env), envReason: serverLiveReason(env), settings: settings.liveEnabled, connectedChannels } }
}
