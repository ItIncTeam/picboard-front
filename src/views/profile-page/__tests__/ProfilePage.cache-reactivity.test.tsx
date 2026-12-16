import { ApolloClient, ApolloLink, InMemoryCache, Observable } from '@apollo/client/core'
import { ApolloProvider } from '@apollo/client/react'
import { act, StrictMode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import '@/app/globals.css'
import {
  profilePostsQuery,
  type PostConnection,
  type PostEntity,
  type ProfilePostsQueryData,
} from '@/entities/post'
import { userQuery, type PublicUser } from '@/entities/user'
import { I18nProvider } from '@/shared/lib/i18n'

import type { InitialProfileData } from '../api'
import { ProfilePage } from '../ProfilePage'

const apiMocks = vi.hoisted(() => ({
  getUser: vi.fn(),
}))

const sessionMocks = vi.hoisted(() => ({
  status: 'anonymous' as 'anonymous' | 'authenticated' | 'bootstrapping',
  userId: null as string | null,
}))

vi.mock('@/entities/user', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getUser: apiMocks.getUser,
}))

vi.mock('@/features/auth/session-management', () => ({
  useSession: () => ({
    status: sessionMocks.status,
    user: sessionMocks.userId ? { id: sessionMocks.userId } : null,
  }),
}))

vi.mock('@/shared/assets', () => ({
  PersonIcon: (props: React.SVGProps<SVGSVGElement>) => <svg {...props} />,
}))

vi.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, ...props }: React.ComponentProps<'a'>) => <a {...props}>{children}</a>,
}))

vi.mock('next/image', () => ({
  __esModule: true,
  default: ({ alt, src }: { alt: string; src: string }) => (
    // eslint-disable-next-line @next/next/no-img-element -- deterministic browser-test boundary
    <img alt={alt} src={src} />
  ),
}))

type RenderResult = {
  container: HTMLDivElement
  root: Root
}

type Deferred<T> = {
  promise: Promise<T>
  reject: (reason?: unknown) => void
  resolve: (value: T) => void
}

const observerRecords: Array<{ active: boolean; callback: IntersectionObserverCallback }> = []

class IntersectionObserverMock {
  private readonly record: (typeof observerRecords)[number]

  disconnect = vi.fn(() => {
    this.record.active = false
  })
  observe = vi.fn()
  unobserve = vi.fn()
  takeRecords = vi.fn(() => [])
  root = null
  rootMargin = '0px'
  thresholds = [0]

  constructor(callback: IntersectionObserverCallback) {
    this.record = { active: true, callback }
    observerRecords.push(this.record)
  }
}

function createDeferred<T>(): Deferred<T> {
  let rejectPromise: ((reason?: unknown) => void) | undefined
  let resolvePromise: ((value: T) => void) | undefined
  const promise = new Promise<T>((resolve, reject) => {
    rejectPromise = reject
    resolvePromise = resolve
  })

  return {
    promise,
    reject: (reason) => rejectPromise?.(reason),
    resolve: (value) => resolvePromise?.(value),
  }
}

function createUser(overrides: Partial<PublicUser> = {}): PublicUser {
  return {
    aboutMe: 'Profile biography',
    avatar: null,
    displayName: 'Display Name',
    id: 'profile-user',
    profilePictureFileId: null,
    username: 'profile_username',
    ...overrides,
  }
}

function createCachedPost(id: string): PostEntity {
  return {
    __typename: 'PostEntity',
    attachments: [
      {
        file: {
          id: `${id}-file`,
          mimeType: 'JPEG',
          originalName: `${id}.jpg`,
          ownerId: 'profile-user',
          purpose: 'POST_IMAGE',
          size: 1024,
          status: 'READY',
          url: `https://example.com/${id}.jpg`,
        },
        fileId: `${id}-file`,
        sortOrder: 0,
      },
    ],
    author: {
      avatar: null,
      displayName: 'Profile Post Author',
      id: 'profile-user',
      profilePictureFileId: null,
      username: 'profile_post_author',
    },
    createdAt: '2026-08-20T12:00:00.000Z',
    description: id,
    id,
    ownerId: 'profile-user',
    updatedAt: '2026-08-20T12:00:00.000Z',
  } as PostEntity
}

