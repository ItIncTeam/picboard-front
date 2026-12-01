import { ApolloClient, ApolloLink, InMemoryCache, Observable } from '@apollo/client/core'
import { CombinedGraphQLErrors } from '@apollo/client/errors'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { page } from 'vitest/browser'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import '@/app/globals.css'
import {
  profilePostsQuery,
  type PostConnection,
  type PostEntity,
  type ProfilePostsQueryData,
} from '@/entities/post'
import type { PublicUser } from '@/entities/user'
import { I18nProvider } from '@/shared/lib/i18n'

import { ProfilePage } from '../ProfilePage'

const apiMocks = vi.hoisted(() => ({
  client: null as ApolloClient | null,
  getUser: vi.fn(),
  pendingAfterQueries: [] as Array<
    | { data?: ProfilePostsQueryData; error?: Error }
    | Promise<{ data?: ProfilePostsQueryData; error?: Error }>
  >,
  query: vi.fn(),
  readQuery: vi.fn(),
  result: null as unknown as {
    data?: ProfilePostsQueryData
    error?: Error
    loading: boolean
    variables: { input: { first: number; userId: string } }
  },
  useQuery: vi.fn(),
  writeQuery: vi.fn(),
}))

const sessionMocks = vi.hoisted(() => ({
  status: 'anonymous' as 'anonymous' | 'authenticated' | 'bootstrapping',
  userId: null as string | null,
}))

vi.mock('@/entities/user', () => ({
  getUser: apiMocks.getUser,
}))

