import type { ApolloLink } from '@apollo/client/core'
import { page } from 'vitest/browser'
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { meQuery, writeCurrentUserCache, type CurrentUser } from '@/entities/user/current-user'
import { userQuery } from '@/entities/user'
import {
  SessionProvider,
  useSession,
  type SessionContextValue,
} from '@/features/auth/session-management'
import { apolloClient } from '@/shared/api'
import {
  clearAccessToken,
  getAccessToken,
  notifyAuthSessionExpired,
  setAccessToken,
} from '@/shared/lib/auth'
import { I18nProvider } from '@/shared/lib/i18n'
import { ProfileSettingsPage } from './ProfileSettingsPage'

vi.mock('@/shared/assets', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ProfilePhotoIcon: () => <svg />,
}))

const api = vi.hoisted(() => ({
  getMe: vi.fn(),
  refreshToken: vi.fn(),
  logout: vi.fn(),
  request: vi.fn(),
  exportAvatarCrop: vi.fn(),
  uploadAvatar: vi.fn(),
}))
vi.mock('@/features/edit-profile-avatar/model/exportAvatarCrop', () => ({
  exportAvatarCrop: api.exportAvatarCrop,
  AvatarExportError: class extends Error {},
}))
vi.mock('@/features/edit-profile-avatar/model/uploadAvatar', () => ({
  uploadAvatar: api.uploadAvatar,
}))
vi.mock('@/features/edit-profile-avatar/ui/AvatarCropper', () => ({
  AvatarCropper: ({
    candidate,
    disabled,
    onSave,
  }: {
    candidate: { id: number; file: File }
    disabled: boolean
    onSave: (
      id: number,
      selection: { source: File; left: number; top: number; width: number; height: number },
    ) => void
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() =>
        onSave(candidate.id, {
          source: candidate.file,
          left: 0,
          top: 0,
          width: 100,
          height: 100,
        })
      }
    >
      Save crop
    </button>
  ),
}))
vi.mock('@/features/auth/session-management/api', () => ({
  getMe: api.getMe,
  refreshToken: api.refreshToken,
  logout: api.logout,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }))
vi.mock('@/widgets/doc-modal', () => ({ DocModal: () => <div role="dialog">Privacy Policy</div> }))
vi.mock('@/shared/ui/modal', () => ({
  Modal: ({ children, open }: { children: React.ReactNode; open: boolean }) =>
    open ? <div role="dialog">{children}</div> : null,
}))
vi.mock('@/shared/api', async () => {
  const { ApolloClient, ApolloLink, InMemoryCache, Observable } =
    await import('@apollo/client/core')
  return {
    apolloClient: new ApolloClient({
      cache: new InMemoryCache(),
      link: new ApolloLink(
        (operation) =>
          new Observable((observer) => {
            void api.request(operation).then(
              (result: ApolloLink.Result) => {
                observer.next(result)
                observer.complete()
              },
              (error: unknown) => observer.error(error),
            )
          }),
      ),
    }),
  }
})

const user: CurrentUser & { __typename: string } = {
  __typename: 'Me',
  id: 'owner',
  username: 'username',
  email: 'user@example.com',
  isConfirmed: true,
  firstName: 'Anna',
  lastName: "O'Neil",
  displayName: 'Anna ONeil',
  aboutMe: 'Bio',
  dateOfBirth: '2000-05-17',
  countryId: 'country-id',
  cityId: 'city-id',
  country: { id: 'country-id', code: 'DE', name: 'Germany', nameRu: null },
  city: { id: 'city-id', name: 'Berlin', nameRu: null },
  avatar: null,
  profilePictureFileId: null,
}
let session: SessionContextValue
function Probe() {
  const value = useSession()
  useEffect(() => {
    session = value
  }, [value])
  return <ProfileSettingsPage />
}

async function waitFor(assertion: () => void): Promise<void> {
  let error: unknown
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      assertion()
      return
    } catch (caught) {
      error = caught
    }
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
  }
  throw error
}

