// ZP-975: add a product and put it on the business's websites. OWNER only; 404 on a single-shop server.
//   GET -> { websites, categories }
//   POST (NewWebsiteProduct in src/lib/websites/validate.ts) -> 201 { product } | 400, 409 { error, fieldErrors }
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { errorResponse, readJson } from '@/lib/website/http'
import { addProduct, addProductChoices } from '@/lib/websites/add-product'
import { forCreator, needNoWebsite } from '@/lib/websites/creator'
import { checkNewProduct } from '@/lib/websites/validate'

export async function GET(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json(forCreator(auth.session.role, await addProductChoices(prisma)))
  } catch (error) {
    return errorResponse(error, 'read add-product choices')
  }
}

export async function POST(request: Request) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const checked = checkNewProduct(await readJson(request))
  if (!checked.ok) return NextResponse.json({ error: 'Please fix the highlighted fields', fieldErrors: checked.errors }, { status: 400 })
  try {
    needNoWebsite(auth.session.role, checked.value.websiteIds)
    return NextResponse.json({ product: await addProduct(prisma, checked.value, auth.session.username) }, { status: 201 })
  } catch (error) {
    return errorResponse(error, 'add product')
  }
}