vi.mock('@apollo/client/react', () => ({
  ApolloProvider: ({ children }: { children: React.ReactNode }) => children,
  useApolloClient: () =>
    apiMocks.client ?? {
      cache: {
        extract: () => ({}),
        identify: () => undefined,
      },
      query: apiMocks.query,
      readQuery: apiMocks.readQuery,
      writeQuery: apiMocks.writeQuery,
    },
  useQuery: (...args: unknown[]) => {
    apiMocks.useQuery(...args)
    return apiMocks.result
  },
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
    avatar: null,
    aboutMe: 'Profile biography',
    displayName: 'Display Name',
    id: 'profile-user',
    profilePictureFileId: null,
    username: 'profile_username',
    ...overrides,
  }
}

function createPost(id: string): PostEntity {
  return {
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
  }
}

function createCachedPost(id: string): PostEntity {
  return { ...createPost(id), __typename: 'PostEntity' } as PostEntity
}

function bindRealApolloCache(): { apolloClient: ApolloClient; cache: InMemoryCache } {
  const cache = new InMemoryCache()
  const apolloClient = new ApolloClient({
    cache,
    link: new ApolloLink(
      () =>
        new Observable((observer) => {
          observer.error(new Error('Unexpected Apollo network request in ProfilePage tests.'))
        }),
    ),
  })

  apiMocks.readQuery.mockImplementation((options) => apolloClient.readQuery(options))
  apiMocks.writeQuery.mockImplementation(
    (options: {
      data?: ProfilePostsQueryData
      query: typeof profilePostsQuery
      variables?: { input?: { after?: string; first?: number; userId: string } }
    }) => {
      apolloClient.writeQuery({
        data: options.data,
        query: options.query,
        variables: options.variables,
      })
      if (!options.variables?.input?.after && options.data?.profilePosts) {
        apiMocks.result = {
          ...apiMocks.result,
          data: options.data,
          variables: {
            input: {
              first: options.variables?.input?.first ?? 8,
              userId: options.variables?.input?.userId ?? 'profile-user',
            },
          },
        }
      }
    },
  )
  apiMocks.client = {
    cache: apolloClient.cache,
    query: apiMocks.query,
    readQuery: apiMocks.readQuery,
    writeQuery: apiMocks.writeQuery,
  } as unknown as ApolloClient

  return { apolloClient, cache }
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

function renderProfile(userId = 'profile-user'): RenderResult {
  const container = document.createElement('div')
  const root = createRoot(container)

  document.body.append(container)
  act(() => renderProfilePage(root, userId))

  return { container, root }
}

function renderProfilePage(root: Root, userId: string): void {
  root.render(
    <I18nProvider>
      <ProfilePage userId={userId} />
    </I18nProvider>,
  )
}

async function waitFor(assertion: () => void): Promise<void> {
  let lastError: unknown

  for (let attempt = 0; attempt < 40; attempt += 1) {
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

describe('ProfilePage', () => {
  const mountedRoots: RenderResult[] = []

  beforeEach(() => {
    const globalWithActEnvironment = globalThis as typeof globalThis & {
      IS_REACT_ACT_ENVIRONMENT?: boolean
    }

    globalWithActEnvironment.IS_REACT_ACT_ENVIRONMENT = true
    apiMocks.client = null
    apiMocks.getUser.mockReset()
    apiMocks.pendingAfterQueries.length = 0
    apiMocks.query.mockReset()
    apiMocks.readQuery.mockReset()
    apiMocks.writeQuery.mockReset()
    apiMocks.result = {
      data: { profilePosts: createConnection([]) },
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }
    apiMocks.readQuery.mockImplementation(() => apiMocks.result.data ?? null)
    apiMocks.writeQuery.mockImplementation(
      (options: {
        data?: ProfilePostsQueryData
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        const input = options.variables?.input

        if (input?.after || !options.data || !input) {
          return
        }

        apiMocks.result = {
          ...apiMocks.result,
          data: options.data,
          variables: {
            input: {
              first: input.first ?? 8,
              userId: input.userId,
            },
          },
        }
      },
    )
    apiMocks.query.mockImplementation(
      async (options: {
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        if (options.variables?.input?.after) {
          const pending = apiMocks.pendingAfterQueries.shift()

          if (!pending) {
            throw new Error('Unexpected profile posts pagination query.')
          }

          return pending
        }

        return { data: apiMocks.result.data }
      },
    )
    apiMocks.useQuery.mockReset()
    observerRecords.length = 0
    sessionMocks.status = 'anonymous'
    sessionMocks.userId = null
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock)
  })

  afterEach(async () => {
    mountedRoots.forEach(({ container, root }) => {
      act(() => root.unmount())
      container.remove()
    })
    mountedRoots.length = 0
    vi.useRealTimers()
    vi.unstubAllGlobals()
    await page.viewport(1280, 720)
  })

  it('renders loading state and requests the first eight posts', async () => {
    apiMocks.getUser.mockReturnValue(new Promise(() => undefined))
    apiMocks.query.mockImplementation(() => new Promise(() => undefined))
    apiMocks.result = {
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }

    const view = renderProfile()
    mountedRoots.push(view)

    expect(view.container.textContent).toContain('Loading profile...')
    expect(view.container.querySelector('[data-testid="profile-header-skeleton"]')).toHaveAttribute(
      'aria-hidden',
      'true',
    )
    expect(view.container.querySelector('[aria-label="Loading publications"]')).toBeInstanceOf(
      HTMLElement,
    )
    expect(view.container.querySelector('h2')).toHaveTextContent('Publications')
    expect(apiMocks.useQuery).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        fetchPolicy: 'cache-only',
        variables: { input: { first: 8, userId: 'profile-user' } },
      }),
    )
    await waitFor(() =>
      expect(apiMocks.query).toHaveBeenCalledWith({
        errorPolicy: 'all',
        fetchPolicy: 'no-cache',
        query: profilePostsQuery,
        variables: { input: { first: 8, userId: 'profile-user' } },
      }),
    )
  })

  it.each([320, 480, 720, 1024])(
    'matches loading and loaded profile geometry without horizontal overflow at $width px',
    async (width) => {
      await page.viewport(width, 720)
      const user = createDeferred<PublicUser>()
      apiMocks.getUser.mockReturnValue(user.promise)
      apiMocks.result = {
        data: {
          profilePosts: createConnection(
            Array.from({ length: 8 }, (_, index) => createPost(`post-${index}`)),
          ),
        },
        loading: false,
        variables: { input: { first: 8, userId: 'profile-user' } },
      }

      const view = renderProfile()
      mountedRoots.push(view)
      const postsSkeleton = view.container.querySelector('[aria-label="Loading publications"]')
      const avatarSkeleton = view.container.querySelector(
        '[data-testid="profile-header-skeleton"] > div',
      )
      const gridTop = postsSkeleton?.getBoundingClientRect().top
      const avatarSize = avatarSkeleton?.getBoundingClientRect().width

      expect(postsSkeleton?.children).toHaveLength(8)
      expect(view.container.querySelector('[data-testid="profile-header-skeleton"]')).toBeVisible()
      expect(getComputedStyle(avatarSkeleton as Element).borderRadius).toBe('50%')
      expect(view.container.scrollWidth).toBeLessThanOrEqual(view.container.clientWidth)

      await act(async () => user.resolve(createUser()))
      await waitFor(() => expect(view.container.textContent).toContain('profile_username'))

      expect(
        view.container
          .querySelector('a[href="/posts/post-0?returnTo=%2Fprofile%2Fprofile-user"]')
          ?.getBoundingClientRect().top,
      ).toBe(gridTop)
      expect(
        view.container
          .querySelector('[aria-label="profile_username avatar"]')
          ?.parentElement?.getBoundingClientRect().width,
      ).toBe(avatarSize)
      expect(view.container.scrollWidth).toBeLessThanOrEqual(view.container.clientWidth)
    },
  )

  it('renders public user data without exposing email and shows empty posts state', async () => {
    apiMocks.getUser.mockResolvedValue(createUser())

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.textContent).toContain('profile_username'))

    expect(view.container.textContent).toContain('Display Name')
    expect(view.container.textContent).toContain('About me')
    expect(view.container.textContent).toContain('Profile biography')
    expect(view.container.textContent).toContain('No publications yet')
    expect(view.container.textContent).not.toContain('Profile Settings')
    expect(view.container.querySelector('[role="status"]')).toHaveTextContent(
      'No publications yetPublished posts will appear here once they are available.',
    )
  })

  it('renders the public avatar display URL instead of the file identifier', async () => {
    const avatarUrl = 'https://example.com/avatar.jpg?signature=temporary'
    apiMocks.getUser.mockResolvedValue(
      createUser({
        avatar: { id: 'avatar-file', url: avatarUrl },
        profilePictureFileId: 'avatar-file',
      }),
    )

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.textContent).toContain('profile_username'))

    expect(view.container.querySelector('img[alt="profile_username avatar"]')).toHaveAttribute(
      'src',
      avatarUrl,
    )
    expect(view.container.querySelector('svg[aria-label="profile_username avatar"]')).toBeNull()
  })

  it('uses readable fallbacks for empty profile text fields and a null avatar', async () => {
    apiMocks.getUser.mockResolvedValue(
      createUser({ aboutMe: '   ', displayName: '   ', username: '   ' }),
    )

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.textContent).toContain('No information provided.'))
    expect(view.container.querySelector('h1')).toHaveTextContent('Profile')
    expect(view.container.querySelector('[aria-label="Profile avatar"]')).toHaveAttribute(
      'role',
      'img',
    )
    expect(view.container.querySelector('svg[aria-label="Profile avatar"]')).not.toBeNull()
    expect(view.container.querySelector('img[alt="Profile avatar"]')).toBeNull()
  })

  it('renders the existing not-found state for a missing public user', async () => {
    apiMocks.getUser.mockResolvedValue(null)

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.textContent).toContain('Profile not found'))
    expect(view.container.querySelector('h1')).toHaveTextContent('Profile not found')
    expect(view.container.textContent).toContain(
      'The requested user does not exist or is unavailable.',
    )
  })

  it('renders posts in backend order', async () => {
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection([createPost('newest-post'), createPost('older-post')]),
    }

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))

    expect(
      Array.from(view.container.querySelectorAll('article img')).map((image) =>
        image.getAttribute('alt'),
      ),
    ).toEqual(['newest-post.jpg', 'older-post.jpg'])
    const postLinks = Array.from(
      view.container.querySelectorAll<HTMLAnchorElement>('article a[href^="/posts/"]'),
    )

    expect(postLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/posts/newest-post?returnTo=%2Fprofile%2Fprofile-user',
      '/posts/older-post?returnTo=%2Fprofile%2Fprofile-user',
    ])
    expect(postLinks.map((link) => link.getAttribute('aria-label'))).toEqual([
      'View post newest-post',
      'View post older-post',
    ])
  })

  it.each([
    { sessionStatus: 'anonymous' as const, sessionUserId: null, state: 'anonymous' },
    {
      sessionStatus: 'authenticated' as const,
      sessionUserId: 'profile-user',
      state: 'owner',
    },
    {
      sessionStatus: 'authenticated' as const,
      sessionUserId: 'another-user',
      state: 'non-owner',
    },
  ])(
    'keeps profile post navigation public for $state',
    async ({ sessionStatus, sessionUserId }) => {
      sessionMocks.status = sessionStatus
      sessionMocks.userId = sessionUserId
      apiMocks.getUser.mockResolvedValue(createUser())
      apiMocks.result.data = { profilePosts: createConnection([createPost('public-post')]) }

      const view = renderProfile()
      mountedRoots.push(view)

      await waitFor(() =>
        expect(
          view.container.querySelector(
            'a[href="/posts/public-post?returnTo=%2Fprofile%2Fprofile-user"]',
          ),
        ).toBeInstanceOf(HTMLAnchorElement),
      )
    },
  )

  it.each([
    { columns: 2, width: 320 },
    { columns: 2, width: 360 },
    { columns: 2, width: 480 },
    { columns: 2, width: 720 },
    { columns: 3, width: 721 },
    { columns: 4, width: 1024 },
  ])(
    'keeps profile post links responsive and keyboard accessible at $width px',
    async ({ columns, width }) => {
      await page.viewport(width, 640)
      apiMocks.getUser.mockResolvedValue(
        createUser({
          aboutMe: 'LongUnbrokenBiography'.repeat(24),
          displayName: 'LongUnbrokenDisplayName'.repeat(12),
          username: 'long_unbroken_username'.repeat(12),
        }),
      )
      apiMocks.result.data = {
        profilePosts: createConnection([createPost('first-post'), createPost('second-post')]),
      }

      const view = renderProfile()
      mountedRoots.push(view)

      await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))

      const firstPost = view.container.querySelector('article')
      const grid = firstPost?.parentElement
      const firstPostLink = firstPost?.querySelector<HTMLAnchorElement>('a[href^="/posts/"]')
      const renderedColumns = grid
        ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length
        : 0

      expect(renderedColumns).toBe(columns)
      expect(view.container.scrollWidth).toBeLessThanOrEqual(view.container.clientWidth)
      expect(firstPostLink?.getAttribute('aria-label')).toBe('View post first-post')

      firstPostLink?.focus()
      expect(document.activeElement).toBe(firstPostLink)
    },
  )

  it('renders an error state and retries the initial request', async () => {
    apiMocks.getUser
      .mockRejectedValueOnce(new Error('Profile unavailable'))
      .mockResolvedValueOnce(createUser())
    apiMocks.query.mockResolvedValue({
      data: { profilePosts: createConnection([createPost('retry-post')]) },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() =>
      expect(view.container.textContent).toContain('Profile loading failed. Please try again.'),
    )

    const error = view.container.querySelector('[role="alert"]')
    const retryButton = Array.from(view.container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Try again',
    )

    expect(error).toContainElement(retryButton ?? null)
    retryButton?.focus()
    expect(document.activeElement).toBe(retryButton)

    const queryCallsBeforeRetry = apiMocks.query.mock.calls.length

    act(() => {
      retryButton?.click()
    })

    await waitFor(() => expect(view.container.textContent).toContain('profile_username'))
    expect(apiMocks.getUser).toHaveBeenCalledTimes(2)
    expect(apiMocks.query.mock.calls.length).toBeGreaterThan(queryCallsBeforeRetry)
  })

  it('shows Profile Settings only to the profile owner', async () => {
    sessionMocks.status = 'authenticated'
    sessionMocks.userId = 'profile-user'
    apiMocks.getUser.mockResolvedValue(createUser())

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.textContent).toContain('Profile Settings'))
    expect(view.container.querySelector('a[href="/settings/profile"]')).toBeInstanceOf(
      HTMLAnchorElement,
    )
  })

  it('hides owner controls on another user profile', async () => {
    sessionMocks.status = 'authenticated'
    sessionMocks.userId = 'another-user'
    apiMocks.getUser.mockResolvedValue(createUser())

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.textContent).toContain('profile_username'))
    expect(view.container.textContent).not.toContain('Profile Settings')
  })

  it('loads the next eight with endCursor, deduplicates posts and stops after the last page', async () => {
    const nextPage = createDeferred<PostConnection>()
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection([createPost('post-1')], {
        endCursor: 'end-cursor-1',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push(
      nextPage.promise.then((profilePosts) => ({ data: { profilePosts } })),
    )

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await triggerIntersection()

    expect(apiMocks.query).toHaveBeenCalledTimes(2)
    expect(apiMocks.query).toHaveBeenLastCalledWith({
      errorPolicy: 'all',
      fetchPolicy: 'no-cache',
      query: profilePostsQuery,
      variables: {
        input: { after: 'end-cursor-1', first: 8, userId: 'profile-user' },
      },
    })

    nextPage.resolve(createConnection([createPost('post-1'), createPost('post-2')]))

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(false))

    expect(apiMocks.query).toHaveBeenCalledTimes(2)
  })

  it('keeps the last successful first page after a failed poll', async () => {
    vi.useFakeTimers()
    apiMocks.getUser.mockResolvedValue(createUser())
    const firstPage = createConnection([createPost('post-1'), createPost('post-2')], {
      endCursor: 'end-cursor-1',
      hasNextPage: true,
    })
    apiMocks.result.data = { profilePosts: firstPage }

    const view = renderProfile()
    mountedRoots.push(view)

    await act(async () => {
      vi.advanceTimersByTime(0)
      await Promise.resolve()
    })
    expect(view.container.querySelectorAll('article')).toHaveLength(2)
    expect(view.container.querySelector('img[alt="post-1.jpg"]')).toBeInstanceOf(HTMLImageElement)

    const writeCallsBeforePoll = apiMocks.writeQuery.mock.calls.length
    apiMocks.query.mockImplementation(
      async (options: {
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        if (options.variables?.input?.after) {
          const pending = apiMocks.pendingAfterQueries.shift()

          if (!pending) {
            throw new Error('Unexpected profile posts pagination query.')
          }

          return pending
        }

        return {
          data: {
            profilePosts: createConnection([createPost('broken-post')], {
              endCursor: 'broken-cursor',
              hasNextPage: false,
            }),
          },
          error: new CombinedGraphQLErrors({
            errors: [{ message: 'Failure', path: ['profilePosts'] }],
          }),
        }
      },
    )

    await act(async () => {
      vi.advanceTimersByTime(60_000)
      await Promise.resolve()
    })

    expect(view.container.querySelectorAll('article')).toHaveLength(2)
    expect(view.container.querySelector('img[alt="post-1.jpg"]')).toBeInstanceOf(HTMLImageElement)
    expect(view.container.querySelector('img[alt="broken-post.jpg"]')).toBeNull()
    expect(view.container.textContent).not.toContain("Couldn't load publications")
    expect(apiMocks.result.data?.profilePosts).toEqual(firstPage)
    expect(apiMocks.writeQuery.mock.calls.length).toBe(writeCallsBeforePoll)
    vi.useRealTimers()
  })

  it('does not append fetchMore posts when GraphQL errors are unrelated', async () => {
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection([createPost('post-1')], {
        endCursor: 'end-cursor-1',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([createPost('post-2')], {
          endCursor: 'end-cursor-2',
          hasNextPage: false,
        }),
      },
      error: new CombinedGraphQLErrors({
        errors: [{ message: 'Failure', path: ['profilePosts'] }],
      }),
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    await waitFor(() =>
      expect(view.container.textContent).toContain(
        'Could not load more publications. Please try again.',
      ),
    )
    expect(view.container.querySelectorAll('article')).toHaveLength(1)
    expect(view.container.querySelector('img[alt="post-2.jpg"]')).toBeNull()
  })

  it('appends fetchMore posts when only consistent author errors are present', async () => {
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection([createPost('post-1')], {
        endCursor: 'end-cursor-1',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([{ ...createPost('post-2'), author: null }], {
          endCursor: 'end-cursor-2',
          hasNextPage: false,
        }),
      },
      error: new CombinedGraphQLErrors({
        errors: [
          {
            message: 'Author unavailable',
            path: ['profilePosts', 'edges', 0, 'node', 'author'],
          },
        ],
      }),
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))
    expect(view.container.textContent).not.toContain(
      'Could not load more publications. Please try again.',
    )
  })

  it('preserves a post displaced from the first-page boundary and rebuilds the cursor chain', async () => {
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection(['10', '9', '8', '7', '6', '5', '4', '3'].map(createPost), {
        endCursor: 'old-first-page-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection(['2', '1'].map(createPost), {
          endCursor: 'old-deepest-cursor',
          hasNextPage: true,
        }),
      },
    })
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection(['4', '3', '2', '1'].map(createPost), {
          endCursor: 'new-chain-cursor',
          hasNextPage: true,
        }),
      },
    })
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([createPost('1')]),
      },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(10))

    apiMocks.result.data = {
      profilePosts: createConnection(['11', '10', '9', '8', '7', '6', '5', '4'].map(createPost), {
        endCursor: 'new-first-page-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    expect(
      Array.from(view.container.querySelectorAll('article img')).map((image) =>
        image.getAttribute('alt'),
      ),
    ).toEqual([
      '11.jpg',
      '10.jpg',
      '9.jpg',
      '8.jpg',
      '7.jpg',
      '6.jpg',
      '5.jpg',
      '4.jpg',
      '3.jpg',
      '2.jpg',
      '1.jpg',
    ])

    await triggerIntersection()
    await waitFor(() => expect(apiMocks.query).toHaveBeenCalledTimes(3))
    expect(apiMocks.query).toHaveBeenLastCalledWith({
      errorPolicy: 'all',
      fetchPolicy: 'no-cache',
      query: profilePostsQuery,
      variables: {
        input: { after: 'new-first-page-cursor', first: 8, userId: 'profile-user' },
      },
    })
    expect(view.container.querySelectorAll('article')).toHaveLength(11)

    await triggerIntersection()
    await waitFor(() => expect(apiMocks.query).toHaveBeenCalledTimes(4))
    expect(apiMocks.query).toHaveBeenLastCalledWith({
      errorPolicy: 'all',
      fetchPolicy: 'no-cache',
      query: profilePostsQuery,
      variables: {
        input: { after: 'new-chain-cursor', first: 8, userId: 'profile-user' },
      },
    })
  })

  it('preserves every displaced post when multiple posts are inserted at the head', async () => {
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection(['10', '9', '8', '7', '6', '5', '4', '3'].map(createPost), {
        endCursor: 'old-first-page-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection(['2', '1'].map(createPost), {
          endCursor: 'old-deepest-cursor',
          hasNextPage: true,
        }),
      },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(10))

    apiMocks.result.data = {
      profilePosts: createConnection(['13', '12', '11', '10', '9', '8', '7', '6'].map(createPost), {
        endCursor: 'new-first-page-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    expect(
      Array.from(view.container.querySelectorAll('article img')).map((image) =>
        image.getAttribute('alt'),
      ),
    ).toEqual([
      '13.jpg',
      '12.jpg',
      '11.jpg',
      '10.jpg',
      '9.jpg',
      '8.jpg',
      '7.jpg',
      '6.jpg',
      '5.jpg',
      '4.jpg',
      '3.jpg',
      '2.jpg',
      '1.jpg',
    ])
  })

  it('preserves order without duplicates across consecutive first-page polls', async () => {
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection(['10', '9', '8', '7', '6', '5', '4', '3'].map(createPost), {
        endCursor: 'initial-first-page-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection(['2', '1'].map(createPost), {
          endCursor: 'initial-deepest-cursor',
          hasNextPage: true,
        }),
      },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(10))

    apiMocks.result.data = {
      profilePosts: createConnection(['11', '10', '9', '8', '7', '6', '5', '4'].map(createPost), {
        endCursor: 'first-poll-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    apiMocks.result.data = {
      profilePosts: createConnection(['12', '11', '10', '9', '8', '7', '6', '5'].map(createPost), {
        endCursor: 'second-poll-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    expect(
      Array.from(view.container.querySelectorAll('article img')).map((image) =>
        image.getAttribute('alt'),
      ),
    ).toEqual([
      '12.jpg',
      '11.jpg',
      '10.jpg',
      '9.jpg',
      '8.jpg',
      '7.jpg',
      '6.jpg',
      '5.jpg',
      '4.jpg',
      '3.jpg',
      '2.jpg',
      '1.jpg',
    ])
  })

  it('refreshes the reconciliation snapshot without resetting pagination for the same ids', async () => {
    const initialPosts = ['10', '9', '8', '7', '6', '5', '4', '3'].map(createPost)
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection(initialPosts, {
        endCursor: 'first-page-cursor',
        hasNextPage: true,
      }),
    }

    const view = renderProfile()
    mountedRoots.push(view)
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(8))

    const refreshedBoundaryPost = createPost('3')
    const refreshedBoundaryAttachment = refreshedBoundaryPost.attachments[0]

    if (!refreshedBoundaryAttachment?.file) {
      throw new Error('Expected the post fixture to contain an image attachment.')
    }

    refreshedBoundaryAttachment.file.originalName = '3-refreshed.jpg'
    apiMocks.result.data = {
      profilePosts: createConnection([...initialPosts.slice(0, -1), refreshedBoundaryPost], {
        endCursor: 'same-head-new-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    apiMocks.result.data = {
      profilePosts: createConnection(['11', '10', '9', '8', '7', '6', '5', '4'].map(createPost), {
        endCursor: 'changed-head-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    expect(view.container.querySelector('img[alt="3-refreshed.jpg"]')).toBeInstanceOf(
      HTMLImageElement,
    )
    expect(view.container.querySelector('img[alt="3.jpg"]')).toBeNull()
  })

  it('keeps the deepest cursor when a poll returns the same first-page ids in the same order', async () => {
    const firstPagePosts = ['10', '9', '8', '7', '6', '5', '4', '3'].map(createPost)
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection(firstPagePosts, {
        endCursor: 'first-page-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection(['2', '1'].map(createPost), {
          endCursor: 'deepest-cursor',
          hasNextPage: true,
        }),
      },
    })
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([createPost('1')]),
      },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(10))

    apiMocks.result.data = {
      profilePosts: createConnection(firstPagePosts, {
        endCursor: 'same-head-new-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    await triggerIntersection()

    expect(apiMocks.query).toHaveBeenLastCalledWith({
      errorPolicy: 'all',
      fetchPolicy: 'no-cache',
      query: profilePostsQuery,
      variables: {
        input: { after: 'deepest-cursor', first: 8, userId: 'profile-user' },
      },
    })
    expect(view.container.querySelectorAll('article')).toHaveLength(10)
  })

  it('ignores an old-chain fetchMore response when the first page changes concurrently', async () => {
    const oldChainPage = createDeferred<PostConnection>()
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection(['10', '9', '8', '7', '6', '5', '4', '3'].map(createPost), {
        endCursor: 'old-first-page-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push(
      oldChainPage.promise.then((profilePosts) => ({ data: { profilePosts } })),
    )
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([createPost('2')]),
      },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    apiMocks.result.data = {
      profilePosts: createConnection(['11', '10', '9', '8', '7', '6', '5', '4'].map(createPost), {
        endCursor: 'new-first-page-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    await triggerIntersection()
    await waitFor(() => expect(apiMocks.query).toHaveBeenCalledTimes(3))
    expect(apiMocks.query).toHaveBeenLastCalledWith({
      errorPolicy: 'all',
      fetchPolicy: 'no-cache',
      query: profilePostsQuery,
      variables: {
        input: { after: 'new-first-page-cursor', first: 8, userId: 'profile-user' },
      },
    })

    oldChainPage.resolve(createConnection([createPost('stale-old-chain-post')]))
    await act(async () => {
      await Promise.resolve()
    })

    expect(view.container.querySelector('img[alt="stale-old-chain-post.jpg"]')).toBeNull()
    expect(view.container.textContent).not.toContain('Loading more publications...')
  })

  it('ignores an old-chain fetchMore rejection without clearing the new revision loading guard', async () => {
    const oldChainPage = createDeferred<PostConnection>()
    const newChainPage = createDeferred<PostConnection>()
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result.data = {
      profilePosts: createConnection(['10', '9', '8', '7', '6', '5', '4', '3'].map(createPost), {
        endCursor: 'old-first-page-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push(
      oldChainPage.promise.then((profilePosts) => ({ data: { profilePosts } })),
    )
    apiMocks.pendingAfterQueries.push(
      newChainPage.promise.then((profilePosts) => ({ data: { profilePosts } })),
    )
    apiMocks.pendingAfterQueries.push({
      data: { profilePosts: createConnection([createPost('1')]) },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    apiMocks.result.data = {
      profilePosts: createConnection(['11', '10', '9', '8', '7', '6', '5', '4'].map(createPost), {
        endCursor: 'new-first-page-cursor',
        hasNextPage: true,
      }),
    }
    act(() => renderProfilePage(view.root, 'profile-user'))

    await triggerIntersection()
    await waitFor(() => expect(apiMocks.query).toHaveBeenCalledTimes(3))
    expect(view.container.textContent).toContain('Loading more publications...')

    oldChainPage.reject(new Error('Old cursor is no longer valid'))
    await act(async () => {
      await Promise.resolve()
    })

    expect(view.container.textContent).toContain('Loading more publications...')
    expect(view.container.textContent).not.toContain('Old cursor is no longer valid')
    expect(apiMocks.query).toHaveBeenCalledTimes(3)

    newChainPage.resolve(
      createConnection(['4', '3', '2'].map(createPost), {
        endCursor: 'new-chain-cursor',
        hasNextPage: true,
      }),
    )
    await waitFor(() =>
      expect(view.container.textContent).not.toContain('Loading more publications...'),
    )

    expect(
      Array.from(view.container.querySelectorAll('article img')).map((image) =>
        image.getAttribute('alt'),
      ),
    ).toEqual([
      '11.jpg',
      '10.jpg',
      '9.jpg',
      '8.jpg',
      '7.jpg',
      '6.jpg',
      '5.jpg',
      '4.jpg',
      '3.jpg',
      '2.jpg',
    ])

    await triggerIntersection()
    await waitFor(() => expect(apiMocks.query).toHaveBeenCalledTimes(4))
    expect(apiMocks.query).toHaveBeenLastCalledWith({
      errorPolicy: 'all',
      fetchPolicy: 'no-cache',
      query: profilePostsQuery,
      variables: {
        input: { after: 'new-chain-cursor', first: 8, userId: 'profile-user' },
      },
    })
  })

  it('clears pagination history when userId changes and paginates from the new user cursor', async () => {
    apiMocks.getUser.mockImplementation((id: string) =>
      Promise.resolve(createUser({ id, username: id })),
    )
    apiMocks.result.data = {
      profilePosts: createConnection([createPost('user-a-first')], {
        endCursor: 'user-a-first-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([createPost('user-a-history')], {
          endCursor: 'user-a-deepest-cursor',
          hasNextPage: true,
        }),
      },
    })
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([createPost('user-b-history')]),
      },
    })
    apiMocks.result.variables = { input: { first: 8, userId: 'user-a' } }

    const view = renderProfile('user-a')
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))

    apiMocks.result.data = {
      profilePosts: createConnection([createPost('user-b-first')], {
        endCursor: 'user-b-first-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.result.variables = { input: { first: 8, userId: 'user-b' } }
    act(() => renderProfilePage(view.root, 'user-b'))

    await waitFor(() => expect(view.container.textContent).toContain('user-b'))
    expect(view.container.querySelector('img[alt="user-a-history.jpg"]')).toBeNull()

    await triggerIntersection()
    expect(apiMocks.query).toHaveBeenLastCalledWith({
      errorPolicy: 'all',
      fetchPolicy: 'no-cache',
      query: profilePostsQuery,
      variables: {
        input: { after: 'user-b-first-cursor', first: 8, userId: 'user-b' },
      },
    })
  })

  it('ignores a stale pagination response after userId changes', async () => {
    const stalePage = createDeferred<PostConnection>()
    apiMocks.getUser.mockImplementation((id: string) =>
      Promise.resolve(createUser({ id, username: id })),
    )
    apiMocks.result.data = {
      profilePosts: createConnection([createPost('first-user-post')], {
        endCursor: 'first-user-cursor',
        hasNextPage: true,
      }),
    }
    apiMocks.pendingAfterQueries.push(
      stalePage.promise.then((profilePosts) => ({ data: { profilePosts } })),
    )
    apiMocks.result.variables = { input: { first: 8, userId: 'first-user' } }

    const view = renderProfile('first-user')
    mountedRoots.push(view)

    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    apiMocks.result.data = {
      profilePosts: createConnection([createPost('second-user-post')]),
    }
    apiMocks.result.variables = { input: { first: 8, userId: 'second-user' } }
    act(() =>
      view.root.render(
        <I18nProvider>
          <ProfilePage userId="second-user" />
        </I18nProvider>,
      ),
    )

    await waitFor(() => expect(view.container.textContent).toContain('second-user'))
    stalePage.resolve(createConnection([createPost('stale-post')]))

    await act(async () => {
      await Promise.resolve()
    })

    expect(view.container.querySelector('img[alt="second-user-post.jpg"]')).toBeInstanceOf(
      HTMLImageElement,
    )
    expect(view.container.querySelector('img[alt="stale-post.jpg"]')).toBeNull()
  })

  it('does not write a rejected initial profilePosts response into Apollo cache', async () => {
    const cache = new InMemoryCache()
    const apolloClient = new ApolloClient({
      cache,
      link: new ApolloLink(
        () =>
          new Observable((observer) => {
            observer.error(new Error('Unexpected Apollo network request in ProfilePage tests.'))
          }),
      ),
    })
    apiMocks.readQuery.mockImplementation((options) => apolloClient.readQuery(options))
    apiMocks.writeQuery.mockImplementation((options) => {
      apolloClient.writeQuery(options)
    })
    apiMocks.query.mockResolvedValue({
      data: {
        profilePosts: createConnection([createPost('rejected-initial')], {
          endCursor: 'rejected-cursor',
          hasNextPage: false,
        }),
      },
      error: new CombinedGraphQLErrors({
        errors: [{ message: 'Failure', path: ['profilePosts'] }],
      }),
    })
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result = {
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() =>
      expect(view.container.textContent).toContain('Profile loading failed. Please try again.'),
    )
    expect(apiMocks.writeQuery).not.toHaveBeenCalled()
    expect(
      cache.readQuery({
        query: profilePostsQuery,
        variables: { input: { first: 8, userId: 'profile-user' } },
      }),
    ).toBeNull()
    expect(JSON.stringify(cache.extract())).not.toContain('rejected-initial')
  })

  it('does not replace good Apollo cache data with a rejected poll response', async () => {
    vi.useFakeTimers()
    const cache = new InMemoryCache()
    const apolloClient = new ApolloClient({
      cache,
      link: new ApolloLink(
        () =>
          new Observable((observer) => {
            observer.error(new Error('Unexpected Apollo network request in ProfilePage tests.'))
          }),
      ),
    })
    const firstPage = createConnection([createPost('post-1'), createPost('post-2')], {
      endCursor: 'end-cursor-1',
      hasNextPage: false,
    })
    apiMocks.readQuery.mockImplementation((options) => apolloClient.readQuery(options))
    apiMocks.writeQuery.mockImplementation((options) => {
      apolloClient.writeQuery(options)
      apiMocks.result = {
        ...apiMocks.result,
        data: options.data,
        variables: options.variables ?? apiMocks.result.variables,
      }
    })
    apiMocks.query.mockResolvedValueOnce({ data: { profilePosts: firstPage } }).mockResolvedValue({
      data: {
        profilePosts: createConnection([createPost('broken-poll')], {
          endCursor: 'broken-cursor',
          hasNextPage: false,
        }),
      },
      error: new CombinedGraphQLErrors({
        errors: [{ message: 'Failure', path: ['profilePosts'] }],
      }),
    })
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result = {
      data: { profilePosts: firstPage },
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }

    const view = renderProfile()
    mountedRoots.push(view)

    await act(async () => {
      vi.advanceTimersByTime(0)
      await Promise.resolve()
    })

    expect(view.container.querySelectorAll('article')).toHaveLength(2)

    await act(async () => {
      vi.advanceTimersByTime(60_000)
      await Promise.resolve()
    })

    expect(view.container.querySelectorAll('article')).toHaveLength(2)
    expect(view.container.querySelector('img[alt="broken-poll.jpg"]')).toBeNull()
    const cached = cache.readQuery<ProfilePostsQueryData>({
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })
    expect(cached?.profilePosts.pageInfo).toEqual(firstPage.pageInfo)
    expect(cached?.profilePosts.edges).toHaveLength(2)
    expect(JSON.stringify(cache.extract())).not.toContain('broken-poll')
    vi.useRealTimers()
  })

  it('keeps accepted first-page cache data when a rejected loadMore response arrives', async () => {
    const cache = new InMemoryCache()
    const apolloClient = new ApolloClient({
      cache,
      link: new ApolloLink(
        () =>
          new Observable((observer) => {
            observer.error(new Error('Unexpected Apollo network request in ProfilePage tests.'))
          }),
      ),
    })
    apiMocks.readQuery.mockImplementation((options) => apolloClient.readQuery(options))
    apiMocks.writeQuery.mockImplementation((options) => {
      apolloClient.writeQuery(options)
      if (!options.variables?.input?.after) {
        apiMocks.result = {
          ...apiMocks.result,
          data: options.data,
          variables: options.variables ?? apiMocks.result.variables,
        }
      }
    })

    const firstPage = createConnection([createPost('post-1')], {
      endCursor: 'end-cursor-1',
      hasNextPage: true,
    })
    apiMocks.pendingAfterQueries.push({
      data: {
        profilePosts: createConnection([createPost('rejected-post-2')], {
          endCursor: 'rejected-cursor-2',
          hasNextPage: false,
        }),
      },
      error: new CombinedGraphQLErrors({
        errors: [{ message: 'Failure', path: ['profilePosts'] }],
      }),
    })
    apiMocks.query.mockImplementation(
      async (options: {
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        if (options.variables?.input?.after) {
          const pending = apiMocks.pendingAfterQueries.shift()

          if (!pending) {
            throw new Error('Unexpected profile posts pagination query.')
          }

          return pending
        }

        return { data: { profilePosts: firstPage } }
      },
    )
    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.result = {
      data: { profilePosts: firstPage },
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(1))
    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    await waitFor(() =>
      expect(view.container.textContent).toContain(
        'Could not load more publications. Please try again.',
      ),
    )
    expect(view.container.querySelector('img[alt="rejected-post-2.jpg"]')).toBeNull()

    const cachedFirstPage = cache.readQuery<ProfilePostsQueryData>({
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })
    expect(cachedFirstPage?.profilePosts.pageInfo).toEqual(firstPage.pageInfo)
    expect(JSON.stringify(cache.extract())).not.toContain('rejected-post-2')
    expect(JSON.stringify(cache.extract())).not.toContain('rejected-cursor-2')
  })

  it('writes the validated second page into Apollo cache and renders 8 + 8 posts', async () => {
    const { cache } = bindRealApolloCache()
    const firstPagePosts = Array.from({ length: 8 }, (_, index) =>
      createCachedPost(`page1-${index + 1}`),
    )
    const secondPagePosts = Array.from({ length: 8 }, (_, index) =>
      createCachedPost(`page2-${index + 1}`),
    )
    const firstPage = createConnection(firstPagePosts, {
      endCursor: 'end-cursor-1',
      hasNextPage: true,
    })
    const secondPage = createConnection(secondPagePosts, {
      endCursor: 'end-cursor-2',
      hasNextPage: false,
    })

    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.pendingAfterQueries.push({ data: { profilePosts: secondPage } })
    apiMocks.query.mockImplementation(
      async (options: {
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        if (options.variables?.input?.after) {
          const pending = apiMocks.pendingAfterQueries.shift()

          if (!pending) {
            throw new Error('Unexpected profile posts pagination query.')
          }

          return pending
        }

        return { data: { profilePosts: firstPage } }
      },
    )
    apiMocks.result = {
      data: { profilePosts: firstPage },
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }
    cache.writeQuery({
      data: { profilePosts: firstPage },
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(8))
    await waitFor(() => expect(observerRecords.some(({ active }) => active)).toBe(true))
    await triggerIntersection()

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(16))
    expect(apiMocks.writeQuery).toHaveBeenCalledWith({
      data: { profilePosts: secondPage },
      query: profilePostsQuery,
      variables: {
        input: { after: 'end-cursor-1', first: 8, userId: 'profile-user' },
      },
    })

    const cachedSecondPage = cache.readQuery<ProfilePostsQueryData>({
      query: profilePostsQuery,
      variables: { input: { after: 'end-cursor-1', first: 8, userId: 'profile-user' } },
    })
    expect(cachedSecondPage?.profilePosts.edges.map(({ node }) => node.id)).toEqual(
      secondPagePosts.map(({ id }) => id),
    )
    expect(cache.extract()['PostEntity:page2-1']).toBeTruthy()
    expect(view.container.querySelector('img[alt="page2-8.jpg"]')).toBeInstanceOf(HTMLImageElement)
  })

  it('hides a deleted first-page post immediately without waiting for polling', async () => {
    const { cache } = bindRealApolloCache()
    const firstPage = createConnection(
      [createCachedPost('keep-1'), createCachedPost('delete-me'), createCachedPost('keep-2')],
      { endCursor: 'end-cursor-1', hasNextPage: false },
    )

    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.query.mockResolvedValue({ data: { profilePosts: firstPage } })
    apiMocks.result = {
      data: { profilePosts: firstPage },
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }
    cache.writeQuery({
      data: { profilePosts: firstPage },
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(3))

    const deletedPostCacheId = cache.identify({
      __typename: 'PostEntity',
      id: 'delete-me',
    })
    expect(deletedPostCacheId).toBeTruthy()
    cache.evict({ id: deletedPostCacheId! })
    cache.gc()

    act(() => renderProfilePage(view.root, 'profile-user'))

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))
    expect(view.container.querySelector('img[alt="delete-me.jpg"]')).toBeNull()
    expect(view.container.querySelector('img[alt="keep-1.jpg"]')).toBeInstanceOf(HTMLImageElement)
    expect(view.container.querySelector('img[alt="keep-2.jpg"]')).toBeInstanceOf(HTMLImageElement)
  })

  it('hides a deleted second-page post immediately without waiting for polling', async () => {
    const { cache } = bindRealApolloCache()
    const firstPage = createConnection([createCachedPost('page1-1')], {
      endCursor: 'end-cursor-1',
      hasNextPage: true,
    })
    const secondPage = createConnection(
      [createCachedPost('page2-keep'), createCachedPost('page2-delete')],
      { endCursor: 'end-cursor-2', hasNextPage: false },
    )

    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.pendingAfterQueries.push({ data: { profilePosts: secondPage } })
    apiMocks.query.mockImplementation(
      async (options: {
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        if (options.variables?.input?.after) {
          const pending = apiMocks.pendingAfterQueries.shift()

          if (!pending) {
            throw new Error('Unexpected profile posts pagination query.')
          }

          return pending
        }

        return { data: { profilePosts: firstPage } }
      },
    )
    apiMocks.result = {
      data: { profilePosts: firstPage },
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }
    cache.writeQuery({
      data: { profilePosts: firstPage },
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(1))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(3))

    const deletedPostCacheId = cache.identify({
      __typename: 'PostEntity',
      id: 'page2-delete',
    })
    expect(deletedPostCacheId).toBeTruthy()
    cache.evict({ id: deletedPostCacheId! })
    cache.gc()

    act(() => renderProfilePage(view.root, 'profile-user'))

    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(2))
    expect(view.container.querySelector('img[alt="page2-delete.jpg"]')).toBeNull()
    expect(view.container.querySelector('img[alt="page2-keep.jpg"]')).toBeInstanceOf(
      HTMLImageElement,
    )
    expect(view.container.querySelector('img[alt="page1-1.jpg"]')).toBeInstanceOf(HTMLImageElement)
  })

  it('keeps loaded pagination after a successful first-page poll', async () => {
    vi.useFakeTimers()
    const { cache } = bindRealApolloCache()
    const firstPage = createConnection(
      Array.from({ length: 8 }, (_, index) => createCachedPost(`page1-${index + 1}`)),
      { endCursor: 'end-cursor-1', hasNextPage: true },
    )
    const secondPage = createConnection(
      Array.from({ length: 8 }, (_, index) => createCachedPost(`page2-${index + 1}`)),
      { endCursor: 'end-cursor-2', hasNextPage: false },
    )
    const polledFirstPage = createConnection(
      Array.from({ length: 8 }, (_, index) => createCachedPost(`page1-${index + 1}`)),
      { endCursor: 'end-cursor-1', hasNextPage: true },
    )

    apiMocks.getUser.mockResolvedValue(createUser())
    apiMocks.pendingAfterQueries.push({ data: { profilePosts: secondPage } })
    let firstPageRequests = 0
    apiMocks.query.mockImplementation(
      async (options: {
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        if (options.variables?.input?.after) {
          const pending = apiMocks.pendingAfterQueries.shift()

          if (!pending) {
            throw new Error('Unexpected profile posts pagination query.')
          }

          return pending
        }

        firstPageRequests += 1
        return {
          data: {
            profilePosts: firstPageRequests === 1 ? firstPage : polledFirstPage,
          },
        }
      },
    )
    apiMocks.result = {
      data: { profilePosts: firstPage },
      loading: false,
      variables: { input: { first: 8, userId: 'profile-user' } },
    }
    cache.writeQuery({
      data: { profilePosts: firstPage },
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'profile-user' } },
    })

    const view = renderProfile()
    mountedRoots.push(view)

    await act(async () => {
      vi.advanceTimersByTime(0)
      await Promise.resolve()
    })
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(8))
    await triggerIntersection()
    await waitFor(() => expect(view.container.querySelectorAll('article')).toHaveLength(16))

    await act(async () => {
      vi.advanceTimersByTime(60_000)
      await Promise.resolve()
    })

    expect(view.container.querySelectorAll('article')).toHaveLength(16)
    expect(view.container.querySelector('img[alt="page2-8.jpg"]')).toBeInstanceOf(HTMLImageElement)
    expect(
      cache.readQuery<ProfilePostsQueryData>({
        query: profilePostsQuery,
        variables: { input: { after: 'end-cursor-1', first: 8, userId: 'profile-user' } },
      })?.profilePosts.edges,
    ).toHaveLength(8)
    vi.useRealTimers()
  })

  it('ignores a stale profile A refresh after switching to profile B', async () => {
    const stalePage = createDeferred<PostConnection>()
    const cache = new InMemoryCache()
    const apolloClient = new ApolloClient({
      cache,
      link: new ApolloLink(
        () =>
          new Observable((observer) => {
            observer.error(new Error('Unexpected Apollo network request in ProfilePage tests.'))
          }),
      ),
    })
    apiMocks.readQuery.mockImplementation((options) => apolloClient.readQuery(options))
    apiMocks.writeQuery.mockImplementation((options) => {
      apolloClient.writeQuery(options)
      if (!options.variables?.input?.after) {
        apiMocks.result = {
          ...apiMocks.result,
          data: options.data,
          variables: options.variables ?? apiMocks.result.variables,
        }
      }
    })
    apiMocks.getUser.mockImplementation((id: string) =>
      Promise.resolve(createUser({ id, username: id })),
    )
    apiMocks.query.mockImplementation(
      async (options: {
        variables?: { input?: { after?: string; first?: number; userId: string } }
      }) => {
        if (options.variables?.input?.after) {
          const pending = apiMocks.pendingAfterQueries.shift()

          if (!pending) {
            throw new Error('Unexpected profile posts pagination query.')
          }

          return pending
        }

        if (options.variables?.input?.userId === 'user-a') {
          return stalePage.promise.then((profilePosts) => ({ data: { profilePosts } }))
        }

        return {
          data: {
            profilePosts: createConnection([createPost('user-b-post')]),
          },
        }
      },
    )
    apiMocks.result = {
      loading: false,
      variables: { input: { first: 8, userId: 'user-a' } },
    }

    const view = renderProfile('user-a')
    mountedRoots.push(view)

    await act(async () => {
      await Promise.resolve()
    })

    apiMocks.result = {
      loading: false,
      variables: { input: { first: 8, userId: 'user-b' } },
    }
    act(() => renderProfilePage(view.root, 'user-b'))

    await waitFor(() => expect(view.container.textContent).toContain('user-b'))
    await waitFor(() =>
      expect(view.container.querySelector('img[alt="user-b-post.jpg"]')).toBeInstanceOf(
        HTMLImageElement,
      ),
    )

    const writeCallsBeforeStaleResolve = apiMocks.writeQuery.mock.calls.length
    stalePage.resolve(createConnection([createPost('stale-a-post')]))

    await act(async () => {
      await Promise.resolve()
    })

    expect(view.container.querySelector('img[alt="stale-a-post.jpg"]')).toBeNull()
    expect(apiMocks.writeQuery.mock.calls.length).toBe(writeCallsBeforeStaleResolve)
    const cachedB = cache.readQuery<ProfilePostsQueryData>({
      query: profilePostsQuery,
      variables: { input: { first: 8, userId: 'user-b' } },
    })
    expect(cachedB?.profilePosts.edges).toHaveLength(1)
    expect(JSON.stringify(cache.extract())).not.toContain('stale-a-post')
  })
})
