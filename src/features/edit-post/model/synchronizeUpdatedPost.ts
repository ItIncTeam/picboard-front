import { feed, PROFILE_POSTS_PAGE_SIZE, profilePosts } from '@/entities/post'
import { revalidatePublicHome } from '@/entities/post/server'
import { apolloClient } from '@/shared/api'

type PostUpdateSyncOperation = 'feed' | 'profile-posts' | 'public-home'

function startSyncOperation(operation: () => PromiseLike<unknown> | unknown): Promise<unknown> {
  try {
    return Promise.resolve(operation())
  } catch (error) {
    return Promise.reject(error)
  }
}

function logSyncFailure(operation: PostUpdateSyncOperation, postId: string, reason: unknown): void {
  console.error('[EditPost] post-update synchronization failed', {
    operation,
    postId,
    reason,
  })
}

function readPostOwnerId(postId: string): string | null {
  const cacheId = apolloClient.cache.identify({
    __typename: 'PostEntity',
    id: postId,
  })

  if (!cacheId) {
    return null
  }

  const cacheSnapshot = apolloClient.cache.extract() as Record<string, unknown>
  const cachedPost = cacheSnapshot[cacheId] as { ownerId?: unknown } | undefined

  return typeof cachedPost?.ownerId === 'string' ? cachedPost.ownerId : null
}

export async function synchronizeUpdatedPost(postId: string): Promise<void> {
  const ownerId = readPostOwnerId(postId)
  const feedSync = startSyncOperation(() => feed())
  const profilePostsSync = ownerId
    ? startSyncOperation(() =>
        profilePosts({
          first: PROFILE_POSTS_PAGE_SIZE,
          userId: ownerId,
        }),
      )
    : Promise.resolve()
  const publicHomeInvalidation = startSyncOperation(revalidatePublicHome)
  const [feedResult, profilePostsResult, publicHomeResult] = await Promise.allSettled([
    feedSync,
    profilePostsSync,
    publicHomeInvalidation,
  ])

  if (feedResult.status === 'rejected') {
    logSyncFailure('feed', postId, feedResult.reason)
  }

  if (profilePostsResult.status === 'rejected') {
    logSyncFailure('profile-posts', postId, profilePostsResult.reason)
  }

  if (publicHomeResult.status === 'rejected') {
    logSyncFailure('public-home', postId, publicHomeResult.reason)
  }
}
