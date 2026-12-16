import { ApolloClient, ApolloLink, InMemoryCache } from '@apollo/client/core'
import { ApolloProvider } from '@apollo/client/react'
import { createElement, type ReactNode } from 'react'
import type * as ReactModule from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { I18nProvider } from '@/shared/lib/i18n'

import Page, { generateMetadata } from './page'

const { notFound, requestCache } = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  requestCache: new Map<symbol, Map<string, unknown>>(),
}))

// Model one React server request while invoking the two Next.js entry points directly.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactModule>()),
  cache: (load: (id: string) => unknown) => {
    const key = Symbol()
    return (id: string) => {
      const entries = requestCache.get(key) ?? new Map<string, unknown>()
      requestCache.set(key, entries)
      if (!entries.has(id)) entries.set(id, load(id))
      return entries.get(id)
    }
  },
}))

vi.mock('next/navigation', () => ({ notFound }))
vi.mock('next/link', () => ({
  default: ({ children, href }: { children?: ReactNode; href: string }) =>
    createElement('a', { href }, children),
}))
vi.mock('@/shared/assets', () => ({
  PersonIcon: (props: Record<string, unknown>) => createElement('svg', props),
}))
vi.mock('@/features/auth/session-management', () => ({
  useSession: () => ({ status: 'bootstrapping', user: null }),
}))

const props = {
  params: Promise.resolve({ userId: 'owner-1' }),
  searchParams: Promise.resolve({}),
}
const fetchMock = vi.fn<typeof fetch>()
const profilePosts = {
  __typename: 'PostConnection',
  edges: [
    {
      __typename: 'PostEdge',
      cursor: 'cursor-1',
      node: {
        __typename: 'PostEntity',
        id: 'ssr-post',
        ownerId: 'owner-1',
        description: null,
        createdAt: '2026-11-14T12:00:00Z',
        updatedAt: '2026-11-14T12:00:00Z',
        author: null,
        attachments: [],
      },
    },
  ],
  pageInfo: {
    __typename: 'PageInfo',
    startCursor: 'cursor-1',
    endCursor: 'cursor-1',
    hasNextPage: false,
  },
}

describe('/profile/[userId]', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_GRAPHQL_ENDPOINT', 'https://gateway.example.test/graphql')
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    requestCache.clear()
    notFound.mockClear()
    fetchMock.mockReset()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('renders the profile and first posts in HTML and shares their request with metadata', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        data: {
          user: {
            __typename: 'User',
            id: 'owner-1',
            username: 'profile_owner',
            displayName: 'Profile Owner',
            aboutMe: 'Public profile introduction',
            profilePictureFileId: null,
            avatar: null,
          },
          profilePosts,
        },
      }),
    )
    const [view, metadata] = await Promise.all([Page(props), generateMetadata(props)])
    const clientRequest = vi.fn(() => {
      throw new Error('Unexpected Apollo request')
    })
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink(clientRequest),
      ssrMode: true,
    })
    const html = renderToString(
      createElement(
        ApolloProvider,
        { client } as ApolloProvider.Props,
        createElement(I18nProvider, null, view),
      ),
    )

    expect(metadata).toEqual({ title: 'profile_owner', description: 'Public profile introduction' })
    expect(html).toContain('profile_owner')
    expect(html).toContain('Public profile introduction')
    expect(html).toContain('href="/posts/ssr-post?')
    expect(html.match(/<strong>—<\/strong>/g)).toHaveLength(3)
    expect(html).not.toContain('profile-header-skeleton')
    expect(html).not.toContain('/settings/profile')
    expect(clientRequest).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://gateway.example.test/graphql',
      expect.objectContaining({ method: 'POST', cache: 'no-store', credentials: 'omit' }),
    )
  })

  it('uses notFound for a confirmed absent user', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: { user: null, profilePosts: { ...profilePosts, edges: [] } } }),
    )

    await expect(Page(props)).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(generateMetadata(props)).rejects.toThrow('NEXT_NOT_FOUND')
    expect(notFound).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('propagates a technical error even when the response user is null', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        data: { user: null, profilePosts },
        errors: [{ path: ['user'] }],
      }),
    )

    await expect(Page(props)).rejects.toThrow('Public Profile GraphQL request failed.')
    await expect(generateMetadata(props)).rejects.toThrow('Public Profile GraphQL request failed.')
    expect(notFound).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
