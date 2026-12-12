# Auth Session Architecture

## Goal

Define the current frontend auth session model for Picboard while keeping token handling minimal and
aligned with the backend auth contract.

Core decisions:

- Frontend stores only `accessToken`.
- `accessToken` is memory only.
- `accessToken` comes from GraphQL responses.
- `refreshToken` is managed by the backend through an `httpOnly` cookie.
- Frontend does not read, store, or manually send `refreshToken`.
- Frontend does not persist auth tokens in `localStorage` or `sessionStorage`.

## Root Providers

`src/app/layout.tsx` wraps the app with:

```txt
ApolloProvider
  SessionProvider
    app routes
```

`ApolloProvider` provides the shared Apollo Client. `SessionProvider` is a client session state
provider responsible for bootstrap, sign-in synchronization, and auth error invalidation.

## Token Strategy

### Access Token

`accessToken` authorizes authenticated GraphQL requests.

Storage:

```txt
Memory only
```

Do not persist `accessToken` in:

- `localStorage`
- `sessionStorage`
- frontend-managed cookies

Apollo `authLink` attaches the token to GraphQL requests:

```http
Authorization: Bearer <accessToken>
```

### Refresh Token

Backend-confirmed refresh token model:

- Backend stores and manages `refreshToken` through an `httpOnly` cookie.
- Frontend has no access to the `refreshToken` value.
- Frontend does not save `refreshToken` in frontend state.
- Frontend does not save `refreshToken` in `localStorage`.
- Frontend does not save `refreshToken` in `sessionStorage`.
- Frontend does not save `refreshToken` in frontend-managed cookies.
- Frontend does not manually send `refreshToken`.
- `refreshToken` mutation uses the backend-managed cookie automatically through
  `credentials: include`.

Session state must not include a client-managed `refreshToken`.

## Session State

`SessionProvider` owns client session state:

```txt
bootstrapping | authenticated | anonymous
```

- `bootstrapping`: initial app state while session restore is being attempted.
- `authenticated`: `me` has loaded the current user.
- `anonymous`: restore failed, sign-in failed after token sync, or auth was invalidated.

## Application Bootstrap

On app start, `SessionProvider` calls `refreshSession()`.

Bootstrap flow:

```txt
app start
  ↓
refreshSession()
  ↓
refreshToken
  ↓
setAccessToken
  ↓
getMe
  ↓
authenticated
```

Failure flow:

```txt
refreshToken or getMe fails
  ↓
clearAccessToken
  ↓
anonymous
```

`refreshSession` deduplicates concurrent calls through a shared in-flight promise.

The session flow also has a stale request guard: older bootstrap results cannot overwrite newer
session transitions, such as a user signing in while bootstrap is still in flight.

## Me Request Isolation

`getMe` disables Apollo query deduplication for Me and reads with `no-cache`. A sign-in sends
its own request even while a previous session's Me is pending. The session provider writes Me
to the cache after checking its request ID, the token generation, and whether it is still mounted.
Avatar synchronization uses the same read and applies its own session guard before writing Me.

## Sign In Session Sync

Sign-in does not call `refreshToken`.

Sign-in flow:

```txt
signIn
  ↓
setAccessToken
  ↓
authenticateWithCurrentToken
  ↓
getMe
  ↓
authenticated
  ↓
redirect to validated returnTo or protected entry route
```

`refreshToken` is only used for bootstrap/session restore.

Invalid credentials are normalized in the sign-in form to:

```txt
Incorrect email or password
```

## Profile Update Synchronization (FRONT-178 / D1.8)

The `entities/user/current-user` API owns Me and `updateProfile(input)`; session API re-exports
remain compatible. A client view composes these with the form's injected `onSubmitAction`.
The settings profile view now composes this API with EditProfileForm (Sprint 05 D3.7).

**Capture a fresh callback before starting each mutation:**

```ts
const synchronize = createCurrentUserSynchronizer()
const user = await updateProfile(input)
const applied = synchronize(user)
```

`updateProfile` uses `no-cache` and `errorPolicy: 'none'`, so failed or late responses cannot
normalize into Me automatically. The callback returns `false` without writes for an anonymous,
pending, changed, or unmounted session, a replaced/cleared token, or a different user ID.
Accepted results replace Me cache and session user, preserving backend nulls and the access token,
without extra requests. Replacing the session snapshot invalidates older callbacks and replays.
The snapshot includes its completed request ID, so callbacks created during pending logout or
session restore are also rejected. Existing auth-error refresh/invalidation policy is unchanged.

