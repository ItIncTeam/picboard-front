import { describe, expect, it } from 'vitest'

import { getSafeCreatePostReturnTo } from './createPostReturnTo'

describe('getSafeCreatePostReturnTo', () => {
  it('preserves the query and hash of an internal destination', () => {
    expect(getSafeCreatePostReturnTo('/profile/user-1?tab=posts#latest')).toBe(
      '/profile/user-1?tab=posts#latest',
    )
  })

  it.each([
    null,
    'https://example.com',
    '//example.com',
    '/\\example.com',
    '/\t/example.com',
    '/auth/sign-in',
    '/settings/../auth/sign-in',
    '/posts/create',
    '/posts/create/?source=sidebar#upload',
    '/posts/%2e/create',
  ])('returns to /main for %s', (returnTo) => {
    expect(getSafeCreatePostReturnTo(returnTo)).toBe('/main')
  })
})
