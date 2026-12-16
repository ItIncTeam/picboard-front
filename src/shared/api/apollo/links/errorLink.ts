import { Observable } from '@apollo/client/core'
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors'
import type { ApolloLink } from '@apollo/client/link'
import { ErrorLink } from '@apollo/client/link/error'

import {
  clearAccessToken,
  getAccessToken,
  getTokenVersion,
  notifyAuthSessionExpired,
  setAccessToken,
} from '@/shared/lib/auth'

import {
  getOrCreateRefreshPromise,
  hasAlreadyRetried,
  isRefreshEligible,
  markRetried,
} from './authRefreshQueue'

const authErrorCodes = new Set(['UNAUTHENTICATED', 'FORBIDDEN'])
const refreshableAuthErrorCodes = new Set(['UNAUTHENTICATED'])

const invalidateAuthSession = (): void => {
  clearAccessToken()
  notifyAuthSessionExpired()
}

const getGraphQLErrorCode = (graphQLError: CombinedGraphQLErrors['errors'][number]): unknown => {
  return graphQLError.extensions?.code
}

const hasAuthGraphQLError = (error: unknown): boolean => {
  if (!CombinedGraphQLErrors.is(error)) {
    return false
  }

  return error.errors.some((graphQLError) => {
    const code = getGraphQLErrorCode(graphQLError)

    return typeof code === 'string' && authErrorCodes.has(code)
  })
}

const hasRefreshableGraphQLError = (error: unknown): boolean => {
  if (!CombinedGraphQLErrors.is(error)) {
    return false
  }

  return error.errors.some((graphQLError) => {
    const code = getGraphQLErrorCode(graphQLError)

    return typeof code === 'string' && refreshableAuthErrorCodes.has(code)
  })
}

const hasAuthNetworkError = (error: unknown): boolean => {
  return ServerError.is(error) && (error.statusCode === 401 || error.statusCode === 403)
}

const hasRefreshableNetworkError = (error: unknown): boolean => {
  return ServerError.is(error) && error.statusCode === 401
}

const hasAuthError = (error: unknown): boolean => {
  return hasAuthGraphQLError(error) || hasAuthNetworkError(error)
}

const hasRefreshableAuthError = (error: unknown): boolean => {
  return hasRefreshableGraphQLError(error) || hasRefreshableNetworkError(error)
}

export const errorLink = new ErrorLink(({ error, forward, operation }) => {
  const version = getTokenVersion()
  if (operation.getContext().authSessionVersion !== version || !hasAuthError(error)) {
    return
  }

  const accessToken = getAccessToken()

  if (hasRefreshableAuthError(error) && isRefreshEligible(operation, Boolean(accessToken))) {
    return new Observable<ApolloLink.Result>((observer) => {
      let retrySubscription: { unsubscribe: () => void } | null = null
      let isActive = true

      void getOrCreateRefreshPromise(version).then((token) => {
        if (!isActive || hasAlreadyRetried(operation)) {
          return
        }

        if (getTokenVersion() !== version) {
          observer.error(error)
          return
        }

        if (!token) {
          invalidateAuthSession()
          observer.error(error)
          return
        }

        setAccessToken(token, version)
        markRetried(operation)
        retrySubscription = forward(operation).subscribe(observer)
      })

      return () => {
        isActive = false
        retrySubscription?.unsubscribe()
      }
    })
  }

  invalidateAuthSession()
})
