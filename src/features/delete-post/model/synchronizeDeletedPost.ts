import { feed, PROFILE_POSTS_PAGE_SIZE, profilePosts } from '@/entities/post'
import { revalidatePublicHome } from '@/entities/post/server'
import { apolloClient } from '@/shared/api'

type PostDeleteSyncOperation = 'feed' | 'profile-posts' | 'public-home'

function startSyncOperation(operation: () => PromiseLike<unknown> | unknown): Promise<unknown> {
  try {
    return Promise.resolve(operation())
  } catch (error) {
    return Promise.reject(error)
  }
}

function logSyncFailure(operation: PostDeleteSyncOperation, postId: string, reason: unknown): void {
  console.error('[DeletePost] post-delete synchronization failed', {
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

function evictDeletedPost(postId: string): void {
  const postCacheId = apolloClient.cache.identify({
    __typename: 'PostEntity',
    id: postId,
  })

  if (postCacheId) {
    apolloClient.cache.evict({ id: postCacheId })
  }

  apolloClient.cache.gc()
}

export async function synchronizeDeletedPost(postId: string, ownerId?: string): Promise<void> {
  const resolvedOwnerId = ownerId ?? readPostOwnerId(postId)
  const feedSync = startSyncOperation(() => feed())
  const profilePostsSync = resolvedOwnerId
    ? startSyncOperation(() =>
        profilePosts({
          first: PROFILE_POSTS_PAGE_SIZE,
          userId: resolvedOwnerId,
        }),
      )
    : Promise.resolve()
  const publicHomeInvalidation = startSyncOperation(revalidatePublicHome)
  const [feedResult, profilePostsResult, publicHomeResult] = await Promise.allSettled([
    feedSync,
    profilePostsSync,
    publicHomeInvalidation,
  ])

  evictDeletedPost(postId)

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
