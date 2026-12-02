import { ApolloClient, ApolloLink, InMemoryCache, Observable } from '@apollo/client/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  FeedQueryData,
  PostConnection,
  PostEntity,
  ProfilePostsQueryData,
  ProfilePostsQueryVariables,
} from '@/entities/post'

const { revalidatePublicHome } = vi.hoisted(() => ({
  revalidatePublicHome: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/entities/post/server', () => ({
  revalidatePublicHome,
}))

function createPost(id: string, ownerId = 'owner-1'): PostEntity {
  return {
    __typename: 'PostEntity',
    attachments: [],
    author: {
      __typename: 'User',
      avatar: null,
      displayName: null,
      id: ownerId,
      profilePictureFileId: null,
      username: 'owner',
    },
    createdAt: '2026-08-31T12:00:00.000Z',
    description: id,
    id,
    ownerId,
    updatedAt: '2026-08-31T12:00:00.000Z',
  } as PostEntity
}

function createConnection(postIds: string[], ownerId = 'owner-1'): PostConnection {
  return {
    edges: postIds.map((id) => ({
      cursor: `cursor-${id}`,
      node: createPost(id, ownerId),
    })),
    pageInfo: {
      endCursor: postIds.at(-1) ? `cursor-${postIds.at(-1)}` : null,
      hasNextPage: false,
      startCursor: postIds[0] ? `cursor-${postIds[0]}` : null,
    },
  }
}

function isFeedOperation(variables: Record<string, unknown> | undefined): boolean {
  return !variables || !('input' in variables)
}

async function waitFor(assertion: () => void): Promise<void> {
  let lastError: unknown

  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      assertion()
      return
    } catch (error) {
      lastError = error
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }

  throw lastError
}

async function loadWithClient(client: ApolloClient) {
  vi.resetModules()
  vi.doMock('@/shared/api', () => ({ apolloClient: client }))

  const postApi = await import('@/entities/post')
  const { synchronizeCreatedPost } = await import('./synchronizeCreatedPost')
  const { synchronizeDeletedPost } =
    await import('@/features/delete-post/model/synchronizeDeletedPost')
  const { synchronizeUpdatedPost } =
    await import('@/features/edit-post/model/synchronizeUpdatedPost')

  return {
    ...postApi,
    synchronizeCreatedPost,
    synchronizeDeletedPost,
    synchronizeUpdatedPost,
  }
}

