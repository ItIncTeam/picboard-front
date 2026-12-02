import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as PostEntityModule from '@/entities/post'

import { synchronizeUpdatedPost } from './synchronizeUpdatedPost'

const synchronizationMocks = vi.hoisted(() => ({
  extract: vi.fn(),
  feed: vi.fn(),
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
      extract: synchronizationMocks.extract,
      identify: synchronizationMocks.identify,
    },
  },
}))

vi.mock('@/entities/post/server', () => ({
  revalidatePublicHome: synchronizationMocks.revalidatePublicHome,
}))

describe('synchronizeUpdatedPost', () => {
  beforeEach(() => {
    synchronizationMocks.extract.mockReset()
    synchronizationMocks.feed.mockReset()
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
    await expect(synchronizeUpdatedPost('post-1')).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(synchronizationMocks.profilePosts).toHaveBeenCalledWith({
      first: 8,
      userId: 'owner-1',
    })
    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
  })

  it('skips profile refresh when owner id is unavailable', async () => {
    synchronizationMocks.identify.mockReturnValue(undefined)

    await expect(synchronizeUpdatedPost('post-1')).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(synchronizationMocks.profilePosts).not.toHaveBeenCalled()
    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
  })

  it('isolates and identifies a Feed synchronization failure', async () => {
    const feedError = new Error('Feed unavailable.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    synchronizationMocks.feed.mockRejectedValueOnce(feedError)

    await expect(synchronizeUpdatedPost('post-feed-failure')).resolves.toBeUndefined()

    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[EditPost] post-update synchronization failed', {
      operation: 'feed',
      postId: 'post-feed-failure',
      reason: feedError,
    })
  })

  it('isolates and identifies a Public Home invalidation failure', async () => {
    const invalidationError = new Error('Invalidation unavailable.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    synchronizationMocks.revalidatePublicHome.mockRejectedValueOnce(invalidationError)

    await expect(synchronizeUpdatedPost('post-invalidation-failure')).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[EditPost] post-update synchronization failed', {
      operation: 'public-home',
      postId: 'post-invalidation-failure',
      reason: invalidationError,
    })
  })
})
