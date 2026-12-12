import { ApolloLink } from '@apollo/client/link'

import { getAccessToken, getTokenVersion } from '@/shared/lib/auth'

export const authLink = new ApolloLink((operation, forward) => {
  const context = operation.getContext()
  const accessToken = getAccessToken()

  operation.setContext({
    authSessionVersion: context.authSessionVersion ?? getTokenVersion(),
  })

  if (accessToken) {
    operation.setContext({
      headers: {
        ...context.headers,
        authorization: `Bearer ${accessToken}`,
      },
    })
  }

  return forward(operation)
})
