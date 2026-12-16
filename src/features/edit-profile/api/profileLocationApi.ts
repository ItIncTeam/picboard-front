import { gql } from '@apollo/client'

import { apolloClient } from '@/shared/api'

type Location = { id: string; name: string; nameRu: string | null }

const countriesQuery = gql`
  query ProfileCountries {
    countries {
      id
      name
      nameRu
    }
  }
`

const citiesQuery = gql`
  query ProfileCities($countryId: ID!, $search: String, $limit: Int!) {
    cities(countryId: $countryId, search: $search, limit: $limit) {
      id
      name
      nameRu
    }
  }
`

export async function getProfileCountries(): Promise<Location[]> {
  const { data } = await apolloClient.query<{ countries: Location[] }>({
    query: countriesQuery,
    fetchPolicy: 'cache-first',
  })
  if (!data) throw new Error('Failed to load countries.')
  return data.countries
}

export async function getProfileCities(countryId: string, search: string): Promise<Location[]> {
  const { data } = await apolloClient.query<
    { cities: Location[] },
    { countryId: string; search?: string; limit: number }
  >({
    query: citiesQuery,
    variables: { countryId, search: search || undefined, limit: 20 },
    fetchPolicy: 'no-cache',
  })
  if (!data) throw new Error('Failed to load cities.')
  return data.cities
}
