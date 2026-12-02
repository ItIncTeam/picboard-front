'use client'

import { gql } from '@apollo/client'
import type { ApolloClient } from '@apollo/client/core'
import { CombinedGraphQLErrors } from '@apollo/client/errors'
import { useApolloClient, useFragment, useQuery } from '@apollo/client/react'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'

import {
  isConsistentProfilePostsAuthorError,
  isPostConnection,
  mapPostEntitiesToPosts,
  PostGrid,
  PROFILE_POSTS_PAGE_SIZE,
  profilePostsQuery,
  type PageInfo,
  type PostConnection,
  type PostEntity,
  type ProfilePostsQueryData,
  type ProfilePostsQueryVariables,
} from '@/entities/post'
import { getUser, type PublicUser } from '@/entities/user'
import { useSession } from '@/features/auth/session-management'
import { useI18n } from '@/shared/lib/i18n'
import { Button } from '@/shared/ui/button'
import { RoutePlaceholder } from '@/views/route-placeholder'

import type { InitialProfileData } from './api'
import { ProfileHeader } from './ProfileHeader'
import styles from './profile-page.module.css'

const profilePostPresenceFragment = gql`
  fragment ProfilePostCachePresence on PostEntity {
    id
  }
`

type ProfilePostPresenceTickerProps = {
  onPresenceChangeAction: (postId: string, complete: boolean) => void
  postId: string
}

function ProfilePostPresenceTicker({
  onPresenceChangeAction,
  postId,
}: ProfilePostPresenceTickerProps) {
  const { complete } = useFragment({
    fragment: profilePostPresenceFragment,
    from: {
      __typename: 'PostEntity',
      id: postId,
    },
  })
  const previousCompleteRef = useRef<boolean | null>(null)

  useEffect(() => {
    if (previousCompleteRef.current === null) {
      previousCompleteRef.current = complete
      return
    }

    if (previousCompleteRef.current === complete) {
      return
    }

    previousCompleteRef.current = complete
    onPresenceChangeAction(postId, complete)
  }, [complete, onPresenceChangeAction, postId])

  return null
}

type ProfilePageProps = {
  initialData?: InitialProfileData
  userId: string
}

type ProfileUserState =
  | { status: 'error'; userId: string }
  | { status: 'loading'; userId: string }
  | { status: 'not-found'; userId: string }
  | { status: 'ready'; user: PublicUser; userId: string }

type PaginationState = {
  firstPageSnapshot: PostEntity[]
  hasFirstPageSnapshot: boolean
  history: PostEntity[]
  pageInfo: PageInfo | null
  revision: number
  userId: string
}

type PaginationStatus = {
  error: boolean
  isLoading: boolean
  revision: number
  userId: string
}

type ProfilePostsRequestStatus = {
  status: 'error' | 'loading' | 'ready'
  userId: string
}

function areAllowedProfilePostsErrors(
  error: Error | undefined,
  connection: PostConnection | undefined,
): boolean {
  if (!connection || !isPostConnection(connection)) {
    return false
  }

  if (!error) {
    return true
  }

  if (!CombinedGraphQLErrors.is(error)) {
    return false
  }

  return error.errors.every((graphQLError) =>
    isConsistentProfilePostsAuthorError(graphQLError.path, connection),
  )
}

function mergePosts(currentPosts: PostEntity[], nextPosts: PostEntity[]): PostEntity[] {
  const currentIds = new Set(currentPosts.map(({ id }) => id))

  return [...currentPosts, ...nextPosts.filter(({ id }) => !currentIds.has(id))]
}

function hasSamePostOrder(previousPosts: PostEntity[], currentPosts: PostEntity[]): boolean {
  return (
    previousPosts.length === currentPosts.length &&
    previousPosts.every(({ id }, index) => id === currentPosts[index]?.id)
  )
}