async function changeInput(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

describe('Edit Profile settings integration', () => {
  let container: HTMLDivElement
  let root: Root
  beforeEach(() => {
    ;(
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true
    api.refreshToken.mockResolvedValue({ accessToken: 'existing-token' })
    api.getMe.mockResolvedValue(user)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    apolloClient.cache.restore({})
    vi.resetAllMocks()
    clearAccessToken()
  })
  async function render(initial = user): Promise<void> {
    api.getMe.mockResolvedValueOnce(initial)
    writeCurrentUserCache(initial)
    await act(async () => {
      root.render(
        <I18nProvider>
          <SessionProvider>
            <Probe />
          </SessionProvider>
        </I18nProvider>,
      )
    })
    await waitFor(() => expect(container.querySelector('input[name="username"]')).not.toBeNull())
  }
  function username(): HTMLInputElement {
    return container.querySelector<HTMLInputElement>('input[name="username"]')!
  }
  async function submit(): Promise<void> {
    await act(async () => {
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    })
  }

  async function click(label: string): Promise<void> {
    const button = Array.from(container.querySelectorAll('button')).find(
      (item) => item.textContent === label,
    )
    expect(button).toBeDefined()
    await act(async () => button!.click())
  }

  async function selectAvatar(): Promise<void> {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    const file = new File(['avatar'], 'avatar.jpg', { type: 'image/jpeg' })
    Object.defineProperty(input, 'files', { configurable: true, value: [file] })
    api.exportAvatarCrop.mockResolvedValue(file)
    api.uploadAvatar.mockResolvedValue('file-1')
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })))
  }

  const withAvatar = {
    ...user,
    avatar: { id: 'file-1', url: 'https://cdn.example/avatar.jpg' },
    profilePictureFileId: 'file-1',
  }

  it('saves a crop and retries only synchronization while preserving form values and errors', async () => {
    await render()
    await changeInput(username(), 'draft_name')
    api.request.mockResolvedValueOnce({
      errors: [{ message: 'Taken', extensions: { code: 'USERNAME_TAKEN' } }],
    })
    await submit()
    await waitFor(() => expect(container.textContent).toContain('This username is already taken.'))
    const form = container.querySelector('form')
    api.request
      .mockResolvedValueOnce({ data: { setProfilePhoto: withAvatar } })
      .mockRejectedValueOnce(new Error('Offline'))
    await selectAvatar()
    await click('Save crop')
    await waitFor(() => expect(container.textContent).toContain('The photo change was saved'))
    expect(username()).toHaveValue('draft_name')
    expect(container.textContent).toContain('This username is already taken.')
    expect(container.querySelector('form')).toBe(form)
    expect(container.querySelector('input[type="file"]')).toBeDisabled()
    expect(api.exportAvatarCrop).toHaveBeenCalledOnce()
    expect(api.uploadAvatar).toHaveBeenCalledOnce()

    // A profile update invalidates the first synchronizer without changing the login session.
    await act(async () => {
      expect(session.createCurrentUserSynchronizer()({ ...user, aboutMe: 'Refreshed' })).toBe(true)
    })
    api.request
      .mockResolvedValueOnce({ data: { me: withAvatar } })
      .mockResolvedValueOnce({ data: { user: { ...withAvatar, __typename: 'User' } } })
    await click('Retry synchronization')
    await waitFor(() => expect(session.user?.avatar).toEqual(withAvatar.avatar))
    expect(container.querySelector('form')).toBe(form)
    expect(username()).toHaveValue('draft_name')
    expect(container.textContent).toContain('This username is already taken.')
    expect(container.querySelector('img')).toHaveAttribute('src', withAvatar.avatar.url)
    expect(api.uploadAvatar).toHaveBeenCalledOnce()
    expect(api.request.mock.calls.map(([operation]) => operation.operationName)).toEqual([
      'UpdateProfile',
      'SetProfilePhoto',
      'Me',
      'Me',
      'User',
    ])
  })

  it('refreshes public profile fields on avatar retry after Save Changes', async () => {
    await render()
    await selectAvatar()
    api.request
      .mockResolvedValueOnce({ data: { setProfilePhoto: withAvatar } })
      .mockRejectedValueOnce(new Error('Offline'))
    await click('Save crop')
    await waitFor(() => expect(container.textContent).toContain('The photo change was saved'))
    await changeInput(username(), 'new_name')
    await changeInput(container.querySelector('textarea')!, 'New bio')
    const updated = { ...withAvatar, username: 'new_name', aboutMe: 'New bio' }
    api.request.mockResolvedValueOnce({ data: { updateProfile: updated } })
    await submit()
    await waitFor(() => expect(session.user?.username).toBe('new_name'))
    api.request
      .mockResolvedValueOnce({ data: { me: updated } })
      .mockResolvedValueOnce({ data: { user: { ...updated, __typename: 'User' } } })
    await click('Retry synchronization')
    await waitFor(() => expect(container.textContent).not.toContain('The photo change was saved'))
    expect(apolloClient.readQuery({ query: userQuery, variables: { id: user.id } })).toMatchObject({
      user: { username: 'new_name', aboutMe: 'New bio', avatar: withAvatar.avatar },
    })
    expect(api.uploadAvatar).toHaveBeenCalledOnce()
    expect(
      api.request.mock.calls.filter(([operation]) => operation.operationName === 'SetProfilePhoto'),
    ).toHaveLength(1)
  })

  it.each(['avatar', 'profile'])(
    'coordinates saves when %s starts first without losing the draft',
    async (first) => {
      await render()
      await changeInput(username(), 'draft_name')
      await selectAvatar()
      const form = container.querySelector('form')
      const pending = Promise.withResolvers<ApolloLink.Result>()
      const savedProfile = { ...withAvatar, username: 'draft_name' }
      if (first === 'avatar') {
        api.request.mockReturnValueOnce(pending.promise)
        await click('Save crop')
        await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1))
        expect(container.querySelector('button[type="submit"]')).toBeDisabled()
        expect(username()).toBeEnabled()
        await submit()
        expect(api.request).toHaveBeenCalledTimes(1)
        api.request.mockResolvedValueOnce({ data: { me: withAvatar } })
        await act(async () => pending.resolve({ data: { setProfilePhoto: withAvatar } }))
        await waitFor(() => expect(container.querySelector('button[type="submit"]')).toBeEnabled())
        expect(username()).toHaveValue('draft_name')
        api.request.mockResolvedValueOnce({ data: { updateProfile: savedProfile } })
        await submit()
      } else {
        api.request.mockReturnValueOnce(pending.promise)
        await submit()
        await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1))
        await click('Save crop')
        expect(api.uploadAvatar).not.toHaveBeenCalled()
        await act(async () =>
          pending.resolve({ data: { updateProfile: { ...user, username: 'draft_name' } } }),
        )
        await waitFor(() => expect(username()).toBeEnabled())
        api.request
          .mockResolvedValueOnce({ data: { setProfilePhoto: savedProfile } })
          .mockResolvedValueOnce({ data: { me: savedProfile } })
        await click('Save crop')
      }
      await waitFor(() =>
        expect(session.user).toMatchObject({ username: 'draft_name', avatar: withAvatar.avatar }),
      )
      expect(container.querySelector('form')).toBe(form)
      expect(username()).toHaveValue('draft_name')
      expect(container.querySelector('[role="alert"]')).toBeNull()
      expect(
        api.request.mock.calls.filter(([operation]) => operation.operationName === 'UpdateProfile'),
      ).toHaveLength(1)
    },
  )

  it('does not release a new session save when an old avatar upload completes', async () => {
    await render()
    await selectAvatar()
    const oldUpload = Promise.withResolvers<string>()
    api.uploadAvatar.mockReturnValueOnce(oldUpload.promise)
    await click('Save crop')
    await act(async () => {
      setAccessToken('new-token')
      api.getMe.mockResolvedValueOnce(user)
      await session.authenticateWithCurrentToken()
    })
    await changeInput(username(), 'draft_name')
    await selectAvatar()
    const newUpload = Promise.withResolvers<string>()
    api.uploadAvatar.mockReturnValueOnce(newUpload.promise)
    await click('Save crop')
    await act(async () => oldUpload.resolve('old-file'))
    expect(container.querySelector('button[type="submit"]')).toBeDisabled()
    await submit()
    expect(api.request).not.toHaveBeenCalled()
    api.request
      .mockResolvedValueOnce({ data: { setProfilePhoto: withAvatar } })
      .mockResolvedValueOnce({ data: { me: withAvatar } })
    await act(async () => newUpload.resolve('file-1'))
    await waitFor(() => expect(container.querySelector('button[type="submit"]')).toBeEnabled())
    expect(username()).toHaveValue('draft_name')
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('keeps the crop after a save error and blocks duplicate saves', async () => {
    await render()
    await selectAvatar()
    api.exportAvatarCrop.mockRejectedValueOnce(new Error('Canvas failed'))
    await click('Save crop')
    await waitFor(() =>
      expect(container.textContent).toContain('Could not save the profile photo.'),
    )
    expect(api.uploadAvatar).not.toHaveBeenCalled()
    const pending = Promise.withResolvers<string>()
    api.uploadAvatar.mockReturnValueOnce(pending.promise)
    api.request.mockResolvedValueOnce({ data: { setProfilePhoto: withAvatar } })
    api.request.mockResolvedValueOnce({ data: { me: withAvatar } })
    await click('Save crop')
    expect(
      Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent === 'Save crop',
      ),
    ).toBeDisabled()
    await click('Save crop')
    expect(api.uploadAvatar).toHaveBeenCalledOnce()
    await act(async () => pending.resolve('file-1'))
    await waitFor(() => expect(session.user?.avatar).toEqual(withAvatar.avatar))
    expect(container.textContent).not.toContain('Could not save the profile photo.')
  })

  it('retries deletion synchronization without repeating the mutation or losing the form draft', async () => {
    await render(withAvatar)
    await changeInput(username(), 'draft_name')
    api.request
      .mockResolvedValueOnce({ data: { deleteProfilePhoto: true } })
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ data: { user: { ...user, __typename: 'User' } } })
    await click('Delete photo')
    await click('Yes')
    await waitFor(() => expect(container.textContent).toContain('The photo change was saved'))
    api.request
      .mockResolvedValueOnce({ data: { me: user } })
      .mockResolvedValueOnce({ data: { user: { ...user, __typename: 'User' } } })
    await click('Retry synchronization')
    await waitFor(() => expect(container.textContent).not.toContain('The photo change was saved'))
    expect(username()).toHaveValue('draft_name')
    expect(
      api.request.mock.calls.filter(
        ([operation]) => operation.operationName === 'DeleteProfilePhoto',
      ),
    ).toHaveLength(1)
    expect(api.uploadAvatar).not.toHaveBeenCalled()
  })

  it('discards pending synchronization on a new login to the same account', async () => {
    await render()
    await selectAvatar()
    api.request
      .mockResolvedValueOnce({ data: { setProfilePhoto: withAvatar } })
      .mockRejectedValueOnce(new Error('Offline'))
    await click('Save crop')
    await waitFor(() => expect(container.textContent).toContain('The photo change was saved'))
    await act(async () => {
      setAccessToken('new-token')
      api.getMe.mockResolvedValueOnce(user)
      await session.authenticateWithCurrentToken()
    })
    expect(container.textContent).not.toContain('The photo change was saved')
    expect(container.querySelector('input[type="file"]')).toBeEnabled()
  })

  it('does not apply a late avatar Me response to a new login', async () => {
    await render()
    await selectAvatar()
    const pending = Promise.withResolvers<ApolloLink.Result>()
    api.request
      .mockResolvedValueOnce({ data: { setProfilePhoto: withAvatar } })
      .mockReturnValueOnce(pending.promise)
    await click('Save crop')
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2))
    await act(async () => {
      setAccessToken('new-token')
      api.getMe.mockResolvedValueOnce(user)
      await session.authenticateWithCurrentToken()
    })
    const snapshot = apolloClient.cache.extract()
    await act(async () => pending.resolve({ data: { me: withAvatar } }))
    expect(session.user?.avatar).toBeNull()
    expect(apolloClient.cache.extract()).toEqual(snapshot)
    expect(container.textContent).not.toContain('The photo change was saved')
  })

  it.each(['logout', 'same-user-login', 'user-switch'])(
    'stops avatar attach after %s during upload',
    async (transition) => {
      await render()
      await selectAvatar()
      const pending = Promise.withResolvers<string>()
      api.uploadAvatar.mockReturnValueOnce(pending.promise)
      await click('Save crop')
      const isSessionCurrent = api.uploadAvatar.mock.calls[0][1].isSessionCurrent
      await act(async () => {
        if (transition === 'logout') {
          api.logout.mockResolvedValueOnce('Logged out')
          await session.logout()
        } else {
          setAccessToken('new-token')
          api.getMe.mockResolvedValueOnce(
            transition === 'user-switch' ? { ...user, id: 'other-owner' } : user,
          )
          await session.authenticateWithCurrentToken()
        }
      })
      expect(isSessionCurrent()).toBe(false)
      const snapshot = apolloClient.cache.extract()
      await act(async () => pending.resolve('file-1'))
      expect(api.request).not.toHaveBeenCalled()
      expect(apolloClient.cache.extract()).toEqual(snapshot)
      expect(container.querySelector('input[type="file"]')?.hasAttribute('disabled')).not.toBe(true)
    },
  )

  it('prefills real profile/location values and synchronizes the saved response without extra Me requests', async () => {
    await render()
    expect(username()).toHaveValue('username')
    expect(container.querySelector('input[name="lastName"]')).toHaveValue("O'Neil")
    expect(container.textContent).toContain('Germany')
    expect(container.textContent).toContain('Berlin')
    container
      .querySelectorAll('[role="combobox"]')
      .forEach((select) => expect(select).toBeEnabled())
    const updated = { ...user, username: 'saved_name', firstName: 'Anna-Maria', aboutMe: null }
    api.request.mockResolvedValueOnce({ data: { updateProfile: updated } })
    await changeInput(username(), 'updated!name')
    await changeInput(
      container.querySelector<HTMLInputElement>('input[name="firstName"]')!,
      ' Anna-Maria ',
    )
    await changeInput(container.querySelector('textarea')!, '')
    await submit()
    await waitFor(() => expect(username()).toHaveValue('saved_name'))
    expect(api.request).toHaveBeenCalledTimes(1)
    expect(api.request.mock.calls[0][0].operationName).toBe('UpdateProfile')
    expect(api.request.mock.calls[0][0].variables).toEqual({
      input: {
        username: 'updated!name',
        firstName: 'Anna-Maria',
        lastName: "O'Neil",
        aboutMe: null,
      },
    })
    expect(session.user).toEqual(updated)
    expect(apolloClient.readQuery({ query: meQuery })).toMatchObject({ me: updated })
    expect(container.querySelector('textarea')).toHaveValue('')
    expect(container.querySelector('button[type="submit"]')).toBeDisabled()
    expect(api.getMe).toHaveBeenCalledTimes(1)
    expect(api.refreshToken).toHaveBeenCalledTimes(1)
    expect(getAccessToken()).toBe('existing-token')
  })

  it('loads live-shaped location options, keeps the selected city while searching, and clears both IDs', async () => {
    api.request.mockImplementation(async (operation: ApolloLink.Operation) => {
      switch (operation.operationName) {
        case 'ProfileCountries':
          return {
            data: {
              countries: [
                { id: 'country-id', name: 'Germany', nameRu: null },
                ...Array.from({ length: 60 }, (_, index) => ({
                  id: `country-${index}`,
                  name: `Country ${index}`,
                  nameRu: null,
                })),
                { id: 'other-country', name: 'France', nameRu: null },
              ],
            },
          }
        case 'ProfileCities':
          return {
            data: {
              cities: operation.variables.search
                ? []
                : [{ id: 'other-city', name: 'Paris', nameRu: null }],
            },
          }
        case 'UpdateProfile':
          return {
            data: {
              updateProfile: { ...user, countryId: null, cityId: null, country: null, city: null },
            },
          }
      }
      throw new Error('Unexpected operation.')
    })
    await render()

    const country = page.getByRole('combobox', { name: 'Select your country' })
    const city = page.getByRole('combobox', { name: 'Select your city' })
    await act(() => country.click())
    await act(() => page.getByRole('option', { name: 'France' }).click())
    await expect.element(city).toHaveTextContent('No city')
    await act(() => city.click())
    await act(() => page.getByRole('option', { name: 'Paris' }).click())

    const search = page.getByRole('searchbox', { name: 'Search cities' })
    await act(() => search.fill('Absent'))
    await expect.element(page.getByText('No cities found.')).toBeVisible()
    await expect.element(city).toHaveTextContent('Paris')
    expect(api.request.mock.calls.at(-1)?.[0].variables).toEqual({
      countryId: 'other-country',
      search: 'Absent',
      limit: 20,
    })

    await act(() => country.click())
    await act(() => page.getByRole('option', { name: 'No country' }).click())
    await expect.element(city).toBeDisabled()
    await submit()
    await waitFor(() => {
      expect(api.request.mock.calls.at(-1)?.[0].variables.input).toMatchObject({
        countryId: null,
        cityId: null,
      })
    })
    expect(
      api.request.mock.calls.filter(
        ([operation]) => operation.operationName === 'ProfileCountries',
      ),
    ).toHaveLength(1)
  })

  it('rejects invalid typed birthdays and saves a date picked with the month and year controls', async () => {
    await render()
    const birthDate = container.querySelector<HTMLInputElement>('input[placeholder="DD.MM.YYYY"]')!
    const save = container.querySelector('button[type="submit"]')
    await changeInput(birthDate, '31.02.1990')
    await waitFor(() => expect(birthDate).toHaveAttribute('aria-invalid', 'true'))
    expect(container.textContent).toContain('Enter a valid date')
    expect(save).toBeDisabled()
    await submit()
    expect(api.request).not.toHaveBeenCalled()

    await changeInput(birthDate, `01.01.${new Date().getFullYear()}`)
    await waitFor(() =>
      expect(container.textContent).toContain('You must be at least 13 years old.'),
    )
    expect(save).toBeDisabled()

    await act(() => page.getByRole('button', { name: 'Open calendar' }).click())
    await act(() => page.getByRole('combobox', { name: 'Year' }).selectOptions('1992'))
    await act(() => page.getByRole('combobox', { name: 'Month' }).selectOptions('1'))
    await act(() => page.getByRole('button', { name: '29.02.1992', exact: true }).click())
    expect(birthDate).toHaveValue('29.02.1992')
    api.request.mockResolvedValueOnce({
      data: { updateProfile: { ...user, dateOfBirth: '1992-02-29' } },
    })
    await submit()
    expect(api.request.mock.calls[0][0].variables.input.dateOfBirth).toBe('1992-02-29')
  })

  it('ignores overlapping submissions while one mutation is in flight', async () => {
    await render()
    const pending = Promise.withResolvers<ApolloLink.Result>()
    api.request.mockReturnValue(pending.promise)
    await changeInput(username(), 'draft_name')
    try {
      await act(async () => {
        const form = container.querySelector('form')!
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      })
      expect(api.request).toHaveBeenCalledTimes(1)
      container.querySelectorAll('form input').forEach((input) => expect(input).toBeDisabled())
      expect(container.querySelector('textarea')).toBeDisabled()
      expect(container.querySelector('button[type="submit"]')).toHaveAttribute('aria-busy', 'true')
    } finally {
      await act(async () => {
        pending.resolve({ data: { updateProfile: { ...user, username: 'saved_name' } } })
        await pending.promise
      })
    }
  })

  it('leaves saved location IDs out of a draft submitted after a profile refresh', async () => {
    await render()
    await changeInput(username(), 'draft_name')
    const refreshed = {
      ...user,
      countryId: 'new-country',
      cityId: 'new-city',
      country: { id: 'new-country', code: 'FR', name: 'France', nameRu: null },
      city: { id: 'new-city', name: 'Paris', nameRu: null },
    }
    await act(async () => {
      expect(session.createCurrentUserSynchronizer()(refreshed)).toBe(true)
    })
    api.request.mockResolvedValueOnce({
      data: { updateProfile: { ...refreshed, username: 'saved_name' } },
    })
    await submit()
    await waitFor(() => expect(username()).toHaveValue('saved_name'))
    const input = api.request.mock.calls[0][0].variables.input
    expect(input).not.toHaveProperty('countryId')
    expect(input).not.toHaveProperty('cityId')
    expect(session.user?.countryId).toBe('new-country')
    expect(session.user?.cityId).toBe('new-city')
  })

  it('clears a populated date with null and prefills nullable names without placeholders', async () => {
    await render({
      ...user,
      firstName: null,
      lastName: null,
      aboutMe: null,
      countryId: null,
      cityId: null,
      country: null,
      city: null,
    })
    expect(container.querySelector('input[name="firstName"]')).toHaveValue('')
    await changeInput(container.querySelector<HTMLInputElement>('input[name="firstName"]')!, 'Anna')
    await changeInput(container.querySelector<HTMLInputElement>('input[name="lastName"]')!, 'Smith')
    const clear = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === 'Clear date of birth',
    )!
    await act(async () => clear.click())
    api.request.mockResolvedValueOnce({
      data: { updateProfile: { ...user, firstName: 'Anna', lastName: 'Smith', dateOfBirth: null } },
    })
    await submit()
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1))
    expect(api.request.mock.calls[0][0].variables.input).toEqual({
      username: 'username',
      firstName: 'Anna',
      lastName: 'Smith',
      dateOfBirth: null,
    })
  })

  it.each([
    { code: 'USERNAME_TAKEN', field: 'username', message: 'This username is already taken.' },
    { code: 'USER_UNDER_13', field: 'dateOfBirth', message: 'You must be at least 13 years old.' },
    {
      code: 'CITY_NOT_IN_COUNTRY',
      field: 'city',
      message: 'The city must belong to the selected country.',
    },
    { code: 'BAD_USER_INPUT', field: 'firstName', message: 'Backend name validation' },
  ])(
    'maps $code to RHF while preserving drafts and current user',
    async ({ code, field, message }) => {
      await render()
      const snapshot = apolloClient.cache.extract()
      api.request.mockResolvedValueOnce({
        errors: [
          {
            message: 'Do not infer fields from this text',
            extensions: {
              code,
              ...(code === 'BAD_USER_INPUT' ? { errors: [{ field, message }] } : {}),
            },
          },
        ],
      })
      await changeInput(username(), 'draft_name')
      await submit()
      await waitFor(() => expect(container.textContent).toContain(message))
      expect(username()).toHaveValue('draft_name')
      expect(session.user).toEqual(user)
      expect(apolloClient.cache.extract()).toEqual(snapshot)
      if (code === 'USER_UNDER_13') {
        const privacy = Array.from(container.querySelectorAll('button')).find(
          (button) => button.textContent === 'Privacy Policy',
        )!
        await act(async () => privacy.click())
        expect(container.querySelector('[role="dialog"]')).not.toBeNull()
      }
    },
  )

  it('preserves drafts on transport failure and resets them after retry', async () => {
    await render()
    api.request
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ data: { updateProfile: { ...user, username: 'saved_name' } } })
    await changeInput(username(), 'draft_name')
    await submit()
    await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull())
    expect(username()).toHaveValue('draft_name')
    expect(session.user).toEqual(user)
    await submit()
    await waitFor(() => expect(username()).toHaveValue('saved_name'))
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it.each(['logout', 'expiration', 'user-switch', 'same-user-login'])(
    'discards late results after $0',
    async (transition) => {
      await render()
      const pending = Promise.withResolvers<ApolloLink.Result>()
      api.request.mockReturnValueOnce(pending.promise)
      await changeInput(username(), 'draft_name')
      await submit()
      await waitFor(() => expect(api.request).toHaveBeenCalledTimes(1))
      await act(async () => {
        if (transition === 'logout') {
          api.logout.mockResolvedValueOnce('Logged out')
          await session.logout()
        } else if (transition === 'expiration') notifyAuthSessionExpired()
        else {
          setAccessToken('new-token')
          api.getMe.mockResolvedValueOnce(
            transition === 'user-switch'
              ? { ...user, id: 'other-owner', username: 'other_name' }
              : user,
          )
          await session.authenticateWithCurrentToken()
        }
      })
      const expectedUser = session.user
      const snapshot = apolloClient.cache.extract()
      await act(async () => {
        pending.resolve({ data: { updateProfile: { ...user, username: 'late_name' } } })
        await pending.promise
      })
      await waitFor(() => expect(session.user).toEqual(expectedUser))
      expect(apolloClient.cache.extract()).toEqual(snapshot)
      if (transition === 'same-user-login') {
        await waitFor(() => expect(container.querySelector('[role="alert"]')).not.toBeNull())
        expect(username()).toHaveValue('draft_name')
      } else if (transition === 'user-switch') expect(username()).toHaveValue('other_name')
      else expect(container.querySelector('form')).toBeNull()
    },
  )
})
