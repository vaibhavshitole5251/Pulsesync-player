import { useEffect, useState } from 'react';
import { AlertCircle, ExternalLink, Info, Music2 } from 'lucide-react';
import {
  buildSpotifyEmbedUrl,
  buildSpotifyUrl,
  type SpotifyEntityType,
} from '../../shared/spotify';

interface SpotifyEmbedPlayerProps {
  spotifyType: SpotifyEntityType;
  spotifyId: string;
  title: string;
}

/**
 * Renders the official Spotify Embed player inside PulseSync.
 *
 * Important limitation: Spotify's public Embed iframe does NOT expose a remote
 * cross-device clock-sync API, and requires a Spotify login / Premium account
 * for full-length playback (logged-out or free users hear 30-second previews).
 * PulseSync never extracts, proxies, or downloads Spotify audio and never
 * displays fake synchronized playback indicators for Spotify embeds.
 */
export function SpotifyEmbedPlayer({
  spotifyType,
  spotifyId,
  title,
}: SpotifyEmbedPlayerProps) {
  const [loaded, setLoaded] = useState(false);
  const [loadTimedOut, setLoadTimedOut] = useState(false);

  const embedUrl = buildSpotifyEmbedUrl(spotifyType, spotifyId);
  const externalUrl = buildSpotifyUrl(spotifyType, spotifyId);
  const embedHeightClass = spotifyType === 'track' ? 'h-[152px]' : 'h-[352px]';
  const typeLabel =
    spotifyType === 'track' ? 'Track' : spotifyType === 'album' ? 'Album' : 'Playlist';

  useEffect(() => {
    setLoaded(false);
    setLoadTimedOut(false);
    const timer = window.setTimeout(() => {
      setLoadTimedOut(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [spotifyType, spotifyId]);

  return (
    <div className="glass-panel rounded-3xl overflow-hidden">
      <div className={`relative w-full ${embedHeightClass} bg-[#0A0B10]`}>
        <iframe
          key={`${spotifyType}:${spotifyId}`}
          title={`Spotify Embed: ${title}`}
          src={embedUrl}
          width="100%"
          height="100%"
          loading="lazy"
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => {
            setLoaded(true);
            setLoadTimedOut(false);
          }}
          className="block w-full h-full border-0"
        />

        {!loaded && !loadTimedOut && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-[#0A0B10] text-sm text-[#9AA3BA] pointer-events-none">
            <Music2 className="w-4 h-4 text-[#1DB954] animate-pulse" />
            <span>Loading official Spotify Embed…</span>
          </div>
        )}

        {!loaded && loadTimedOut && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#0A0B10]/95 p-5 text-center">
            <AlertCircle className="w-6 h-6 text-[#FBBF24]" />
            <p className="text-xs sm:text-sm text-[#F5F7FF] max-w-sm">
              The Spotify Embed is taking longer than expected. Your network, browser privacy
              settings, or Spotify login status may be blocking embedded playback.
            </p>
            <a
              href={externalUrl}
              rel="noopener noreferrer"
              className="min-h-[40px] px-4 rounded-xl bg-[#1DB954]/15 border border-[#1DB954]/45 text-[#4ADE80] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#1DB954]/25 transition-colors"
            >
              <span>Open {typeLabel} in Spotify</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}
      </div>

      <div className="px-4 py-3 border-t border-white/[0.08] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[#CBD5E1] font-medium">
            <span className="w-2 h-2 rounded-full bg-[#1DB954]" />
            Spotify {typeLabel} Embed · Manual playback (not clock-synced)
          </span>
          <a
            href={externalUrl}
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#4ADE80] hover:underline shrink-0"
          >
            <span>Open in Spotify</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        <p className="text-[11px] text-[#9AA3BA] leading-relaxed flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 text-[#9AA3BA] shrink-0 mt-0.5" />
          <span>
            Each device presses Play inside its own official Spotify Embed. Logged-out or free
            accounts play 30-second previews; Spotify Premium logins unlock full tracks inside the
            embed. PulseSync never extracts or downloads Spotify audio.
          </span>
        </p>
      </div>
    </div>
  );
}
