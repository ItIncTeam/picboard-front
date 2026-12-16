import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as PostEntityModule from '@/entities/post'

import { synchronizeDeletedPost } from './synchronizeDeletedPost'

const synchronizationMocks = vi.hoisted(() => ({
  evict: vi.fn(),
  extract: vi.fn(),
  feed: vi.fn(),
  gc: vi.fn(),
  identify: vi.fn(),
  profilePosts: vi.fn(),
  revalidatePublicHome: vi.fn(),
}))

vi.mock('@/entities/post', async () => {
  const actual = await vi.importActual<typeof PostEntityModule>('@/entities/post')

  return {
    ...actual,
    feed: synchronizationMocks.feed,
    profilePosts: synchronizationMocks.profilePosts,
  }
})

vi.mock('@/shared/api', () => ({
  apolloClient: {
    cache: {
      evict: synchronizationMocks.evict,
      extract: synchronizationMocks.extract,
      gc: synchronizationMocks.gc,
      identify: synchronizationMocks.identify,
    },
  },
}))

vi.mock('@/entities/post/server', () => ({
  revalidatePublicHome: synchronizationMocks.revalidatePublicHome,
}))

describe('synchronizeDeletedPost', () => {
  beforeEach(() => {
    synchronizationMocks.evict.mockReset()
    synchronizationMocks.extract.mockReset()
    synchronizationMocks.feed.mockReset()
    synchronizationMocks.gc.mockReset()
    synchronizationMocks.identify.mockReset()
    synchronizationMocks.profilePosts.mockReset()
    synchronizationMocks.revalidatePublicHome.mockReset()
    synchronizationMocks.feed.mockResolvedValue([])
    synchronizationMocks.profilePosts.mockResolvedValue({
      edges: [],
      pageInfo: { endCursor: null, hasNextPage: false, startCursor: null },
    })
    synchronizationMocks.revalidatePublicHome.mockResolvedValue(undefined)
    synchronizationMocks.identify.mockReturnValue('PostEntity:post-1')
    synchronizationMocks.extract.mockReturnValue({
      'PostEntity:post-1': { ownerId: 'owner-1' },
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('refreshes feed and owner profile through validated queries and invalidates Public Home', async () => {
    await expect(synchronizeDeletedPost('post-1')).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(synchronizationMocks.profilePosts).toHaveBeenCalledWith({
      first: 8,
      userId: 'owner-1',
    })
    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
  })

  it('uses explicit ownerId for profile refresh', async () => {
    await expect(synchronizeDeletedPost('post-1', 'explicit-owner')).resolves.toBeUndefined()

    expect(synchronizationMocks.profilePosts).toHaveBeenCalledWith({
      first: 8,
      userId: 'explicit-owner',
    })
  })

  it('evicts the deleted PostEntity so post details cannot read it from cache', async () => {
    await expect(synchronizeDeletedPost('post-1')).resolves.toBeUndefined()

    expect(synchronizationMocks.identify).toHaveBeenCalledWith({
      __typename: 'PostEntity',
      id: 'post-1',
    })
    expect(synchronizationMocks.evict).toHaveBeenCalledWith({
      id: 'PostEntity:post-1',
    })
    expect(synchronizationMocks.gc).toHaveBeenCalledTimes(1)
  })

  it('isolates and identifies a Feed synchronization failure', async () => {
    const feedError = new Error('Feed unavailable.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    synchronizationMocks.feed.mockRejectedValueOnce(feedError)

    await expect(synchronizeDeletedPost('post-feed-failure')).resolves.toBeUndefined()

    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[DeletePost] post-delete synchronization failed', {
      operation: 'feed',
      postId: 'post-feed-failure',
      reason: feedError,
    })
  })

  it('isolates and identifies a Public Home invalidation failure', async () => {
    const invalidationError = new Error('Invalidation unavailable.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    synchronizationMocks.revalidatePublicHome.mockRejectedValueOnce(invalidationError)

    await expect(synchronizeDeletedPost('post-invalidation-failure')).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[DeletePost] post-delete synchronization failed', {
      operation: 'public-home',
      postId: 'post-invalidation-failure',
      reason: invalidationError,
    })
  })
})
