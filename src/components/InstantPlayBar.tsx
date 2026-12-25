import { useRef, useState, type FormEvent } from 'react';
import { Disc3, FolderOpen, Loader2, Play, Youtube } from 'lucide-react';
import { MAX_FILE_SIZE_BYTES, MAX_TRACK_DURATION_SEC } from '../../shared/protocol';
import { isShortenedSpotifyLink, parseSpotifyUrl } from '../../shared/spotify';
import { extractYoutubeVideoId } from '../../shared/youtube';

type MusicSourceTab = 'file' | 'youtube' | 'spotify';

interface InstantPlayBarProps {
  roomCode: string;
  authToken: string;
  onBeforePick: () => void;
  onStarted: (title: string, source: 'local' | 'youtube' | 'spotify') => void;
  onError: (message: string) => void;
  onClearError: () => void;
}

/**
 * Unified Music Sources bar on the Host Playback screen:
 * 1) Local Music (MP3 / WAV) -> tight Web Audio API clock-synced playback
 * 2) YouTube -> official YouTube IFrame API with synchronized playback commands
 * 3) Spotify -> official Spotify Embed (shared across room; manual per-device play)
 */
export function InstantPlayBar({
  roomCode,
  authToken,
  onBeforePick,
  onStarted,
  onError,
  onClearError,
}: InstantPlayBarProps) {
  const [mode, setMode] = useState<MusicSourceTab>('file');
  const [ytUrl, setYtUrl] = useState('');
  const [ytSubmitting, setYtSubmitting] = useState(false);
  const [spUrl, setSpUrl] = useState('');
  const [spSubmitting, setSpSubmitting] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [fileName, setFileName] = useState('');

  const switchMode = (next: MusicSourceTab) => {
    setMode(next);
    onClearError();
  };

  const handleYoutubeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = ytUrl.trim();
    if (!trimmed) return;

    const videoId = extractYoutubeVideoId(trimmed);
    if (!videoId) {
      onError('Paste a valid YouTube or YouTube Music video link.');
      return;
    }

    onBeforePick();
    setYtSubmitting(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/tracks/youtube`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ url: trimmed, autoPlay: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data?.error || 'Could not load YouTube link.');
        return;
      }
      setYtUrl('');
      onStarted(data?.track?.title || 'YouTube video', 'youtube');
    } catch {
      onError('Network error while adding YouTube link.');
    } finally {
      setYtSubmitting(false);
    }
  };

  const handleSpotifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = spUrl.trim();
    if (!trimmed) return;

    if (isShortenedSpotifyLink(trimmed)) {
      onError(
        'Short spotify.link URLs cannot be validated directly. Open it in Spotify and copy the full open.spotify.com link.'
      );
      return;
    }

    const parsed = parseSpotifyUrl(trimmed);
    if (!parsed) {
      onError('Paste a valid Spotify track, album, or playlist link (open.spotify.com/...).');
      return;
    }

    onClearError();
    setSpSubmitting(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/tracks/spotify`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ url: trimmed, selectImmediately: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data?.error || 'Could not load Spotify link.');
        return;
      }
      setSpUrl('');
      onStarted(data?.track?.title || 'Spotify Embed', 'spotify');
    } catch {
      onError('Network error while adding Spotify link.');
    } finally {
      setSpSubmitting(false);
    }
  };

  const probeDuration = (file: File): Promise<number | null> =>
    new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      const done = (val: number | null) => {
        URL.revokeObjectURL(url);
        resolve(val);
      };
      audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : null);
      audio.onerror = () => done(null);
      audio.src = url;
    });

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;

    const ext = file.name.toLowerCase().slice(file.name.lastIndexOf('.'));
    if (ext !== '.mp3' && ext !== '.wav') {
      onError('Please pick an MP3 or WAV song file.');
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      onError(
        `File is too large. Max size is ${Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB.`
      );
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    const durationSec = await probeDuration(file);
    if (durationSec !== null && durationSec > MAX_TRACK_DURATION_SEC) {
      onError(
        `Song exceeds the ${Math.round(MAX_TRACK_DURATION_SEC / 60)}-minute duration limit.`
      );
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    setFileName(file.name);
    setUploadProgress(0);

    const formData = new FormData();
    formData.append('audio', file);
    formData.append('autoPlay', 'true');
    if (durationSec !== null) {
      formData.append('durationSec', String(durationSec));
    }

    await new Promise<void>((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/rooms/${encodeURIComponent(roomCode)}/tracks`);
      xhr.setRequestHeader('Authorization', `Bearer ${authToken}`);

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          setUploadProgress(Math.round((e.loaded / e.total) * 100));
        }
      };

      xhr.onload = () => {
        setUploadProgress(null);
        setFileName('');
        if (inputRef.current) inputRef.current.value = '';
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const data = JSON.parse(xhr.responseText);
            onStarted(data?.track?.title || file.name, 'local');
          } catch {
            onStarted(file.name, 'local');
          }
        } else {
          try {
            const err = JSON.parse(xhr.responseText);
            onError(err?.error || 'Could not start song.');
          } catch {
            onError('Could not start song.');
          }
        }
        resolve();
      };

      xhr.onerror = () => {
        setUploadProgress(null);
        setFileName('');
        if (inputRef.current) inputRef.current.value = '';
        onError('Network error while sending song to room.');
        resolve();
      };

      xhr.send(formData);
    });
  };

  const isBusy = uploadProgress !== null;

  return (
    <div className="glass-panel rounded-3xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#F5F7FF]">Music Sources</h3>
          <p className="text-[11px] text-[#9AA3BA] mt-0.5">
            {mode === 'file'
              ? 'Tight audio sync · shared MP3/WAV buffer'
              : mode === 'youtube'
                ? 'Synced commands · independent YouTube players'
                : 'Shared Spotify Embed · manual play per device'}
          </p>
        </div>

        <div
          className="grid grid-cols-3 p-1 rounded-xl bg-black/45 border border-white/[0.06] gap-1"
          role="tablist"
          aria-label="Music sources"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'file'}
            onClick={() => switchMode('file')}
            className={`min-h-[38px] px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'file'
                ? 'bg-[#1D2133] text-[#F5F7FF] border border-[#8B5CF6]/45'
                : 'text-[#9AA3BA] hover:text-[#F5F7FF]'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
            <span>Local</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mode === 'youtube'}
            onClick={() => switchMode('youtube')}
            className={`min-h-[38px] px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'youtube'
                ? 'bg-[#1D2133] text-[#F5F7FF] border border-[#38BDF8]/45'
                : 'text-[#9AA3BA] hover:text-[#F5F7FF]'
            }`}
          >
            <Youtube className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
            <span>YouTube</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={mode === 'spotify'}
            onClick={() => switchMode('spotify')}
            className={`min-h-[38px] px-2.5 sm:px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              mode === 'spotify'
                ? 'bg-[#1D2133] text-[#F5F7FF] border border-[#1DB954]/45'
                : 'text-[#9AA3BA] hover:text-[#F5F7FF]'
            }`}
          >
            <Disc3 className="w-3.5 h-3.5 text-[#1DB954] shrink-0" />
            <span>Spotify</span>
          </button>
        </div>
      </div>

      {mode === 'file' ? (
        <div className="space-y-3">
          <input
            ref={inputRef}
            type="file"
            accept=".mp3,.wav,audio/mpeg,audio/wav"
            className="hidden"
            onChange={(e) => void handleFileSelected(e.target.files?.[0])}
          />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[#9AA3BA] leading-relaxed">
              Pick an MP3 or WAV from your phone. Embedded title, artist, and artwork are shared
              securely and scheduled via Web Audio API for true synchronized audio.
            </p>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                onBeforePick();
                inputRef.current?.click();
              }}
              className="btn-neon-primary min-h-[48px] px-5 rounded-2xl text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isBusy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Uploading {uploadProgress}%</span>
                </>
              ) : (
                <>
                  <FolderOpen className="w-4 h-4" />
                  <span>Pick &amp; play song</span>
                </>
              )}
            </button>
          </div>

          {isBusy && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#9AA3BA]">
                <span className="truncate pr-2">{fileName}</span>
                <span className="font-mono shrink-0 tabular-nums">{uploadProgress}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#38BDF8] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}
        </div>
      ) : mode === 'youtube' ? (
        <form onSubmit={(e) => void handleYoutubeSubmit(e)} className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <label htmlFor="instant-yt-url" className="sr-only">
              YouTube or YouTube Music video link
            </label>
            <input
              id="instant-yt-url"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={ytUrl}
              onChange={(e) => setYtUrl(e.target.value)}
              placeholder="Paste YouTube or YouTube Music link…"
              className="flex-1 min-w-0 min-h-[48px] rounded-2xl bg-black/45 border border-white/10 px-4 text-sm text-[#F5F7FF] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none transition-colors"
            />
            <button
              type="submit"
              disabled={ytSubmitting || !ytUrl.trim()}
              className="btn-neon-primary min-h-[48px] px-5 rounded-2xl text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {ytSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading…</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>Load &amp; sync</span>
                </>
              )}
            </button>
          </div>
          <p className="text-[11px] text-[#9AA3BA] leading-relaxed">
            Uses the official YouTube embedded player and broadcasts play/pause/seek commands
            (~100–500 ms typical; ads, buffering, or embed restrictions may affect individual devices).
          </p>
        </form>
      ) : (
        <form onSubmit={(e) => void handleSpotifySubmit(e)} className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <label htmlFor="instant-sp-url" className="sr-only">
              Spotify track, album, or playlist link
            </label>
            <input
              id="instant-sp-url"
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={spUrl}
              onChange={(e) => setSpUrl(e.target.value)}
              placeholder="Paste Spotify track, album, or playlist link…"
              className="flex-1 min-w-0 min-h-[48px] rounded-2xl bg-black/45 border border-white/10 px-4 text-sm text-[#F5F7FF] placeholder:text-[#64748B] focus:border-[#1DB954] focus:outline-none transition-colors"
            />
            <button
              type="submit"
              disabled={spSubmitting || !spUrl.trim()}
              className="min-h-[48px] px-5 rounded-2xl bg-[#1DB954] hover:bg-[#1ED760] text-[#050508] text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {spSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Loading…</span>
                </>
              ) : (
                <>
                  <Disc3 className="w-4 h-4" />
                  <span>Share embed</span>
                </>
              )}
            </button>
          </div>
          <p className="text-[11px] text-[#9AA3BA] leading-relaxed">
            Displays the official Spotify Embed on every device with artwork and title. Remote
            play/pause/seek clock sync is not supported by Spotify Embeds—each listener taps Play
            inside Spotify (Premium unlocks full tracks; free accounts hear 30s previews).
          </p>
        </form>
      )}
    </div>
  );
}
