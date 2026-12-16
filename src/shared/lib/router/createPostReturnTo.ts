import { defaultReturnToPath, getSafeReturnToPath } from '../auth/returnTo'

export function getSafeCreatePostReturnTo(returnTo: string | null): string {
  const path = getSafeReturnToPath(returnTo)
  const destination = new URL('https://picboard.invalid' + path)
  const route = destination.pathname.replace(/\/+$/, '')

  if (
    route === '/posts/create' ||
    getSafeReturnToPath(destination.pathname) !== destination.pathname
  ) {
    return defaultReturnToPath
  }

  return destination.pathname + destination.search + destination.hash
}