function createConnection(
  posts: PostEntity[],
  options: { endCursor?: string | null; hasNextPage?: boolean } = {},
): PostConnection {
  return {
    edges: posts.map((node) => ({ cursor: `cursor-${node.id}`, node })),
    pageInfo: {
      endCursor: options.endCursor ?? null,
      hasNextPage: options.hasNextPage ?? false,
      startCursor: posts[0] ? `cursor-${posts[0].id}` : null,
    },
  }
}

async function waitFor(assertion: () => void): Promise<void> {
  let lastError: unknown

  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      assertion()
      return
    } catch (error) {
      lastError = error
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
    }
  }

  throw lastError
}

async function triggerIntersection(): Promise<void> {
  const callback = observerRecords.findLast(({ active }) => active)?.callback

  if (!callback) {
    throw new Error('Expected a profile posts IntersectionObserver.')
  }

  await act(async () => {
    callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
    await Promise.resolve()
  })
}

function renderProfile(client: ApolloClient, userId = 'profile-user'): RenderResult {
  const container = document.createElement('div')
  const root = createRoot(container)

  document.body.append(container)
  act(() => {
    root.render(
      <ApolloProvider client={client}>
        <I18nProvider>
          <ProfilePage userId={userId} />
        </I18nProvider>
      </ApolloProvider>,
    )
  })

  return { container, root }
}

function initialProfile(
  userId: string,
  baselineKey: string,
  postId: string,
  endCursor: string | null = null,
): InitialProfileData {
  return {
    baselineKey,
    user: { ...createUser({ id: userId, username: userId }), __typename: 'User', avatar: null },
    posts: {
      __typename: 'PostConnection',
      edges: [
        {
          __typename: 'PostEdge',
          cursor: `cursor-${postId}`,
          node: {
            __typename: 'PostEntity',
            id: postId,
            ownerId: userId,
            author: null,
            attachments: [],
            createdAt: '2026-08-20T12:00:00.000Z',
            updatedAt: '2026-08-20T12:00:00.000Z',
            description: null,
          },
        },
      ],
      pageInfo: {
        __typename: 'PageInfo',
        startCursor: `cursor-${postId}`,
        endCursor,
        hasNextPage: endCursor !== null,
      },
    },
  }
}

function renderBaseline(root: Root, client: ApolloClient, initialData: InitialProfileData) {
  act(() => {
    root.render(
      <StrictMode>
        <ApolloProvider client={client}>
          <I18nProvider>
            <ProfilePage initialData={initialData} userId={initialData.user.id} />
          </I18nProvider>
        </ApolloProvider>
      </StrictMode>,
    )
  })
}

