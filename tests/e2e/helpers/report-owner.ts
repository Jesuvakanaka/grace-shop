import type { Page } from '@playwright/test'
import { SignJWT } from 'jose'
import { getJwtSecret } from '../../../src/lib/auth'
import { currentShopKey } from '../../../src/lib/shop-key'

// The mocked session endpoint cannot authenticate a server-rendered page.
export async function setReportOwnerCookie(page: Page) {
  const secret = getJwtSecret({ NODE_ENV: 'test', JWT_SECRET: process.env.JWT_SECRET })
  const value = await new SignJWT({ userId: 1, username: 'test', role: 'OWNER', shop: currentShopKey() })
    .setProtectedHeader({ alg: 'HS256' }).setExpirationTime('5m').sign(secret)
  await page.context().addCookies([{ name: 'auth-token', value, url: 'http://localhost:3000', httpOnly: true }])
}