describe('post synchronization with real Apollo cache', () => {
  beforeEach(() => {
    revalidatePublicHome.mockClear()
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
  })

  it('updates feed and owner profile immediately after create', async () => {
    let feedRequests = 0
    let profileRequests = 0
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          if (isFeedOperation(operation.variables)) {
            feedRequests += 1
            observer.next({
              data: {
                feed: [createPost(feedRequests === 1 ? 'existing-feed-post' : 'new-feed-post')],
                usersCount: feedRequests,
              } satisfies FeedQueryData,
            })
            observer.complete()
            return
          }

          profileRequests += 1
          observer.next({
            data: {
              profilePosts: createConnection(
                profileRequests === 1 ? ['existing-profile-post'] : ['new-profile-post'],
              ),
            } satisfies ProfilePostsQueryData,
          })
          observer.complete()
        })
      }),
    })

    const { feed, feedQuery, profilePosts, profilePostsQuery, synchronizeCreatedPost } =
      await loadWithClient(client)

    await feed()
    await profilePosts({ first: 8, userId: 'owner-1' })

    expect(client.readQuery<FeedQueryData>({ query: feedQuery })?.feed.map(({ id }) => id)).toEqual(
      ['existing-feed-post'],
    )
    expect(
      client
        .readQuery<ProfilePostsQueryData, ProfilePostsQueryVariables>({
          query: profilePostsQuery,
          variables: { input: { first: 8, userId: 'owner-1' } },
        })
        ?.profilePosts.edges.map(({ node }) => node.id),
    ).toEqual(['existing-profile-post'])

    await synchronizeCreatedPost('new-post', 'owner-1')

    expect(client.readQuery<FeedQueryData>({ query: feedQuery })?.feed.map(({ id }) => id)).toEqual(
      ['new-feed-post'],
    )
    expect(
      client
        .readQuery<ProfilePostsQueryData, ProfilePostsQueryVariables>({
          query: profilePostsQuery,
          variables: { input: { first: 8, userId: 'owner-1' } },
        })
        ?.profilePosts.edges.map(({ node }) => node.id),
    ).toEqual(['new-profile-post'])
    expect(revalidatePublicHome).toHaveBeenCalledTimes(1)

    client.stop()
  })

  it('keeps the last correct cache state when create synchronization queries fail', async () => {
    let shouldFail = false
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          if (shouldFail) {
            observer.error(new Error('Sync unavailable'))
            return
          }

          if (isFeedOperation(operation.variables)) {
            observer.next({
              data: {
                feed: [createPost('good-feed-post')],
                usersCount: 1,
              } satisfies FeedQueryData,
            })
            observer.complete()
            return
          }

          observer.next({
            data: {
              profilePosts: createConnection(['good-profile-post']),
            } satisfies ProfilePostsQueryData,
          })
          observer.complete()
        })
      }),
    })

    const { feed, feedQuery, profilePosts, profilePostsQuery, synchronizeCreatedPost } =
      await loadWithClient(client)
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    await feed()
    await profilePosts({ first: 8, userId: 'owner-1' })
    shouldFail = true

    await expect(synchronizeCreatedPost('new-post', 'owner-1')).resolves.toBeUndefined()

    expect(client.readQuery<FeedQueryData>({ query: feedQuery })?.feed.map(({ id }) => id)).toEqual(
      ['good-feed-post'],
    )
    expect(
      client
        .readQuery<ProfilePostsQueryData, ProfilePostsQueryVariables>({
          query: profilePostsQuery,
          variables: { input: { first: 8, userId: 'owner-1' } },
        })
        ?.profilePosts.edges.map(({ node }) => node.id),
    ).toEqual(['good-profile-post'])
    expect(consoleError).toHaveBeenCalled()

    consoleError.mockRestore()
    client.stop()
  })

  it('updates feed and owner profile immediately after delete and removes the post entity', async () => {
    let feedRequests = 0
    let profileRequests = 0
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          if (isFeedOperation(operation.variables)) {
            feedRequests += 1
            observer.next({
              data: {
                feed:
                  feedRequests === 1
                    ? [createPost('keep-feed'), createPost('delete-me')]
                    : [createPost('keep-feed')],
                usersCount: 1,
              } satisfies FeedQueryData,
            })
            observer.complete()
            return
          }

          profileRequests += 1
          observer.next({
            data: {
              profilePosts: createConnection(
                profileRequests === 1 ? ['keep-profile', 'delete-me'] : ['keep-profile'],
              ),
            } satisfies ProfilePostsQueryData,
          })
          observer.complete()
        })
      }),
    })

    const { feed, feedQuery, profilePosts, profilePostsQuery, synchronizeDeletedPost } =
      await loadWithClient(client)

    await feed()
    await profilePosts({ first: 8, userId: 'owner-1' })
    expect((client.cache.extract() as Record<string, unknown>)['PostEntity:delete-me']).toBeTruthy()

    await synchronizeDeletedPost('delete-me', 'owner-1')

    expect(client.readQuery<FeedQueryData>({ query: feedQuery })?.feed.map(({ id }) => id)).toEqual(
      ['keep-feed'],
    )
    expect(
      client
        .readQuery<ProfilePostsQueryData, ProfilePostsQueryVariables>({
          query: profilePostsQuery,
          variables: { input: { first: 8, userId: 'owner-1' } },
        })
        ?.profilePosts.edges.map(({ node }) => node.id),
    ).toEqual(['keep-profile'])
    expect(
      (client.cache.extract() as Record<string, unknown>)['PostEntity:delete-me'],
    ).toBeUndefined()

    client.stop()
  })

  it('refetches the mounted owner first page immediately after create', async () => {
    const profileResponses = [createConnection(['existing-post']), createConnection(['new-post'])]
    let profileRequestCount = 0
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          if (isFeedOperation(operation.variables)) {
            observer.next({
              data: {
                feed: [createPost('feed-post')],
                usersCount: 1,
              } satisfies FeedQueryData,
            })
            observer.complete()
            return
          }

          const profilePosts =
            profileResponses[Math.min(profileRequestCount, profileResponses.length - 1)]
          profileRequestCount += 1
          observer.next({ data: { profilePosts } })
          observer.complete()
        })
      }),
    })

    const { profilePostsQuery, synchronizeCreatedPost } = await loadWithClient(client)
    const receivedPostIds: string[][] = []
    const observable = client.watchQuery<ProfilePostsQueryData, ProfilePostsQueryVariables>({
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'owner-1' } },
    })
    const subscription = observable.subscribe(({ data, dataState }) => {
      if (dataState === 'complete') {
        receivedPostIds.push(data.profilePosts.edges.map(({ node }) => node.id))
      }
    })

    await waitFor(() => expect(receivedPostIds).toContainEqual(['existing-post']))
    await synchronizeCreatedPost('new-post', 'owner-1')
    await waitFor(() => expect(receivedPostIds.at(-1)).toEqual(['new-post']))

    expect(profileRequestCount).toBeGreaterThanOrEqual(2)
    expect(revalidatePublicHome).toHaveBeenCalledTimes(1)

    subscription.unsubscribe()
    client.stop()
  })

  it('updates feed immediately after edit through validated queries', async () => {
    let feedRequests = 0
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          if (isFeedOperation(operation.variables)) {
            feedRequests += 1
            observer.next({
              data: {
                feed: [createPost(feedRequests === 1 ? 'before-edit' : 'after-edit')],
                usersCount: 1,
              } satisfies FeedQueryData,
            })
            observer.complete()
            return
          }

          observer.next({
            data: {
              profilePosts: createConnection(['profile-post']),
            } satisfies ProfilePostsQueryData,
          })
          observer.complete()
        })
      }),
    })

    const { feed, feedQuery, synchronizeUpdatedPost } = await loadWithClient(client)

    await feed()
    expect(client.readQuery<FeedQueryData>({ query: feedQuery })?.feed.map(({ id }) => id)).toEqual(
      ['before-edit'],
    )

    await synchronizeUpdatedPost('before-edit')

    expect(client.readQuery<FeedQueryData>({ query: feedQuery })?.feed.map(({ id }) => id)).toEqual(
      ['after-edit'],
    )

    client.stop()
  })
})
