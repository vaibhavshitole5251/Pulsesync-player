import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { Camera, ImageUp, X } from 'lucide-react';

interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  onDetectedRoomCode: (code: string) => void;
}

function parseRoomCodeFromQr(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{6}$/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    const param = parsed.searchParams.get('room');
    if (param && /^\d{6}$/.test(param.trim())) return param.trim();
  } catch {
    // Check inline query-like match
    const match = /(?:\b|room=)(\d{6})\b/.exec(trimmed);
    if (match) return match[1];
  }
  return null;
}

export function QrScannerModal({ open, onClose, onDetectedRoomCode }: QrScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);

  useEffect(() => {
    if (!open) return;

    let stopped = false;
    let stream: MediaStream | null = null;
    let rafId: number | null = null;

    const startCamera = async () => {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera is unavailable here. Upload a QR screenshot below or enter the 6-digit code.');
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        await video.play();
        setScanning(true);

        const scanFrame = () => {
          if (stopped) return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (v && c && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            c.width = v.videoWidth;
            c.height = v.videoHeight;
            const ctx = c.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, c.width, c.height);
              const imgData = ctx.getImageData(0, 0, c.width, c.height);
              const decoded = jsQR(imgData.data, imgData.width, imgData.height);
              if (decoded?.data) {
                const code = parseRoomCodeFromQr(decoded.data);
                if (code) {
                  stopped = true;
                  stream?.getTracks().forEach((t) => t.stop());
                  onDetectedRoomCode(code);
                  onClose();
                  return;
                }
              }
            }
          }
          rafId = requestAnimationFrame(scanFrame);
        };

        rafId = requestAnimationFrame(scanFrame);
      } catch {
        if (!stopped) {
          setCameraError(
            'Camera permission was denied or no camera was found. You can upload a QR screenshot below instead.'
          );
        }
      }
    };

    void startCamera();

    return () => {
      stopped = true;
      setScanning(false);
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [open, onClose, onDetectedRoomCode]);

  const handleImageUpload = async (file: File | undefined) => {
    if (!file) return;
    setCameraError(null);
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(bitmap, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imgData.data, imgData.width, imgData.height);
      const code = decoded?.data ? parseRoomCodeFromQr(decoded.data) : null;
      if (code) {
        onDetectedRoomCode(code);
        onClose();
      } else {
        setCameraError('No valid PulseSync room QR code found in that image.');
      }
    } catch {
      setCameraError('Could not read that image. Try another photo or enter the code manually.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 animate-view-enter"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-title"
    >
      <div className="glass-panel w-full max-w-sm rounded-3xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Camera className="w-5 h-5 text-[#38BDF8]" />
            <h2 id="qr-scanner-title" className="text-base font-semibold text-[#F5F7FF]">
              Scan room QR code
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="min-h-[40px] min-w-[40px] rounded-full bg-white/8 hover:bg-white/15 flex items-center justify-center text-[#F5F7FF] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="relative aspect-square w-full rounded-2xl bg-[#050508] overflow-hidden border border-white/10">
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />
          <canvas ref={canvasRef} className="hidden" />

          {scanning && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-52 h-52 rounded-2xl border-2 border-[#38BDF8]/85 shadow-[0_0_24px_rgba(56,189,248,0.35)]" />
            </div>
          )}

          {cameraError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#08090F]/92 p-5 text-center gap-3">
              <Camera className="w-7 h-7 text-[#9AA3BA]" />
              <p className="text-xs text-[#E2E8F0] leading-relaxed">{cameraError}</p>
            </div>
          )}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleImageUpload(e.target.files?.[0])}
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="w-full min-h-[46px] rounded-xl bg-white/8 border border-white/10 text-sm font-medium text-[#F5F7FF] hover:bg-white/12 inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <ImageUp className="w-4 h-4 text-[#8B5CF6]" />
          <span>Upload QR image instead</span>
        </button>
      </div>
    </div>
  );
}
