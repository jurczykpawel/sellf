import 'server-only'

import { unstable_cache } from 'next/cache'
import { createPublicClient } from '@/lib/supabase/server'

async function fetchPublicIntegrationsConfigFresh() {
  const supabase = createPublicClient()
  const { data, error } = await supabase.rpc('get_public_integrations_config')
  if (error) {
    console.error('Failed to fetch public integrations config', error)
    return null
  }
  return data
}

// Cached cross-request in production only, so tests and dev never see a stale config after a direct update.
const fetchPublicIntegrationsConfig = process.env.NODE_ENV === 'production'
  ? unstable_cache(
      fetchPublicIntegrationsConfigFresh,
      ['integrations-config'],
      { revalidate: 300, tags: ['integrations-config'] },
    )
  : fetchPublicIntegrationsConfigFresh

export async function getPublicIntegrationsConfig() {
  return fetchPublicIntegrationsConfig()
}
