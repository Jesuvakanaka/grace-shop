'use client'

import { useState } from 'react'

export default function Print() {
  const [failed, setFailed] = useState(false)
  return <div className="mt-6 space-y-2 print:hidden">
    <button className="min-h-12 w-full rounded-lg bg-emerald-900 font-semibold text-white" onClick={() => {
      setFailed(false)
      try { window.print() } catch { setFailed(true) }
    }}>Print or save PDF</button>
    <p role="status" className="text-sm">{failed ? 'Printing unavailable. ' : ''}If printing fails, reopen this receipt and try again. Do not repeat the sale.</p>
  </div>
}
