// ZP-975: change a product and where it is shown, or delete it. OWNER only; 404 on a single-shop server.
//   GET -> { websites, categories, product }
//   PUT (EditedWebsiteProduct in src/lib/websites/validate.ts) -> { product } | 400, 409 { error, fieldErrors }
//   DELETE -> { ok } | 409 { error, sold } when it has been sold or reviewed;  DELETE ?from=websites -> { ok }: off every website, kept
import { NextResponse } from 'next/server'
import { runsShop } from '@/lib/access'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { parseIdParam } from '@/lib/website/validation'
import { deleteProduct, editProduct, hideProduct, productToEdit } from '@/lib/websites/edit-product'
import { myWebsites } from '@/lib/websites/service'
import { forCreator, needNoWebsite } from '@/lib/websites/creator'
import { checkEditedProduct } from '@/lib/websites/validate'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const id = parseIdParam((await params).id)
  if (!id) return badRequest('Invalid product id')
  try {
    const found = await productToEdit(prisma, id)
    needNoWebsite(auth.session.role, found.product.websiteIds)
    return NextResponse.json(forCreator(auth.session.role, found))
  } catch (error) {
    return errorResponse(error, 'read product to edit')
  }
}

export async function PUT(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const id = parseIdParam((await params).id)
  if (!id) return badRequest('Invalid product id')
  const checked = checkEditedProduct(await readJson(request))
  if (!checked.ok) return NextResponse.json({ error: 'Please fix the highlighted fields', fieldErrors: checked.errors }, { status: 400 })
  try {
    if (auth.session.role === 'CREATOR') needNoWebsite(auth.session.role, [...checked.value.websiteIds, ...(await productToEdit(prisma, id)).product.websiteIds])
    return NextResponse.json({ product: await editProduct(prisma, id, checked.value, auth.session.username, runsShop(auth.session.role)) })
  } catch (error) {
    return errorResponse(error, 'edit product')
  }
}

export async function DELETE(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const id = parseIdParam((await params).id)
  if (!id) return badRequest('Invalid product id')
  const from = new URL(request.url).searchParams.get('from')
  if (from !== null && from !== 'websites') return badRequest('Unknown choice')
  try {
    // Only a shop with its own websites deletes this way: checked first, so a single-shop server answers 404.
    await (from ? hideProduct(prisma, id, auth.session.username) : myWebsites(prisma).then(() => deleteProduct(prisma, id)))
    return NextResponse.json({ ok: true })
  } catch (error) {
    return errorResponse(error, from ? 'take product off websites' : 'delete product')
  }
}