function createPaginationState(userId: string): PaginationState {
  return {
    firstPageSnapshot: [],
    hasFirstPageSnapshot: false,
    history: [],
    pageInfo: null,
    revision: 0,
    userId,
  }
}

function isHeadInsert(previousPosts: PostEntity[], currentPosts: PostEntity[]): boolean {
  const previousFirstId = previousPosts[0]?.id

  if (!previousFirstId) {
    return false
  }

  const previousFirstIndexInCurrent = currentPosts.findIndex(({ id }) => id === previousFirstId)

  return previousFirstIndexInCurrent > 0
}

function isCachedPostPresent(apolloClient: ApolloClient, postId: string): boolean {
  const cacheId = apolloClient.cache.identify({
    __typename: 'PostEntity',
    id: postId,
  })

  if (!cacheId) {
    return true
  }

  const cacheSnapshot = apolloClient.cache.extract() as Record<string, unknown>

  return cacheSnapshot[cacheId] !== undefined
}

function reconcileFirstPage(
  state: PaginationState,
  firstPagePosts: PostEntity[],
  firstPageInfo: PageInfo,
): PaginationState {
  if (!state.hasFirstPageSnapshot) {
    return {
      ...state,
      firstPageSnapshot: firstPagePosts,
      hasFirstPageSnapshot: true,
      pageInfo: firstPageInfo,
    }
  }

  if (hasSamePostOrder(state.firstPageSnapshot, firstPagePosts)) {
    const hasSamePostReferences = state.firstPageSnapshot.every(
      (post, index) => post === firstPagePosts[index],
    )

    return hasSamePostReferences ? state : { ...state, firstPageSnapshot: firstPagePosts }
  }

  const currentFirstPageIds = new Set(firstPagePosts.map(({ id }) => id))
  const removedFromFirstPage = state.firstPageSnapshot.filter(
    ({ id }) => !currentFirstPageIds.has(id),
  )

  if (isHeadInsert(state.firstPageSnapshot, firstPagePosts)) {
    return {
      ...state,
      firstPageSnapshot: firstPagePosts,
      history: mergePosts(removedFromFirstPage, state.history),
      pageInfo: firstPageInfo,
      revision: state.revision + 1,
    }
  }

  const removedIds = new Set(removedFromFirstPage.map(({ id }) => id))

  return {
    ...state,
    firstPageSnapshot: firstPagePosts,
    history: state.history.filter(({ id }) => !removedIds.has(id)),
    pageInfo: firstPageInfo,
    revision: state.revision + 1,
  }
}

