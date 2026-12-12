import type { ApolloLink } from '@apollo/client/link'

import { refreshAccessToken } from './authRefreshRequest'

const retriedContextKey = 'authRefreshRetried'
const skippedOperationNames = new Set(['SignIn', 'Logout', 'RefreshToken'])

let inFlightRefresh: {
  version: number
  promise: Promise<string | null>
} | null = null

export function hasAlreadyRetried(operation: ApolloLink.Operation): boolean {
  return operation.getContext()[retriedContextKey] === true
}

export function markRetried(operation: ApolloLink.Operation): void {
  operation.setContext({
    [retriedContextKey]: true,
  })
}

export function isRefreshEligible(
  operation: ApolloLink.Operation,
  hasAccessToken: boolean,
): boolean {
  if (!hasAccessToken || hasAlreadyRetried(operation)) {
    return false
  }

  const operationName = operation.operationName

  return typeof operationName !== 'string' || !skippedOperationNames.has(operationName)
}

export function getOrCreateRefreshPromise(version: number): Promise<string | null> {
  if (inFlightRefresh?.version === version) {
    return inFlightRefresh.promise
  }

  const promise = refreshAccessToken().finally(() => {
    if (inFlightRefresh?.promise === promise) {
      inFlightRefresh = null
    }
  })

  inFlightRefresh = { version, promise }
  return promise
}
