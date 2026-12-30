// ZP-1557: the people of Vyra who may help in a shop. They are on the server's own list, never in a business's list of people,
// so a shop cannot make one and a shop's login never works as one. VYRA_STAFF comes from the secret store:
//   [{"name":"rudo","fullName":"Rudo Example","password":"<bcrypt>","code":"<key of the code app>"}]      made by server/new-staff.ts
// Taking a line away ends their visits at the next start of the server. Without the list nobody of Vyra can come in. Server only.
export interface Staff { name: string; fullName: string; password: string; code: string }

let read: { from: string; staff: Staff[] } | null = null
export function staffList(env: Record<string, string | undefined> = process.env): Staff[] {
  const from = env.VYRA_STAFF?.trim() ?? ''
  if (!from) return []
  if (read?.from === from) return read.staff
  let raw: unknown
  try { raw = JSON.parse(from) } catch { throw new Error('VYRA_STAFF is not JSON.') }
  if (!Array.isArray(raw)) throw new Error('VYRA_STAFF is not a list.')
  const staff = raw.map((s, i) => {
    const { name, fullName, password, code } = (s ?? {}) as Record<string, unknown>
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{1,29}$/.test(name) || typeof fullName !== 'string' || !fullName.trim() || typeof password !== 'string' || !/^\$2[aby]\$\d\d\$.{53}$/.test(password) || typeof code !== 'string' || !/^[A-Z2-7]{32}$/.test(code)) throw new Error(`VYRA_STAFF: line ${i + 1} is not complete.`) // never print the value
    return { name, fullName: fullName.trim(), password, code }
  })
  if (new Set(staff.map((s) => s.name)).size !== staff.length) throw new Error('VYRA_STAFF: a name is there twice.')
  read = { from, staff }
  return staff
}