describe('ProfilePage cache reactivity', () => {
  const mountedRoots: RenderResult[] = []

  beforeEach(() => {
    const globalWithActEnvironment = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean
    }

    globalWithActEnvironment.IS_REACT_ACT_ENVIRONMENT = true
    apiMocks.getUser.mockReset()
    apiMocks.getUser.mockResolvedValue(createUser())
    observerRecords.length = 0
    sessionMocks.status = 'anonymous'
    sessionMocks.userId = null
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock)
  })

  afterEach(() => {
    mountedRoots.forEach(({ container, root }) => {
      act(() => root.unmount())
      container.remove()
    })
    mountedRoots.length = 0
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it.each(['empty', 'stale', 'partial'])(
    'seeds the %s cache once in StrictMode and uses no initial browser request',
    async (cacheState) => {
      const request = vi.fn(() => {
        throw new Error('Unexpected browser request')
      })
      const client = new ApolloClient({ cache: new InMemoryCache(), link: new ApolloLink(request) })
      const variables = { input: { first: 8, userId: 'profile-user' } }
      const userVariables = { id: 'profile-user' }
      if (cacheState !== 'empty') {
        const stale = initialProfile('profile-user', 'cached', 'stale-post')
        client.writeQuery({
          query: profilePostsQuery,
          variables,
          data: { profilePosts: stale.posts },
        })
        client.writeQuery({
          query: userQuery,
          variables: userVariables,
          data: { user: { ...stale.user, username: 'stale-user' } },
        })
        if (cacheState === 'partial') {
          client.cache.evict({ id: 'PostEntity:stale-post', fieldName: 'attachments' })
          client.cache.evict({ id: 'User:profile-user', fieldName: 'username' })
        }
      }
      const write = vi.spyOn(client.cache, 'writeQuery')
      const initialData = initialProfile('profile-user', 'server-baseline', 'ssr-post')
      const container = document.createElement('div')
      const root = createRoot(container)
      document.body.append(container)
      mountedRoots.push({ container, root })
      renderBaseline(root, client, initialData)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0))
      })

      expect(container.querySelector('a[href^="/posts/ssr-post?"]')).toBeTruthy()
      expect(container.querySelector('a[href^="/posts/stale-post?"]')).toBeNull()
      expect(container.querySelector('[data-testid="profile-header-skeleton"]')).toBeNull()
      expect(container.querySelector('h1')?.textContent).toBe('profile-user')
      expect(write).toHaveBeenCalledTimes(2)
      expect(client.readQuery({ query: profilePostsQuery, variables })).toEqual({
        profilePosts: initialData.posts,
      })
      expect(client.readQuery({ query: userQuery, variables: userVariables })).toEqual({
        user: initialData.user,
      })
      expect(apiMocks.getUser).not.toHaveBeenCalled()
      expect(request).not.toHaveBeenCalled()

      renderBaseline(root, client, { ...initialData })
      expect(write).toHaveBeenCalledTimes(2)

      act(() => {
        client.cache.evict({ id: 'PostEntity:ssr-post', fieldName: 'attachments' })
        client.writeQuery({
          query: userQuery,
          variables: userVariables,
          data: { user: { ...initialData.user, username: 'cache-update' } },
        })
      })
      await waitFor(() => expect(container.querySelector('h1')?.textContent).toBe('cache-update'))
      expect(container.querySelector('a[href^="/posts/ssr-post?"]')).toBeTruthy()

      act(() => {
        client.cache.evict({ id: 'PostEntity:ssr-post' })
        client.cache.evict({ id: 'User:profile-user', fieldName: 'username' })
      })
      await waitFor(() => expect(container.querySelectorAll('article')).toHaveLength(0))
      expect(container.querySelector('h1')?.textContent).toBe('profile-user')
      expect(request).not.toHaveBeenCalled()
    },
  )

  it('resets the cursor chain on a same-user refresh and ignores old poll and page replies', async () => {
    const interval = vi.spyOn(window, 'setInterval')
    const requests: Array<{
      input: { userId: string; after?: string }
      reply: (posts: PostConnection) => void
    }> = []
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          requests.push({
            input: operation.variables.input,
            reply(posts) {
              observer.next({ data: { profilePosts: posts } })
              observer.complete()
            },
          })
        })
      }),
    })
    const container = document.createElement('div')
    const root = createRoot(container)
    document.body.append(container)
    mountedRoots.push({ container, root })
    const visiblePosts = () =>
      Array.from(
        container.querySelectorAll('article a'),
        (link) => link.getAttribute('href')?.split('?')[0],
      )
    const poll = async () => {
      const callback = interval.mock.calls.findLast(([, delay]) => delay === 60_000)?.[0]
      if (typeof callback !== 'function') throw new Error('Expected the profile poll timer.')
      await act(async () => {
        callback()
      })
    }

    renderBaseline(root, client, initialProfile('profile-a', 'original', 'old-first', 'old-start'))
    await triggerIntersection()
    await act(async () => {
      requests[0].reply(
        createConnection([createCachedPost('old-history')], {
          endCursor: 'shared-cursor',
          hasNextPage: true,
        }),
      )
    })
    await waitFor(() => expect(visiblePosts()).toEqual(['/posts/old-first', '/posts/old-history']))
    await poll()
    await triggerIntersection()
    expect(requests.map(({ input }) => input)).toEqual([
      { first: 8, userId: 'profile-a', after: 'old-start' },
      { first: 8, userId: 'profile-a' },
      { first: 8, userId: 'profile-a', after: 'shared-cursor' },
    ])

    const refreshed = initialProfile('profile-a', 'refreshed', 'new-first', 'shared-cursor')
    const oldObserver = observerRecords.findLast(({ active }) => active)
    renderBaseline(root, client, refreshed)
    expect(visiblePosts()).toEqual(['/posts/new-first'])
    expect(oldObserver?.active).toBe(false)
    await act(async () => {
      oldObserver?.callback(
        [{ isIntersecting: true } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      )
    })
    expect(requests).toHaveLength(3)
    await poll()
    await triggerIntersection()
    expect(requests.slice(3).map(({ input }) => input)).toEqual([
      { first: 8, userId: 'profile-a' },
      { first: 8, userId: 'profile-a', after: 'shared-cursor' },
    ])
    await act(async () => {
      requests[4].reply(createConnection([createCachedPost('new-history')]))
    })
    await waitFor(() => expect(visiblePosts()).toEqual(['/posts/new-first', '/posts/new-history']))
    await act(async () => {
      requests[3].reply(refreshed.posts)
      requests[1].reply(createConnection([createCachedPost('stale-poll')]))
      requests[2].reply(createConnection([createCachedPost('stale-page')]))
    })
    expect(visiblePosts()).toEqual(['/posts/new-first', '/posts/new-history'])
    expect(client.cache.extract()).not.toHaveProperty('PostEntity:stale-poll')
    expect(client.cache.extract()).not.toHaveProperty('PostEntity:stale-page')

    renderBaseline(root, client, initialProfile('profile-b', 'refreshed', 'other-profile'))
    expect(visiblePosts()).toEqual(['/posts/other-profile'])
    expect(container.querySelector('h1')?.textContent).toBe('profile-b')
    expect(requests).toHaveLength(5)
  })

  it('removes a deleted history post immediately without remount or polling', async () => {
    const firstPage = createConnection([createCachedPost('page1-1')], {
      endCursor: 'end-cursor-1',
      hasNextPage: true,
    })
    const secondPage = createConnection(
      [createCachedPost('page2-keep'), createCachedPost('page2-delete')],
      { endCursor: 'end-cursor-2', hasNextPage: false },
    )
    let firstPageRequests = 0
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          if (operation.operationName !== 'ProfilePosts') {
            observer.error(new Error(`Unexpected operation ${operation.operationName}`))
            return
          }

          const after = (operation.variables as { input?: { after?: string } } | undefined)?.input
            ?.after

          if (after) {
            observer.next({ data: { profilePosts: secondPage } })
            observer.complete()
            return
          }

          firstPageRequests += 1
          observer.next({ data: { profilePosts: firstPage } })
          observer.complete()
        })
      }),
    })

    client.writeQuery({
      data: { profilePosts: firstPage },
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })

    const view = renderProfile(client)
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(1))
    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(3))
    expect(firstPageRequests).toBeGreaterThanOrEqual(1)

    const deletedPostCacheId = client.cache.identify({
      __typename: 'PostEntity',
      id: 'page2-delete',
    })
    expect(deletedPostCacheId).toBeTruthy()

    act(() => {
      client.cache.evict({ id: deletedPostCacheId! })
      client.cache.gc()
    })

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))
    expect(view.container.querySelector('img[alt="page2-delete.jpg"]')).toBeNull()
    expect(view.container.querySelector('img[alt="page2-keep.jpg"]')).toBeInstanceOf(
      HTMLImageElement,
    )
    expect(view.container.querySelector('img[alt="page1-1.jpg"]')).toBeInstanceOf(HTMLImageElement)
  })

  it('does not restore a deleted post from a poll that started before the deletion', async () => {
    const interval = vi.spyOn(window, 'setInterval')
    const beforeDelete = initialProfile('profile-user', 'initial', 'deleted-post')
    const replacement = initialProfile('profile-user', 'next', 'replacement-post')
    const pendingPoll = createDeferred<PostConnection>()
    const firstPageRequest = vi
      .fn<() => Promise<PostConnection>>()
      .mockReturnValueOnce(pendingPoll.promise)
      .mockResolvedValue(replacement.posts)
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink(
        () =>
          new Observable((observer) => {
            void firstPageRequest().then((profilePosts) => {
              observer.next({ data: { profilePosts } })
              observer.complete()
            })
          }),
      ),
    })
    const container = document.createElement('div')
    const root = createRoot(container)
    document.body.append(container)
    mountedRoots.push({ container, root })
    renderBaseline(root, client, beforeDelete)
    const poll = interval.mock.calls.findLast(([, delay]) => delay === 60_000)?.[0]
    if (typeof poll !== 'function') throw new Error('Expected the profile poll timer.')

    await act(async () => {
      poll()
    })
    expect(firstPageRequest).toHaveBeenCalledTimes(1)

    act(() => {
      client.cache.evict({ id: 'PostEntity:deleted-post' })
    })
    await waitFor(() => expect(container.querySelectorAll('article')).toHaveLength(0))

    await act(async () => {
      pendingPoll.resolve(beforeDelete.posts)
    })
    expect(container.querySelectorAll('article')).toHaveLength(0)
    expect(client.cache.extract()).not.toHaveProperty('PostEntity:deleted-post')

    await act(async () => {
      poll()
    })
    await waitFor(() =>
      expect(container.querySelector('article a')?.getAttribute('href')).toContain(
        '/posts/replacement-post',
      ),
    )
  })

  it('does not write a stale loadMore page into history or cache after the first page changes', async () => {
    const stalePage = createDeferred<PostConnection>()
    const initialFirstPage = createConnection(
      ['10', '9', '8', '7', '6', '5', '4', '3'].map((id) => createCachedPost(id)),
      { endCursor: 'old-first-page-cursor', hasNextPage: true },
    )
    const updatedFirstPage = createConnection(
      ['11', '10', '9', '8', '7', '6', '5', '4'].map((id) => createCachedPost(id)),
      { endCursor: 'new-first-page-cursor', hasNextPage: true },
    )
    const freshSecondPage = createConnection([createCachedPost('2')], {
      endCursor: 'fresh-second-page-cursor',
      hasNextPage: false,
    })
    const afterQueues = new Map<string, Array<Promise<{ data: ProfilePostsQueryData }>>>([
      [
        'old-first-page-cursor',
        [stalePage.promise.then((profilePosts) => ({ data: { profilePosts } }))],
      ],
      ['new-first-page-cursor', [Promise.resolve({ data: { profilePosts: freshSecondPage } })]],
    ])
    let serveUpdatedFirstPage = false
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink((operation) => {
        return new Observable((observer) => {
          if (operation.operationName !== 'ProfilePosts') {
            observer.error(new Error(`Unexpected operation ${operation.operationName}`))
            return
          }

          const after = (operation.variables as { input?: { after?: string } } | undefined)?.input
            ?.after

          if (after) {
            const queue = afterQueues.get(after)
            const pending = queue?.shift()

            if (!pending) {
              observer.error(new Error(`Unexpected pagination after=${after}`))
              return
            }

            void pending.then(
              (result) => {
                observer.next(result)
                observer.complete()
              },
              (error: unknown) => {
                observer.error(error)
              },
            )
            return
          }

          observer.next({
            data: {
              profilePosts: serveUpdatedFirstPage ? updatedFirstPage : initialFirstPage,
            },
          })
          observer.complete()
        })
      }),
    })

    client.writeQuery({
      data: { profilePosts: initialFirstPage },
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })

    const view = renderProfile(client)
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(8))
    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    serveUpdatedFirstPage = true
    await act(async () => {
      client.writeQuery({
        data: { profilePosts: updatedFirstPage },
        query: profilePostsQuery,
        variables: { input: { first: 8, userId: 'profile-user' } },
      })
      await Promise.resolve()
    })

    await waitFor(() =>
      expect(view.container.querySelector('img[alt="11.jpg"]')).toBeInstanceOf(HTMLImageElement),
    )
    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await waitFor(() =>
      expect(view.container.querySelector('img[alt="2.jpg"]')).toBeInstanceOf(HTMLImageElement),
    )

    stalePage.resolve(createConnection([createCachedPost('stale-old-chain-post')]))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(view.container.querySelector('img[alt="stale-old-chain-post.jpg"]')).toBeNull()
    expect(
      client.readQuery<ProfilePostsQueryData>({
        query: profilePostsQuery,
        variables: {
          input: { after: 'old-first-page-cursor', first: 8, userId: 'profile-user' },
        },
      }),
    ).toBeNull()
    expect(JSON.stringify(client.cache.extract())).not.toContain('stale-old-chain-post')
  })
})
