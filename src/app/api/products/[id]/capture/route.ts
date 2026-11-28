// ZP-1129: the capture conversation of one product. OWNER only (it can spend on AI and changes product facts).
// GET returns the conversation. POST { action, ...body }:
//   round                         ask the assistant for the next round (prompt 1A)
//   answer   { questionId, values, otherText }
//   defer    { questionId | field, undo? }     "I'll add this later", "Measurements later"
//   state    { stage?, status? }               measurements step, review, finish later
//   review   { decisions: [{ index, accept, value?, replace? }] }
//   fact     { field, value, replace? }        type or correct a fact by hand
//   image    { imageId, source, view? }        where a photo came from
//   chart    { chartId?, kind, provenance, unit, variant?, batch?, points, rows }
//   chart-delete { chartId }
import { NextResponse } from 'next/server'
import prisma from '@/lib/db'
import { authorize, OWNER_ONLY } from '@/lib/api-auth'
import { errorResponse, readJson, WebsiteError } from '@/lib/website/http'
import { asObject } from '@/lib/marketing/validate'
import {
  answerQuestion, deleteSizeChart, getCapture, reviewProposals, runCaptureRound, saveOwnerFact, saveSizeChart, setCaptureState, setDeferred, setImageSource,
} from '@/lib/products/capture'

const productId = async (params: Promise<{ id: string }>) => {
  const id = Number((await params).id)
  if (!Number.isInteger(id) || id < 1) throw new WebsiteError(404, 'Product not found')
  return id
}
const num = (v: unknown, field: string) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw new WebsiteError(400, `${field} is required.`, { field })
  return v
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  try {
    return NextResponse.json({ capture: await getCapture(prisma, await productId(params)) })
  } catch (error) {
    return errorResponse(error, 'load the product conversation')
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(request, OWNER_ONLY)
  if (!auth.ok) return auth.response
  const actor = auth.session.username
  try {
    const id = await productId(params)
    const { action, ...body } = asObject(await readJson(request))
    switch (action) {
      case 'round': return NextResponse.json({ capture: await runCaptureRound(prisma, id, actor) })
      case 'answer': {
        const { questionId, ...rest } = body
        return NextResponse.json({ capture: await answerQuestion(prisma, id, num(questionId, 'questionId'), rest, actor) })
      }
      case 'defer': return NextResponse.json({ capture: await setDeferred(prisma, id, body, actor) })
      case 'state': return NextResponse.json({ capture: await setCaptureState(prisma, id, body, actor) })
      case 'review': return NextResponse.json({ capture: await reviewProposals(prisma, id, body, actor) })
      case 'fact': return NextResponse.json({ capture: await saveOwnerFact(prisma, id, body, actor) })
      case 'image': {
        const { imageId, ...rest } = body
        return NextResponse.json({ capture: await setImageSource(prisma, id, num(imageId, 'imageId'), rest, actor) })
      }
      case 'chart': {
        const { chartId, ...rest } = body
        await saveSizeChart(prisma, id, chartId === undefined || chartId === null ? null : num(chartId, 'chartId'), rest, actor)
        return NextResponse.json({ capture: await getCapture(prisma, id) })
      }
      case 'chart-delete': {
        await deleteSizeChart(prisma, id, num(body.chartId, 'chartId'), actor)
        return NextResponse.json({ capture: await getCapture(prisma, id) })
      }
      default: throw new WebsiteError(400, 'Unknown action.', { field: 'action' })
    }
  } catch (error) {
    return errorResponse(error, 'update the product conversation')
  }
}