Avatar settings also capture `createSessionGuard()` before export/upload or delete. This guard
checks the session request ID and token version between asynchronous stages, including before
complete/retry/set requests. It remains valid across profile-only updates, unlike a synchronizer
bound to a specific user snapshot. A sync retry captures a fresh synchronizer only while the
original session guard remains valid. `sessionId` identifies the committed session request;
settings key the Avatar subtree by user ID and sessionId to discard drafts and pending operations
on a new login/restore, while ordinary Avatar synchronization leaves the profile form mounted.
The settings view coordinates profile saves and Avatar save/delete/sync retries with one exclusive
save lock, acquired before capturing a synchronizer. Pending sync receipts do not hold the lock.
A completion from an old session cannot release a newer operation's lock. Sync retries refetch
both Me and Public User instead of replaying the initial set mutation's public profile fields.

## Auth Error Refresh And Invalidation

Apollo `errorLink` handles:

- `401`
- `403`
- `UNAUTHENTICATED`

Refresh-on-401 flow:

```txt
authenticated GraphQL request
  ↓
401 or UNAUTHENTICATED
  ↓
refreshToken
  ↓
setAccessToken(new accessToken)
  ↓
retry original operation once
```

Apollo captures the session generation when it attaches authorization to the initial request.
Concurrent `401` responses from that generation share one in-flight refresh. Each queued operation
can retry once after a successful refresh while its original generation is still current.

Refresh is skipped for:

- anonymous requests with no current `accessToken`;
- `SignIn`;
- `Logout`;
- `RefreshToken`;
- operations already retried once;
- `403` / `FORBIDDEN` errors.

If refresh fails in the current session, the queued operations end with their original auth
errors and the session is invalidated once:

```txt
refreshToken fails or returns no accessToken
  ↓
clearAccessToken
  ↓
notifyAuthSessionExpired
  ↓
SessionProvider receives event
  ↓
anonymous
```

The shared event channel lives in `shared/lib/auth`. Apollo does not import `SessionProvider`,
`useSession`, or any feature/session-management module.

`accessTokenStore` uses its version counter as the session generation. Sign-in, including signing
in again to the same account, and clearing the token advance the generation. An access token refresh
within the session preserves it. After a session change, late auth errors and refresh results from
the previous generation cannot start a refresh, retry an operation, or invalidate the current session.

## Protected Routes

`src/app/(protected)/layout.tsx` wraps `children` in `ProtectedRouteBoundary`.

`ProtectedRouteBoundary` is a client component and reads session state:

- `bootstrapping` shows a loading state;
- `anonymous` redirects to `/auth/sign-in?returnTo=<encoded protected path>`;
- `authenticated` renders `children`.

Redirect behavior stays in `ProtectedRouteBoundary`; protected layouts do not read cookies and do
not call backend APIs directly.

`returnTo` keeps the originally requested protected route path, including query params. The sign-in
view validates `returnTo` before navigation and only accepts same-app relative paths that start with
`/`, do not start with `//`, and do not start with `/auth`. Unsafe or missing values fall back to
`/main`.

## Logout Flow

Logout is implemented.

Current sequence:

1. Advance the session generation and call `logout` with the current access token.
2. Clear the in-memory `accessToken`.
3. Clear frontend session state.
4. Move session state to `anonymous`.
5. Redirect the user to `/auth/sign-in`.

Intentional behavior:

If the logout mutation fails, the frontend still:

- clears the in-memory `accessToken`;
- clears local session state;
- redirects to `/auth/sign-in`.

This prioritizes local logout consistency over blocking logout because of a network or backend error.

Known limitation:

If the backend logout request fails and the refresh cookie remains valid, a future session bootstrap may restore the session through `refreshToken`.

The frontend still does not persist tokens or read/store the backend-managed refresh cookie.

## Localhost Restore Limitation

The production backend sets the refresh cookie with `SameSite=Lax`. Because of that, localhost
cannot fully verify F5 session restore against the production backend.

Full refresh-cookie restore verification requires a staging/dev environment or same-site
frontend/backend setup.

## Backend Confirmed Facts

- `signUp` verified.
- `emailConfirmation` verified.
- `signIn` verified.
- `me` unauthorized response verified.
- `refreshToken` cookie flow confirmed.
- `accessToken` comes in GraphQL responses and is stored only in memory.
- `refreshToken` is backend-managed through an `httpOnly` cookie; frontend does not read, store, or
  manually send it.
