// Scan a barcode with the camera (phones and tablets with Chrome / Edge / Samsung Internet).
// Hidden where the browser has no barcode reader (for example iPhone Safari): typing still works.
import { useEffect, useRef, useState } from 'react'
import { ScanLine } from 'lucide-react'
import { Button, Modal } from './ui'

type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }
const supported = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia

export function ScanButton({ onCode, label = 'Scan' }: { onCode: (code: string) => void; label?: string }) {
  const [open, setOpen] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!open) return
    let stream: MediaStream | null = null
    let stop = false
    setErr(null)
    ;(async () => {
      try {
        const BD = (window as unknown as { BarcodeDetector: new (o?: object) => Detector }).BarcodeDetector
        const det = new BD({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] })
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (!video.current) return
        video.current.srcObject = stream
        await video.current.play()
        while (!stop) {
          const found = await det.detect(video.current).catch(() => [])
          if (found[0]?.rawValue) { onCode(found[0].rawValue); setOpen(false); break }
          await new Promise((r) => setTimeout(r, 250))
        }
      } catch {
        setErr('The camera could not start. Allow camera access for this site, or type the code instead.')
      }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [open]) // eslint-disable-line
  if (!supported()) return null
  return (
    <>
      <Button icon={<ScanLine className="h-4 w-4" />} onClick={() => setOpen(true)}>{label}</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Scan a barcode" subtitle="Hold the barcode inside the frame">
        {err ? <p className="text-sm text-danger">{err}</p> : (
          <div className="relative overflow-hidden rounded-2xl bg-black">
            <video ref={video} className="aspect-[4/3] w-full object-cover" playsInline muted />
            <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-accent shadow-[0_0_12px_rgb(var(--accent))]" />
          </div>
        )}
      </Modal>
    </>
  )
}
