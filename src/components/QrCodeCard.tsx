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
        dark: '#050508',
        light: '#F5F7FF',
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
    <div className="glass-panel rounded-3xl p-5">
      <div className={`flex flex-col sm:flex-row items-center ${compact ? 'gap-5' : 'gap-6'}`}>
        <div className="relative shrink-0">
          <div
            aria-hidden="true"
            className="absolute -inset-1.5 rounded-2xl bg-gradient-to-tr from-[#8B5CF6]/35 to-[#38BDF8]/35 blur-md"
          />
          <div className="relative w-32 h-32 sm:w-36 sm:h-36 rounded-2xl bg-[#F5F7FF] p-2 flex items-center justify-center overflow-hidden shadow-lg">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR code to join room ${roomCode}`}
                className="w-full h-full object-contain rounded-lg"
              />
            ) : (
              <span className="text-xs text-[#050508] font-medium">Generating QR…</span>
            )}
          </div>
        </div>

        <div className="min-w-0 flex-1 w-full text-center sm:text-left">
          <p className="text-xs text-[#9AA3BA] font-medium">Invite friends · Room code</p>
          <p className="font-mono text-3xl sm:text-4xl font-semibold tracking-wider bg-gradient-to-r from-[#F5F7FF] to-[#BAE6FD] bg-clip-text text-transparent mt-1 tabular-nums">
            {formatRoomCode(roomCode)}
          </p>
          <p className="text-xs text-[#64748B] mt-2 truncate" title={joinUrl}>
            {joinUrl}
          </p>

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 mt-4">
            <button
              type="button"
              onClick={() => void copyText(roomCode, 'code')}
              className="min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-sm font-medium text-[#F5F7FF] hover:bg-white/[0.11] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedCode ? <Check className="w-4 h-4 text-[#2DD4BF]" /> : <Copy className="w-4 h-4" />}
              <span>{copiedCode ? 'Code copied' : 'Copy code'}</span>
            </button>

            <button
              type="button"
              onClick={() => void copyText(joinUrl, 'link')}
              className="btn-neon-primary min-h-[44px] inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedLink ? <Check className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
              <span>{copiedLink ? 'Link copied' : 'Copy invite link'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
