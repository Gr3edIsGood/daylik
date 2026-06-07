/**
 * Get the current user's ID from the session, or throw 401.
 */
export async function requireUserId(event: any): Promise<string> {
  const session = await getUserSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Not authenticated' })
  }
  return session.user.id
}
