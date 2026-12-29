// ZP-975: change a product and where it is shown. OWNER only; 404 on a single-shop server.
//   GET -> { websites, categories, product }
//   PUT (EditedWebsiteProduct in src/lib/websites/validate.ts) -> { product } | 400, 409 { error, fieldErrors }
import { NextResponse } from 'next/server'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import prisma from '@/lib/db'
import { badRequest, errorResponse, readJson } from '@/lib/website/http'
import { parseIdParam } from '@/lib/website/validation'
import { editProduct, productToEdit } from '@/lib/websites/edit-product'
import { checkEditedProduct } from '@/lib/websites/validate'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(request: Request, { params }: Ctx) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const id = parseIdParam((await params).id)
  if (!id) return badRequest('Invalid product id')
  try {
    return NextResponse.json(await productToEdit(prisma, id))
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
    return NextResponse.json({ product: await editProduct(prisma, id, checked.value, auth.session.username) })
  } catch (error) {
    return errorResponse(error, 'edit product')
  }
}
