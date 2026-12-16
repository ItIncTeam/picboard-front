import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

import { I18nProvider } from '@/shared/lib/i18n'
import { ToastProvider } from '@/shared/ui/toast'

import { CreatePostPage } from '../CreatePostPage'

const navigationMocks = vi.hoisted(() => ({ replace: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigationMocks.replace }),
  useSearchParams: () => new URLSearchParams({ returnTo: '/search?term=photos' }),
}))

vi.mock('next/image', () => ({ default: () => null }))
vi.mock('next/link', () => ({ default: () => null }))

vi.mock('@/features/create-post/model/synchronizeCreatedPost', () => ({
  synchronizeCreatedPost: () => Promise.resolve(),
}))

vi.mock('@/shared/assets', async (importOriginal) => {
  const assets = (await importOriginal()) as Record<string, unknown>
  const Icon = (props: React.SVGProps<SVGSVGElement>) => <svg {...props} />

  return { ...assets, Close: Icon }
})

it('renders a single Add Photo panel and returns to the source when closed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.createElement('main')
  document.body.append(container)
  const root = createRoot(container)

  try {
    await act(async () => {
      root.render(
        <I18nProvider>
          <ToastProvider>
            <CreatePostPage />
          </ToastProvider>
        </I18nProvider>,
      )
    })

    await expect.element(page.getByRole('heading', { name: 'Add Photo' })).toBeVisible()
    await expect.element(page.getByRole('heading', { name: 'Create post' })).not.toBeInTheDocument()
    await expect.element(page.getByText('Route fallback')).not.toBeInTheDocument()
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    await expect.element(page.getByRole('button', { name: 'Select from Computer' })).toBeVisible()

    await page.getByRole('button', { name: 'Close' }).click()
    expect(navigationMocks.replace).toHaveBeenCalledWith('/search?term=photos')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
