import { Observable } from '@apollo/client/core'
import { ServerError } from '@apollo/client/errors'
import { ApolloLink } from '@apollo/client/link'
import { parse } from 'graphql'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  clearAccessToken,
  getAccessToken,
  setAccessToken,
  subscribeAuthSessionExpired,
} from '@/shared/lib/auth'

const refreshRequestMocks = vi.hoisted(() => ({
  refreshAccessToken: vi.fn<() => Promise<string | null>>(),
}))

vi.mock('../authRefreshRequest', () => ({
  refreshAccessToken: refreshRequestMocks.refreshAccessToken,
}))

import { authLink } from '../authLink'
import { errorLink } from '../errorLink'

const createServerError = (statusCode: number): ServerError => {
  return new ServerError(`HTTP ${statusCode}`, {
    bodyText: '',
    response: new Response('', { status: statusCode }),
  })
}

type Deferred<T> = {
  promise: Promise<T>
  reject: (error: unknown) => void
  resolve: (value: T) => void
}

const createDeferred = <T>(): Deferred<T> => {
  let rejectDeferred: Deferred<T>['reject'] | null = null
  let resolveDeferred: Deferred<T>['resolve'] | null = null

  const promise = new Promise<T>((resolve, reject) => {
    resolveDeferred = resolve
    rejectDeferred = reject
  })

  if (!resolveDeferred || !rejectDeferred) {
    throw new Error('Failed to create deferred promise.')
  }

  return {
    promise,
    reject: rejectDeferred,
    resolve: resolveDeferred,
  }
}

const createExecuteContext = (): ApolloLink.ExecuteContext => {
  return {
    client: {
      queryManager: {
        incrementalHandler: {
          extractErrors: () => undefined,
          isIncrementalResult: () => false,
        },
      },
    },
  } as unknown as ApolloLink.ExecuteContext
}

const executeLink = <TData>(
  link: ApolloLink,
  operationName: string,
  context?: Record<string, unknown>,
  operationType = 'query',
): Promise<TData> => {
  return new Promise<TData>((resolve, reject) => {
    ApolloLink.execute(
      link,
      {
        context,
        query: parse(`
          ${operationType} ${operationName} {
            me {
              id
            }
          }
        `),
      },
      createExecuteContext(),
    ).subscribe({
      error: reject,
      next: (result) => {
        resolve(result.data as TData)
      },
    })
  })
}

const createRetryableLink = () => {
  let requestCount = 0

  const link = ApolloLink.from([
    errorLink,
    authLink,
    new ApolloLink(() => {
      requestCount += 1

      return new Observable<ApolloLink.Result>((observer) => {
        if (requestCount === 1) {
          observer.error(createServerError(401))

          return
        }

        observer.next({
          data: {
            me: {
              id: 'user-id',
            },
          },
        })
        observer.complete()
      })
    }),
  ])

  return {
    getRequestCount: () => requestCount,
    link,
  }
}

const createDeferredTransport = (initialRequestCount: number, retryStatus?: number) => {
  const requests: Array<{
    authorization: string | undefined
    name: string | undefined
    reject: (status: number) => void
  }> = []
  const link = ApolloLink.from([
    errorLink,
    authLink,
    new ApolloLink(
      (operation) =>
        new Observable<ApolloLink.Result>((observer) => {
          const response = createDeferred<number>()
          requests.push({
            authorization: operation.getContext().headers?.authorization,
            name: operation.operationName,
            reject: response.resolve,
          })

          if (requests.length <= initialRequestCount) {
            void response.promise.then((status) => observer.error(createServerError(status)))
          } else if (retryStatus) {
            observer.error(createServerError(retryStatus))
          } else {
            observer.next({ data: { me: { id: 'user-id' } } })
            observer.complete()
          }
        }),
    ),
  ])
  return { link, requests }
}

