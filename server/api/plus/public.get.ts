import type { PlusPublicResponse } from '#shared/plus'

// Read by the landing and legal pages without sign-in: no secrets here.
export default defineEventHandler((): PlusPublicResponse => plusPublicInfo())
