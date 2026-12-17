'use client'

import { useEffect, useRef, useState } from 'react'

export default function Scanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState(false)
  useEffect(() => {
    let stopped = false
    let stream: MediaStream | undefined
    let reader: import('@zxing/library').BrowserMultiFormatReader | undefined
    const stop = () => {
      stopped = true
      stream?.getTracks().forEach(track => track.stop())
      reader?.reset()
    }
    async function scan() {
      try {
        const { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType } = await import('@zxing/library')
        if (stopped) return
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (stopped || !video.current) return stop()
        reader = new BrowserMultiFormatReader(new Map([
          [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE, BarcodeFormat.CODE_128]],
        ]))
        await reader.decodeFromStream(stream, video.current, result => {
          if (!stopped && result) {
            stopped = true
            onCode(result.getText())
          }
        })
      } catch {
        if (!stopped) setError(true)
        stop()
      }
    }
    scan()
    return stop
  }, [onCode])
  return <div className="space-y-2">
    {error ? <p role="alert">Camera unavailable. Check permission or enter the code manually.</p> :
      <video ref={video} muted playsInline className="w-full rounded-xl bg-black" aria-label="Scan QR or barcode" />}
    <button type="button" className="min-h-11 underline" onClick={onClose}>Close camera</button>
  </div>
}