describe('errorLink refresh-on-401 behavior', () => {
  let authSessionExpiredCount = 0
  let unsubscribeAuthSessionExpired: (() => void) | null = null

  beforeEach(() => {
    authSessionExpiredCount = 0
    clearAccessToken()
    refreshRequestMocks.refreshAccessToken.mockReset()
    unsubscribeAuthSessionExpired = subscribeAuthSessionExpired(() => {
      authSessionExpiredCount += 1
    })
  })

  afterEach(() => {
    unsubscribeAuthSessionExpired?.()
    unsubscribeAuthSessionExpired = null
    clearAccessToken()
  })

  it('refreshes access token and retries an eligible 401 operation', async () => {
    setAccessToken('stale-access-token')
    refreshRequestMocks.refreshAccessToken.mockResolvedValueOnce('new-access-token')
    const { getRequestCount, link } = createRetryableLink()

    await expect(executeLink(link, 'Me')).resolves.toEqual({
      me: {
        id: 'user-id',
      },
    })

    expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(getAccessToken()).toBe('new-access-token')
    expect(getRequestCount()).toBe(2)
    expect(authSessionExpiredCount).toBe(0)
  })

  it('refreshes and retries InitiateUploadBatch for extensions.code UNAUTHENTICATED', async () => {
    const variables = {
      input: [
        {
          clientUploadId: 'client-upload-id',
          mimeType: 'JPEG',
          originalName: 'photo.jpg',
          purpose: 'POST_IMAGE',
          size: 1024,
        },
      ],
    }
    const receivedAuthorizationHeaders: Array<string | undefined> = []
    const receivedVariables: unknown[] = []
    let requestCount = 0

    setAccessToken('stale-access-token')
    refreshRequestMocks.refreshAccessToken.mockResolvedValueOnce('new-access-token')

    const link = ApolloLink.from([
      errorLink,
      authLink,
      new ApolloLink((operation) => {
        requestCount += 1
        receivedVariables.push(operation.variables)

        const headers = operation.getContext().headers as Record<string, string> | undefined

        receivedAuthorizationHeaders.push(headers?.authorization)

        return new Observable<ApolloLink.Result>((observer) => {
          if (requestCount === 1) {
            const gatewayAuthError = {
              extensions: {
                code: 'UNAUTHENTICATED',
                statusCode: 401,
              },
              message: 'Invalid or expired token',
            }

            observer.next({
              data: null,
              errors: [gatewayAuthError],
            })
            observer.complete()

            return
          }

          observer.next({
            data: {
              initiateUploadBatch: [
                {
                  clientUploadId: 'client-upload-id',
                  expiresAt: '2026-08-13T12:00:00.000Z',
                  fileId: 'file-id',
                  uploadUrl: 'https://storage.example/upload',
                },
              ],
            },
          })
          observer.complete()
        })
      }),
    ])

    const result = new Promise<Record<string, unknown>>((resolve, reject) => {
      ApolloLink.execute(
        link,
        {
          query: parse(`
            mutation InitiateUploadBatch($input: [InitiateUploadInput!]!) {
              initiateUploadBatch(input: $input) {
                clientUploadId
              }
            }
          `),
          variables,
        },
        createExecuteContext(),
      ).subscribe({
        error: reject,
        next: ({ data }) => resolve(data as Record<string, unknown>),
      })
    })

    await expect(result).resolves.toEqual({
      initiateUploadBatch: [
        {
          clientUploadId: 'client-upload-id',
          expiresAt: '2026-08-13T12:00:00.000Z',
          fileId: 'file-id',
          uploadUrl: 'https://storage.example/upload',
        },
      ],
    })
    expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(requestCount).toBe(2)
    expect(receivedVariables).toEqual([variables, variables])
    expect(receivedAuthorizationHeaders).toEqual([
      'Bearer stale-access-token',
      'Bearer new-access-token',
    ])
    expect(getAccessToken()).toBe('new-access-token')
    expect(authSessionExpiredCount).toBe(0)
  })

  it('rejects concurrent operations without resending the stale bearer when refresh fails', async () => {
    const refresh = createDeferred<string | null>()
    setAccessToken('stale-access-token')
    refreshRequestMocks.refreshAccessToken.mockReturnValueOnce(refresh.promise)
    const { link, requests } = createDeferredTransport(2, 401)
    const results = Promise.allSettled([executeLink(link, 'Me'), executeLink(link, 'OtherQuery')])
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    requests[0].reject(401)
    requests[1].reject(401)
    await vi.waitFor(() => expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1))

    refresh.resolve(null)

    expect(await results).toEqual([
      { status: 'rejected', reason: expect.objectContaining({ statusCode: 401 }) },
      { status: 'rejected', reason: expect.objectContaining({ statusCode: 401 }) },
    ])
    expect(requests.map((request) => request.authorization)).toEqual([
      'Bearer stale-access-token',
      'Bearer stale-access-token',
    ])
    expect(getAccessToken()).toBeNull()
    expect(authSessionExpiredCount).toBe(1)
  })

  it.each([401, 403])(
    'ignores a late %s for a mutation sent by a previous session',
    async (status) => {
      setAccessToken('session-a')
      const { link, requests } = createDeferredTransport(1)
      refreshRequestMocks.refreshAccessToken.mockResolvedValue('refreshed-session-b')
      const result = executeLink(link, 'UpdateProfile', undefined, 'mutation').catch(
        (error: unknown) => error,
      )
      await vi.waitFor(() => expect(requests).toHaveLength(1))

      setAccessToken('session-b')
      requests[0].reject(status)

      expect(await result).toMatchObject({ statusCode: status })
      expect(refreshRequestMocks.refreshAccessToken).not.toHaveBeenCalled()
      expect(requests.map((request) => request.authorization)).toEqual(['Bearer session-a'])
      expect(getAccessToken()).toBe('session-b')
      expect(authSessionExpiredCount).toBe(0)
    },
  )

  it.each([
    ['replacement session', 'session-b'],
    ['same-account sign-in', 'session-a'],
    ['logout', null],
  ])('ignores a failed refresh after %s', async (_, nextToken) => {
    const refresh = createDeferred<string | null>()
    refreshRequestMocks.refreshAccessToken.mockReturnValueOnce(refresh.promise)
    setAccessToken('session-a')
    const { link, requests } = createDeferredTransport(1, 401)
    const result = executeLink(link, 'Me').catch((error: unknown) => error)
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    requests[0].reject(401)
    await vi.waitFor(() => expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1))

    if (nextToken === null) {
      clearAccessToken()
    } else {
      setAccessToken(nextToken)
    }
    refresh.resolve(null)

    expect(await result).toMatchObject({ statusCode: 401 })
    expect(requests).toHaveLength(1)
    expect(getAccessToken()).toBe(nextToken)
    expect(authSessionExpiredCount).toBe(0)
  })

  it('keeps a new session refresh in flight when the previous session refresh settles', async () => {
    const oldRefresh = createDeferred<string | null>()
    const newRefresh = createDeferred<string | null>()
    refreshRequestMocks.refreshAccessToken
      .mockReturnValueOnce(oldRefresh.promise)
      .mockReturnValueOnce(newRefresh.promise)
      .mockResolvedValue(null)
    const { link, requests } = createDeferredTransport(3)

    setAccessToken('session-a')
    const oldResult = executeLink(link, 'OldMutation', undefined, 'mutation').catch(
      (error: unknown) => error,
    )
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    requests[0].reject(401)
    await vi.waitFor(() => expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1))

    setAccessToken('session-b')
    const newResult = executeLink(link, 'NewQuery').catch((error: unknown) => error)
    await vi.waitFor(() => expect(requests).toHaveLength(2))
    requests[1].reject(401)
    await vi.waitFor(() => expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(2))

    oldRefresh.resolve('refreshed-session-a')
    expect(await oldResult).toMatchObject({ statusCode: 401 })
    expect(getAccessToken()).toBe('session-b')

    const otherResult = executeLink(link, 'OtherQuery').catch((error: unknown) => error)
    await vi.waitFor(() => expect(requests).toHaveLength(3))
    requests[2].reject(401)
    newRefresh.resolve('refreshed-session-b')

    expect(await Promise.all([newResult, otherResult])).toEqual([
      { me: { id: 'user-id' } },
      { me: { id: 'user-id' } },
    ])
    expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(2)
    expect(requests.map(({ name, authorization }) => [name, authorization])).toEqual([
      ['OldMutation', 'Bearer session-a'],
      ['NewQuery', 'Bearer session-b'],
      ['OtherQuery', 'Bearer session-b'],
      ['NewQuery', 'Bearer refreshed-session-b'],
      ['OtherQuery', 'Bearer refreshed-session-b'],
    ])
    expect(getAccessToken()).toBe('refreshed-session-b')
    expect(authSessionExpiredCount).toBe(0)
  })

  it('returns the retry error after one retry with the refreshed bearer', async () => {
    const refresh = createDeferred<string | null>()
    setAccessToken('stale-access-token')
    refreshRequestMocks.refreshAccessToken.mockReturnValueOnce(refresh.promise)
    const { link, requests } = createDeferredTransport(1, 401)
    const result = executeLink(link, 'Me').catch((error: unknown) => error)
    await vi.waitFor(() => expect(requests).toHaveLength(1))
    requests[0].reject(401)
    await vi.waitFor(() => expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1))

    refresh.resolve('new-access-token')

    expect(await result).toMatchObject({ statusCode: 401 })
    expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(requests.map((request) => request.authorization)).toEqual([
      'Bearer stale-access-token',
      'Bearer new-access-token',
    ])
  })

  it('retries only once when an operation reports multiple auth errors before refresh settles', async () => {
    const refresh = createDeferred<string | null>()
    const retry = createDeferred<ApolloLink.Result>()
    const transport = vi.fn(
      () =>
        new Observable<ApolloLink.Result>((observer) => {
          if (transport.mock.calls.length === 1) {
            observer.next({
              errors: [{ message: 'Unauthorized', extensions: { code: 'UNAUTHENTICATED' } }],
            })
            observer.error(createServerError(401))
            return
          }

          void retry.promise.then((result) => {
            observer.next(result)
            observer.complete()
          })
        }),
    )
    setAccessToken('stale-access-token')
    refreshRequestMocks.refreshAccessToken.mockReturnValueOnce(refresh.promise)
    const link = ApolloLink.from([errorLink, authLink, new ApolloLink(transport)])
    const result = executeLink(link, 'Me')
    await vi.waitFor(() => expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1))

    refresh.resolve('new-access-token')
    retry.resolve({ data: { me: { id: 'user-id' } } })

    await expect(result).resolves.toEqual({ me: { id: 'user-id' } })
    expect(transport).toHaveBeenCalledTimes(2)
  })

  it('shares one refresh request across simultaneous 401 operations', async () => {
    const deferredRefresh = createDeferred<string | null>()
    let requestCount = 0

    setAccessToken('stale-access-token')
    refreshRequestMocks.refreshAccessToken.mockReturnValueOnce(deferredRefresh.promise)

    const link = ApolloLink.from([
      errorLink,
      authLink,
      new ApolloLink(() => {
        requestCount += 1
        const currentRequestCount = requestCount

        return new Observable<ApolloLink.Result>((observer) => {
          if (currentRequestCount <= 2) {
            observer.error(createServerError(401))

            return
          }

          observer.next({
            data: {
              me: {
                id: `user-id-${currentRequestCount}`,
              },
            },
          })
          observer.complete()
        })
      }),
    ])

    const firstRequest = executeLink<{ me: { id: string } }>(link, 'Me')
    const secondRequest = executeLink<{ me: { id: string } }>(link, 'Me')

    await vi.waitFor(() => {
      expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1)
    })

    deferredRefresh.resolve('new-access-token')

    await expect(firstRequest).resolves.toEqual({
      me: {
        id: 'user-id-3',
      },
    })
    await expect(secondRequest).resolves.toEqual({
      me: {
        id: 'user-id-4',
      },
    })

    expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1)
    expect(getAccessToken()).toBe('new-access-token')
    expect(requestCount).toBe(4)
    expect(authSessionExpiredCount).toBe(0)
  })

  it('does not restore token or retry when session is cleared during refresh', async () => {
    const deferredRefresh = createDeferred<string | null>()
    let requestCount = 0

    setAccessToken('stale-access-token')
    refreshRequestMocks.refreshAccessToken.mockReturnValueOnce(deferredRefresh.promise)

    const link = ApolloLink.from([
      errorLink,
      authLink,
      new ApolloLink(() => {
        requestCount += 1

        return new Observable<ApolloLink.Result>((observer) => {
          observer.error(createServerError(401))
        })
      }),
    ])

    const request = executeLink(link, 'Me')

    await vi.waitFor(() => {
      expect(refreshRequestMocks.refreshAccessToken).toHaveBeenCalledTimes(1)
    })

    clearAccessToken()
    deferredRefresh.resolve('new-access-token')

    await expect(request).rejects.toMatchObject({
      statusCode: 401,
    })

    expect(getAccessToken()).toBeNull()
    expect(requestCount).toBe(1)
    expect(authSessionExpiredCount).toBe(0)
  })

  it('skips refresh and invalidates session when there is no access token', async () => {
    const { getRequestCount, link } = createRetryableLink()

    await expect(executeLink(link, 'Me')).rejects.toMatchObject({
      statusCode: 401,
    })

    expect(refreshRequestMocks.refreshAccessToken).not.toHaveBeenCalled()
    expect(getRequestCount()).toBe(1)
    expect(authSessionExpiredCount).toBe(1)
  })

  it.each(['SignIn', 'Logout', 'RefreshToken'])(
    'skips refresh and invalidates session for %s operation',
    async (operationName) => {
      setAccessToken('stale-access-token')
      const { getRequestCount, link } = createRetryableLink()

      await expect(executeLink(link, operationName)).rejects.toMatchObject({
        statusCode: 401,
      })

      expect(refreshRequestMocks.refreshAccessToken).not.toHaveBeenCalled()
      expect(getRequestCount()).toBe(1)
      expect(getAccessToken()).toBeNull()
      expect(authSessionExpiredCount).toBe(1)
    },
  )

  it('skips refresh and invalidates session for already retried operation', async () => {
    setAccessToken('stale-access-token')
    const { getRequestCount, link } = createRetryableLink()

    await expect(executeLink(link, 'Me', { authRefreshRetried: true })).rejects.toMatchObject({
      statusCode: 401,
    })

    expect(refreshRequestMocks.refreshAccessToken).not.toHaveBeenCalled()
    expect(getRequestCount()).toBe(1)
    expect(getAccessToken()).toBeNull()
    expect(authSessionExpiredCount).toBe(1)
  })

  it('passes non-auth errors through without refresh or invalidation', async () => {
    setAccessToken('current-access-token')

    const link = ApolloLink.from([
      errorLink,
      authLink,
      new ApolloLink(() => {
        return new Observable<ApolloLink.Result>((observer) => {
          observer.error(createServerError(500))
        })
      }),
    ])

    await expect(executeLink(link, 'Me')).rejects.toMatchObject({
      statusCode: 500,
    })

    expect(refreshRequestMocks.refreshAccessToken).not.toHaveBeenCalled()
    expect(getAccessToken()).toBe('current-access-token')
    expect(authSessionExpiredCount).toBe(0)
  })
})
