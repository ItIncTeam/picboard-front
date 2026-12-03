export function assertAvatarSession(isSessionCurrent?: () => boolean): void {
  if (isSessionCurrent && !isSessionCurrent()) {
    throw new Error('The session changed while saving the avatar.')
  }
}
