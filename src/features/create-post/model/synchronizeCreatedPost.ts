import { feed, PROFILE_POSTS_PAGE_SIZE, profilePosts } from '@/entities/post'
import { revalidatePublicHome } from '@/entities/post/server'

type PostCreateSyncOperation = 'feed' | 'profile-posts' | 'public-home'

function startSyncOperation(operation: () => PromiseLike<unknown> | unknown): Promise<unknown> {
  try {
    return Promise.resolve(operation())
  } catch (error) {
    return Promise.reject(error)
  }
}

function logSyncFailure(operation: PostCreateSyncOperation, postId: string, reason: unknown): void {
  console.error('[CreatePost] post-create synchronization failed', {
    operation,
    postId,
    reason,
  })
}

export async function synchronizeCreatedPost(postId: string, ownerId: string): Promise<void> {
  const feedSync = startSyncOperation(() => feed())
  const profilePostsSync = startSyncOperation(() =>
    profilePosts({
      first: PROFILE_POSTS_PAGE_SIZE,
      userId: ownerId,
    }),
  )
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
