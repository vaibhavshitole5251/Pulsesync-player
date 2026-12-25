import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Link2 } from 'lucide-react';
import { formatRoomCode } from '../lib/format';

interface QrCodeCardProps {
  roomCode: string;
  compact?: boolean;
}

export function QrCodeCard({ roomCode, compact = false }: QrCodeCardProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const joinUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?room=${encodeURIComponent(roomCode)}`
      : `/?room=${roomCode}`;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(joinUrl, {
      width: 240,
      margin: 2,
      color: {
        dark: '#0B0D10',
        light: '#F1F3F5',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [joinUrl]);

  const copyText = async (text: string, type: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    if (type === 'code') {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } else {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    }
  };

  return (
    <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5">
      <div className={`flex flex-col sm:flex-row items-center ${compact ? 'gap-5' : 'gap-6'}`}>
        <div className="shrink-0 w-32 h-32 sm:w-36 sm:h-36 rounded-xl bg-[#F1F3F5] p-1.5 flex items-center justify-center overflow-hidden">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`QR code to join room ${roomCode}`}
              className="w-full h-full object-contain rounded-lg"
            />
          ) : (
            <span className="text-xs text-[#0B0D10] font-medium">Generating QR…</span>
          )}
        </div>

        <div className="min-w-0 flex-1 w-full text-center sm:text-left">
          <p className="text-xs text-[#98A2B3] font-medium">Room code</p>
          <p className="font-mono text-3xl sm:text-4xl font-semibold tracking-wider text-[#F1F3F5] mt-1">
            {formatRoomCode(roomCode)}
          </p>
          <p className="text-xs text-[#98A2B3] mt-2 truncate" title={joinUrl}>
            {joinUrl}
          </p>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 mt-4">
            <button
              type="button"
              onClick={() => void copyText(roomCode, 'code')}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#181C23] border border-[#232830] text-sm font-medium text-[#F1F3F5] hover:border-[#3A424F] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCode ? <Check className="w-4 h-4 text-[#2EC4A0]" /> : <Copy className="w-4 h-4" />}
              <span>{copiedCode ? 'Code copied' : 'Copy code'}</span>
            </button>

            <button
              type="button"
              onClick={() => void copyText(joinUrl, 'link')}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#FF6B35] text-sm font-semibold text-[#0B0D10] hover:bg-[#FF8052] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedLink ? <Check className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
              <span>{copiedLink ? 'Link copied' : 'Copy join link'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
