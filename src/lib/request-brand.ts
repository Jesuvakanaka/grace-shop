// ZP-975: the shop's name and logo for parts that are otherwise built once for everybody (root layout, manifest).
// With several businesses they must wait for a request; a single-shop server keeps them prebuilt. Server only.
import { connection } from 'next/server'
import type { Brand } from './brand'
import { currentBrand, multiBusiness } from './business-context'

export async function requestBrand(): Promise<Brand> {
  if (multiBusiness()) await connection()
  return currentBrand()
}
