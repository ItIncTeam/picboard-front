'use client'

import { useEffect, useState } from 'react'

import { getProfileCities, getProfileCountries } from '../api/profileLocationApi'

type Locations = Awaited<ReturnType<typeof getProfileCountries>>

export function useProfileLocationLookup(enabled: boolean, countryId?: string, search = '') {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<{
    key: string
    locations: Locations | null
  }>()
  const key = JSON.stringify([countryId, search, attempt])
  const current = result?.key === key ? result : undefined

  useEffect(() => {
    if (!enabled) return

    let active = true
    const load = async () => {
      try {
        const locations = countryId
          ? await getProfileCities(countryId, search)
          : await getProfileCountries()
        if (active) setResult({ key, locations })
      } catch {
        if (active) setResult({ key, locations: null })
      }
    }

    const timer = setTimeout(() => void load(), countryId && search ? 250 : 0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [countryId, enabled, key, search])

  return {
    locations: enabled ? (current?.locations ?? []) : [],
    loading: enabled && !current,
    failed: enabled && current?.locations === null,
    retry: () => setAttempt((previous) => previous + 1),
  }
}
