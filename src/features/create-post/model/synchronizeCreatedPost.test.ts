import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as PostEntityModule from '@/entities/post'

import { synchronizeCreatedPost } from './synchronizeCreatedPost'

const synchronizationMocks = vi.hoisted(() => ({
  feed: vi.fn(),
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

vi.mock('@/entities/post/server', () => ({
  revalidatePublicHome: synchronizationMocks.revalidatePublicHome,
}))

describe('synchronizeCreatedPost', () => {
  beforeEach(() => {
    synchronizationMocks.feed.mockReset()
    synchronizationMocks.profilePosts.mockReset()
    synchronizationMocks.revalidatePublicHome.mockReset()
    synchronizationMocks.feed.mockResolvedValue([])
    synchronizationMocks.profilePosts.mockResolvedValue({
      edges: [],
      pageInfo: { endCursor: null, hasNextPage: false, startCursor: null },
    })
    synchronizationMocks.revalidatePublicHome.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('refreshes feed and owner profile through validated queries and invalidates Public Home', async () => {
    await expect(synchronizeCreatedPost('post-1', 'owner-1')).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(synchronizationMocks.profilePosts).toHaveBeenCalledWith({
      first: 8,
      userId: 'owner-1',
    })
    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
  })

  it('isolates and identifies a Feed synchronization failure', async () => {
    const feedError = new Error('Feed unavailable.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    synchronizationMocks.feed.mockRejectedValueOnce(feedError)

    await expect(synchronizeCreatedPost('post-feed-failure', 'owner-1')).resolves.toBeUndefined()

    expect(synchronizationMocks.profilePosts).toHaveBeenCalledTimes(1)
    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[CreatePost] post-create synchronization failed', {
      operation: 'feed',
      postId: 'post-feed-failure',
      reason: feedError,
    })
  })

  it('isolates and identifies a profile posts synchronization failure', async () => {
    const profileError = new Error('Profile posts unavailable.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    synchronizationMocks.profilePosts.mockRejectedValueOnce(profileError)

    await expect(synchronizeCreatedPost('post-profile-failure', 'owner-1')).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(synchronizationMocks.revalidatePublicHome).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[CreatePost] post-create synchronization failed', {
      operation: 'profile-posts',
      postId: 'post-profile-failure',
      reason: profileError,
    })
  })

  it('isolates and identifies a Public Home invalidation failure', async () => {
    const invalidationError = new Error('Invalidation unavailable.')
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    synchronizationMocks.revalidatePublicHome.mockRejectedValueOnce(invalidationError)

    await expect(
      synchronizeCreatedPost('post-invalidation-failure', 'owner-1'),
    ).resolves.toBeUndefined()

    expect(synchronizationMocks.feed).toHaveBeenCalledTimes(1)
    expect(synchronizationMocks.profilePosts).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledWith('[CreatePost] post-create synchronization failed', {
      operation: 'public-home',
      postId: 'post-invalidation-failure',
      reason: invalidationError,
    })
  })
})
