import { db } from '../../db/index'
import { users } from '../../db/schema'

export default defineEventHandler(async () => {
  // Returns how many users exist — used by auth page to show "Register" vs "Login"
  const count = db.select().from(users).all().length
  return { userCount: count }
})