export function ProfilePage({ initialData, userId }: ProfilePageProps) {
  const { t } = useI18n()
  const apolloClient = useApolloClient()
  const { status: sessionStatus, user: sessionUser } = useSession()
  const [profileUserState, setProfileUserState] = useState<ProfileUserState>({
    status: 'loading',
    userId,
  })
  const [paginationState, setPaginationState] = useState<PaginationState>(() =>
    createPaginationState(userId),
  )
  const [retryVersion, setRetryVersion] = useState(0)
  const [paginationStatus, setPaginationStatus] = useState<PaginationStatus>({
    error: false,
    isLoading: false,
    revision: 0,
    userId,
  })
  const [profilePostsRequestStatus, setProfilePostsRequestStatus] =
    useState<ProfilePostsRequestStatus>({
      status: 'loading',
      userId,
    })
  const requestIdRef = useRef(0)
  const loadingMoreRequestRef = useRef<symbol | null>(null)
  const paginationGuardRef = useRef({
    endCursor: null as string | null,
    revision: 0,
    userId,
  })
  const sentinelRef = useRef<HTMLDivElement>(null)
  const [observedEvictions, setObservedEvictions] = useState(() => new Set<string>())
  const { data: profilePostsData, variables: profilePostsVariables } = useQuery<
    ProfilePostsQueryData,
    ProfilePostsQueryVariables
  >(profilePostsQuery, {
    fetchPolicy: 'cache-only',
    variables: {
      input: { first: PROFILE_POSTS_PAGE_SIZE, userId },
    },
  })
  const recordPresenceChange = useCallback((postId: string, complete: boolean) => {
    setObservedEvictions((previous) => {
      const next = new Set(previous)
      if (complete) next.delete(postId)
      else next.add(postId)
      return next
    })
  }, [])

  const refreshProfilePosts = useEffectEvent(async () => {
    const requestId = requestIdRef.current
    const requestUserId = userId

    try {
      const response = await apolloClient.query<ProfilePostsQueryData, ProfilePostsQueryVariables>({
        errorPolicy: 'all',
        fetchPolicy: 'no-cache',
        query: profilePostsQuery,
        variables: {
          input: { first: PROFILE_POSTS_PAGE_SIZE, userId: requestUserId },
        },
      })

      if (requestIdRef.current !== requestId) {
        return
      }

      const nextConnection = response.data?.profilePosts

      if (
        !nextConnection ||
        !areAllowedProfilePostsErrors(response.error ?? undefined, nextConnection)
      ) {
        throw new Error('Rejected profile posts response')
      }

      apolloClient.writeQuery({
        data: {
          profilePosts: nextConnection,
        },
        query: profilePostsQuery,
        variables: {
          input: { first: PROFILE_POSTS_PAGE_SIZE, userId: requestUserId },
        },
      })

      setProfilePostsRequestStatus({ status: 'ready', userId: requestUserId })
    } catch {
      if (requestIdRef.current !== requestId) {
        return
      }

      if (initialData) return

      const cached = apolloClient.readQuery<ProfilePostsQueryData, ProfilePostsQueryVariables>({
        query: profilePostsQuery,
        variables: {
          input: { first: PROFILE_POSTS_PAGE_SIZE, userId: requestUserId },
        },
      })

      setProfilePostsRequestStatus({
        status: isPostConnection(cached?.profilePosts) ? 'ready' : 'error',
        userId: requestUserId,
      })
    }
  })

  useEffect(() => {
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    loadingMoreRequestRef.current = null

    if (!initialData) {
      void getUser(userId)
        .then((user) => {
          if (requestIdRef.current !== requestId) {
            return
          }

          if (!user) {
            setProfileUserState({ status: 'not-found', userId })
            return
          }

          setProfileUserState({ status: 'ready', user, userId })
        })
        .catch(() => {
          if (requestIdRef.current === requestId) {
            setProfileUserState({ status: 'error', userId })
          }
        })
    }

    const initialTimer = initialData
      ? undefined
      : window.setTimeout(() => {
          void refreshProfilePosts()
        }, 0)
    const pollTimer = window.setInterval(() => {
      void refreshProfilePosts()
    }, 60_000)

    return () => {
      window.clearTimeout(initialTimer)
      window.clearInterval(pollTimer)
      if (requestIdRef.current === requestId) {
        requestIdRef.current += 1
      }
    }
  }, [initialData, retryVersion, userId])

  const serverFirstPage =
    profilePostsRequestStatus.userId !== userId || profilePostsRequestStatus.status !== 'ready'
      ? initialData?.posts
      : undefined

  useEffect(() => {
    if (!serverFirstPage) return

    // Let post synchronization update the list without adopting an old list on entity-only changes.
    return apolloClient.cache.watch<ProfilePostsQueryData, ProfilePostsQueryVariables>({
      query: profilePostsQuery,
      variables: { input: { first: PROFILE_POSTS_PAGE_SIZE, userId } },
      immediate: true,
      optimistic: false,
      callback: ({ complete, result }, previous) => {
        const nextPage = result?.profilePosts
        if (!previous || !complete || !isPostConnection(nextPage)) return

        const previousPage = previous.result?.profilePosts
        if (
          isPostConnection(previousPage) &&
          hasSamePostOrder(
            previousPage.edges.map(({ node }) => node),
            nextPage.edges.map(({ node }) => node),
          )
        ) {
          return
        }

        setProfilePostsRequestStatus({ status: 'ready', userId })
      },
    })
  }, [apolloClient, serverFirstPage, userId])

  const rawFirstPageConnection =
    profilePostsVariables.input.userId === userId ? profilePostsData?.profilePosts : undefined
  const firstPageConnection =
    serverFirstPage ??
    (isPostConnection(rawFirstPageConnection) ? rawFirstPageConnection : undefined)
  const resetPaginationState =
    paginationState.userId === userId ? paginationState : createPaginationState(userId)
  const liveFirstPagePosts = firstPageConnection?.edges.map(({ node }) => node) ?? []
  const currentPaginationState = firstPageConnection
    ? reconcileFirstPage(resetPaginationState, liveFirstPagePosts, firstPageConnection.pageInfo)
    : resetPaginationState
  let currentProfilePostsRequestStatus: ProfilePostsRequestStatus['status'] = 'loading'

  if (profilePostsRequestStatus.userId === userId) {
    currentProfilePostsRequestStatus = profilePostsRequestStatus.status
  } else if (firstPageConnection) {
    currentProfilePostsRequestStatus = 'ready'
  }

  if (currentPaginationState !== paginationState) {
    setPaginationState(currentPaginationState)
  }

  const paginationPageInfo = currentPaginationState.pageInfo
  const paginationEndCursor = paginationPageInfo?.endCursor
  const paginationHasNextPage = paginationPageInfo?.hasNextPage ?? false
  const currentPaginationStatus: PaginationStatus =
    paginationStatus.userId === userId &&
    paginationStatus.revision === currentPaginationState.revision
      ? paginationStatus
      : { error: false, isLoading: false, revision: currentPaginationState.revision, userId }

  useLayoutEffect(() => {
    paginationGuardRef.current = {
      endCursor: paginationEndCursor ?? null,
      revision: currentPaginationState.revision,
      userId,
    }
  }, [currentPaginationState.revision, paginationEndCursor, userId])

  useEffect(() => {
    loadingMoreRequestRef.current = null
  }, [currentPaginationState.revision])

  const loadMore = async () => {
    if (loadingMoreRequestRef.current || !paginationHasNextPage || !paginationEndCursor) {
      return
    }

    const requestId = requestIdRef.current
    const requestUserId = userId
    const requestAfter = paginationEndCursor
    const paginationRevision = currentPaginationState.revision
    const paginationRequest = Symbol('profile-pagination-request')
    loadingMoreRequestRef.current = paginationRequest
    setPaginationStatus({
      error: false,
      isLoading: true,
      revision: paginationRevision,
      userId: requestUserId,
    })

    const isCurrentPaginationRequest = (): boolean => {
      const guard = paginationGuardRef.current

      return (
        requestIdRef.current === requestId &&
        guard.userId === requestUserId &&
        guard.revision === paginationRevision &&
        guard.endCursor === requestAfter
      )
    }

    try {
      const response = await apolloClient.query<ProfilePostsQueryData, ProfilePostsQueryVariables>({
        errorPolicy: 'all',
        fetchPolicy: 'no-cache',
        query: profilePostsQuery,
        variables: {
          input: {
            after: requestAfter,
            first: PROFILE_POSTS_PAGE_SIZE,
            userId: requestUserId,
          },
        },
      })
      const nextConnection = response.data?.profilePosts
      const canUseNextConnection = areAllowedProfilePostsErrors(
        response.error ?? undefined,
        nextConnection,
      )

      if (!isCurrentPaginationRequest()) {
        return
      }

      if (!canUseNextConnection || !nextConnection) {
        setPaginationStatus((currentStatus) =>
          currentStatus.userId === requestUserId && currentStatus.revision === paginationRevision
            ? { ...currentStatus, error: true, isLoading: false }
            : currentStatus,
        )
        return
      }

      if (!isCurrentPaginationRequest()) {
        return
      }

      apolloClient.writeQuery({
        data: {
          profilePosts: nextConnection,
        },
        query: profilePostsQuery,
        variables: {
          input: {
            after: requestAfter,
            first: PROFILE_POSTS_PAGE_SIZE,
            userId: requestUserId,
          },
        },
      })

      setPaginationState((currentState) => {
        if (currentState.userId !== requestUserId || currentState.revision !== paginationRevision) {
          return currentState
        }

        const firstPageIds = new Set(currentState.firstPageSnapshot.map(({ id }) => id))
        const nextHistoryPosts = nextConnection.edges
          .map(({ node }) => node)
          .filter(({ id }) => !firstPageIds.has(id))

        return {
          ...currentState,
          history: mergePosts(currentState.history, nextHistoryPosts),
          pageInfo: nextConnection.pageInfo,
        }
      })
    } catch {
      if (requestIdRef.current === requestId) {
        setPaginationStatus((currentStatus) =>
          currentStatus.userId === requestUserId && currentStatus.revision === paginationRevision
            ? { ...currentStatus, error: true, isLoading: false }
            : currentStatus,
        )
      }
    } finally {
      if (
        requestIdRef.current === requestId &&
        loadingMoreRequestRef.current === paginationRequest
      ) {
        loadingMoreRequestRef.current = null
        setPaginationStatus((currentStatus) =>
          currentStatus.userId === requestUserId && currentStatus.revision === paginationRevision
            ? { ...currentStatus, isLoading: false }
            : currentStatus,
        )
      }
    }
  }

  const loadMoreOnIntersection = useEffectEvent(() => {
    void loadMore()
  })

  useEffect(() => {
    const sentinel = sentinelRef.current

    if (
      !sentinel ||
      (!initialData && profileUserState.status !== 'ready') ||
      !paginationHasNextPage ||
      currentPaginationStatus.error
    ) {
      return
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          loadMoreOnIntersection()
        }
      },
      { rootMargin: '200px 0px' },
    )

    observer.observe(sentinel)

    return () => {
      observer.disconnect()
    }
  }, [
    currentPaginationState.revision,
    currentPaginationStatus.error,
    initialData,
    paginationHasNextPage,
    profileUserState.status,
  ])

  const clientUserState: ProfileUserState =
    profileUserState.userId === userId ? profileUserState : { status: 'loading', userId }
  const currentProfileUserState: ProfileUserState = initialData
    ? { status: 'ready', user: initialData.user, userId }
    : clientUserState
  const hasUsablePostsData =
    Boolean(firstPageConnection) || resetPaginationState.hasFirstPageSnapshot
  const hasBlockingProfilePostsError =
    currentProfilePostsRequestStatus === 'error' && !hasUsablePostsData

  if (
    currentProfileUserState.status === 'loading' ||
    (currentProfilePostsRequestStatus === 'loading' && !hasUsablePostsData)
  ) {
    return (
      <section aria-labelledby="profile-title" className={styles.root}>
        <h1 className={styles.visuallyHidden} id="profile-title">
          {t.profile.title}
        </h1>
        <div aria-live="polite" className={styles.visuallyHidden} role="status">
          {t.profile.loading}
        </div>
        <header
          aria-hidden="true"
          className={styles.profileHeader}
          data-testid="profile-header-skeleton"
        >
          <div className={styles.avatar} />

          <div className={styles.profileInfo}>
            <div className={styles.skeletonIdentity}>
              <div className={`${styles.skeletonBlock} ${styles.skeletonUsername}`} />
              <div className={`${styles.skeletonBlock} ${styles.skeletonDisplayName}`} />
            </div>

            <div className={styles.skeletonAbout}>
              <div className={`${styles.skeletonBlock} ${styles.skeletonAboutTitle}`} />
              <div className={`${styles.skeletonBlock} ${styles.skeletonBio}`} />
            </div>
          </div>
        </header>
        <div className={styles.publications}>
          <h2 className={styles.publicationsTitle}>{t.profile.publications}</h2>
          <PostGrid isLoading skeletonCount={PROFILE_POSTS_PAGE_SIZE} />
        </div>
      </section>
    )
  }

  if (currentProfileUserState.status === 'error' || hasBlockingProfilePostsError) {
    return (
      <section aria-labelledby="profile-title" className={styles.root}>
        <h1 className={styles.visuallyHidden} id="profile-title">
          {t.profile.title}
        </h1>
        <PostGrid
          errorMessage={t.profile.loadingError}
          isError
          onRetry={() => {
            setProfileUserState({ status: 'loading', userId })
            setProfilePostsRequestStatus({ status: 'loading', userId })
            setPaginationStatus({
              error: false,
              isLoading: false,
              revision: currentPaginationState.revision,
              userId,
            })
            setRetryVersion((version) => version + 1)
          }}
        />
      </section>
    )
  }

  if (currentProfileUserState.status === 'not-found') {
    return (
      <section aria-labelledby="profile-title" className={styles.notFound}>
        <h1 id="profile-title">{t.profile.notFoundTitle}</h1>
        <p>{t.profile.notFoundDescription}</p>
      </section>
    )
  }

  if (currentProfileUserState.status !== 'ready') {
    return null
  }

  const isOwner = sessionStatus === 'authenticated' && sessionUser?.id === userId
  const watchedPostIds = Array.from(
    new Set([
      ...liveFirstPagePosts.map(({ id }) => id),
      ...currentPaginationState.firstPageSnapshot.map(({ id }) => id),
      ...currentPaginationState.history.map(({ id }) => id),
    ]),
  )
  const firstPagePosts = firstPageConnection
    ? liveFirstPagePosts
    : currentPaginationState.firstPageSnapshot
  const serverPostIds = new Set(initialData?.posts.edges.map(({ node }) => node.id))
  const posts = mapPostEntitiesToPosts(
    mergePosts(firstPagePosts, currentPaginationState.history).filter((post) =>
      serverPostIds.has(post.id)
        ? !observedEvictions.has(post.id)
        : isCachedPostPresent(apolloClient, post.id),
    ),
  )
  const { user } = currentProfileUserState

  return (
    <section aria-labelledby="profile-title" className={styles.root}>
      {watchedPostIds.map((postId) => (
        <ProfilePostPresenceTicker
          key={postId}
          onPresenceChangeAction={recordPresenceChange}
          postId={postId}
        />
      ))}
      <ProfileHeader
        data={{
          aboutMe: user.aboutMe,
          avatarUrl: user.avatar?.url ?? null,
          displayName: user.displayName,
          followersCount: null,
          followingCount: null,
          publicationsCount: null,
          username: user.username,
        }}
        isOwner={isOwner}
        showCounters={Boolean(initialData)}
      />

      <div className={styles.publications}>
        <h2 className={styles.publicationsTitle}>{t.profile.publications}</h2>
        <PostGrid posts={posts} returnTo={`/profile/${userId}`} />

        {currentPaginationStatus.error && (
          <div className={styles.loadMoreError} role="alert">
            <p>{t.profile.loadingMoreError}</p>
            <Button onClick={() => void loadMore()} type="button" variant="outlined">
              {t.posts.grid.tryAgain}
            </Button>
          </div>
        )}

        {currentPaginationStatus.isLoading && (
          <p aria-live="polite" className={styles.loadingMore} role="status">
            {t.profile.loadingMore}
          </p>
        )}

        <div
          ref={sentinelRef}
          aria-hidden="true"
          className={styles.sentinel}
          data-testid="profile-posts-sentinel"
        />
      </div>
    </section>
  )
}

export function ProfileRelationsPage() {
  const { t } = useI18n()

  return (
    <RoutePlaceholder
      description={t.profile.relationsDescription}
      title={t.profile.relationsTitle}
      routes={['/profile/[userId]/followers', '/profile/[userId]/subscriptions']}
    />
  )
}
