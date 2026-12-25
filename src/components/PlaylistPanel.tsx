import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Disc3, Music2, Plus, Trash2, Upload, Youtube } from 'lucide-react';
import {
  MAX_FILE_SIZE_BYTES,
  MAX_TRACK_DURATION_SEC,
  type ParticipantView,
  type TrackMeta,
} from '../../shared/protocol';
import { formatBytes, formatTimeSec } from '../lib/format';

interface PlaylistPanelProps {
  isHost: boolean;
  roomCode: string;
  authToken: string;
  playlist: TrackMeta[];
  currentTrackIndex: number;
  participants: ParticipantView[];
  onSelectTrack: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onMoveTrack: (trackId: string, direction: 'up' | 'down') => void;
  onError: (msg: string) => void;
  onUploaded: (title: string) => void;
}

export function PlaylistPanel({
  isHost,
  roomCode,
  authToken,
  playlist,
  currentTrackIndex,
  participants,
  onSelectTrack,
  onRemoveTrack,
  onMoveTrack,
  onError,
  onUploaded,
}: PlaylistPanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadingName, setUploadingName] = useState<string>('');
  const [addingDemo, setAddingDemo] = useState<string | null>(null);

  const probeDuration = (file: File): Promise<number | null> =>
    new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const audio = document.createElement('audio');
      audio.preload = 'metadata';
      const done = (val: number | null) => {
        URL.revokeObjectURL(url);
        resolve(val);
      };
      audio.onloadedmetadata = () => {
        done(Number.isFinite(audio.duration) ? audio.duration : null);
      };
      audio.onerror = () => done(null);
      audio.src = url;
    });

  const handleUploadFile = async (file: File) => {
    const ext = file.name.toLowerCase().slice(file.name.lastIndexOf('.'));
    if (ext !== '.mp3' && ext !== '.wav') {
      onError('Please choose an MP3 or WAV file.');
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      onError(
        `File is too large. Maximum size is ${Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB.`
      );
      return;
    }

    const durationSec = await probeDuration(file);
    if (durationSec !== null && durationSec > MAX_TRACK_DURATION_SEC) {
      onError(
        `Track exceeds the ${Math.round(MAX_TRACK_DURATION_SEC / 60)}-minute duration limit.`
      );
      return;
    }

    setUploadingName(file.name);
    setUploadProgress(0);

    const formData = new FormData();
    formData.append('audio', file);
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
        setUploadingName('');
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            const parsed = JSON.parse(xhr.responseText);
            onUploaded(parsed?.track?.title || file.name);
          } catch {
            onUploaded(file.name);
          }
        } else {
          try {
            const errBody = JSON.parse(xhr.responseText);
            onError(errBody?.error || 'Upload failed.');
          } catch {
            onError('Upload failed.');
          }
        }
        resolve();
      };

      xhr.onerror = () => {
        setUploadProgress(null);
        setUploadingName('');
        onError('Network error while uploading audio file.');
        resolve();
      };

      xhr.send(formData);
    });
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      await handleUploadFile(file);
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleAddDemo = async (preset: 'groove' | 'pulse' | 'chord') => {
    setAddingDemo(preset);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomCode)}/tracks/demo`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({ preset }),
      });
      const data = await res.json();
      if (!res.ok) {
        onError(data?.error || 'Could not add demo track.');
      } else {
        onUploaded(data?.track?.title || 'Demo track');
      }
    } catch {
      onError('Network error while adding demo track.');
    } finally {
      setAddingDemo(null);
    }
  };

  const currentTrack = currentTrackIndex >= 0 ? playlist[currentTrackIndex] : null;
  const connected = participants.filter((p) => p.connectionState === 'connected');
  const downloadedCurrent = currentTrack
    ? connected.filter((p) => p.downloadTrackId === currentTrack.id && p.downloadState === 'ready')
        .length
    : 0;

  return (
    <div className="glass-panel rounded-3xl p-5 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-white/[0.08]">
        <h3 className="text-lg font-semibold text-[#F5F7FF]">Queue & Uploads</h3>
        <p className="text-xs text-[#9AA3BA] tabular-nums">
          {playlist.length} {playlist.length === 1 ? 'track' : 'tracks'}
          {currentTrack && connected.length > 0 && (
            <>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span className="text-[#2DD4BF]">
                {downloadedCurrent}/{connected.length} ready
              </span>
            </>
          )}
        </p>
      </div>

      {isHost && (
        <div className="space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              void handleFiles(e.dataTransfer.files);
            }}
            className={`rounded-2xl border border-dashed p-5 sm:p-6 text-center transition-colors ${
              isDragging
                ? 'border-[#8B5CF6] bg-[#8B5CF6]/12'
                : 'border-white/[0.14] bg-white/[0.025]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.wav,audio/mpeg,audio/wav"
              multiple
              className="hidden"
              onChange={(e) => void handleFiles(e.target.files)}
            />
            <div className="w-11 h-11 mx-auto rounded-2xl bg-[#8B5CF6]/15 border border-[#8B5CF6]/30 flex items-center justify-center text-[#C4B5FD]">
              <Upload className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-[#F5F7FF] mt-3">
              Upload MP3 or WAV from your phone or computer
            </p>
            <p className="text-xs text-[#9AA3BA] mt-1">
              Up to {Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB and{' '}
              {Math.round(MAX_TRACK_DURATION_SEC / 60)} min per track · ID3 artwork extracted automatically
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadProgress !== null}
              className="mt-4 min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl btn-neon-primary text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Choose audio files</span>
            </button>

            {uploadProgress !== null && (
              <div className="mt-4 text-left max-w-md mx-auto">
                <div className="flex items-center justify-between text-xs text-[#9AA3BA] mb-1.5">
                  <span className="truncate">{uploadingName}</span>
                  <span className="font-mono text-[#F5F7FF]">{uploadProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-white/[0.1] overflow-hidden">
                  <div
                    className="h-full bg-gradient-to-r from-[#8B5CF6] to-[#38BDF8] transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#9AA3BA] mr-1">Quick test tracks:</span>
            {([
              ['groove', 'Demo groove (12s)'],
              ['pulse', 'Click track (10s)'],
              ['chord', 'Chord loop (12s)'],
            ] as const).map(([preset, label]) => (
              <button
                key={preset}
                type="button"
                disabled={addingDemo !== null}
                onClick={() => void handleAddDemo(preset)}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/[0.09] text-xs font-medium text-[#F5F7FF] hover:border-[#38BDF8]/50 hover:bg-[#38BDF8]/10 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {addingDemo === preset ? 'Adding…' : label}
              </button>
            ))}
          </div>
        </div>
      )}

      {playlist.length === 0 ? (
        <div className="py-10 text-center">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center text-[#6B7280]">
            <Music2 className="w-6 h-6" />
          </div>
          <p className="text-sm text-[#9AA3BA] mt-3 max-w-xs mx-auto">
            {isHost
              ? 'No tracks yet. Upload an MP3/WAV or add a quick test track above.'
              : 'Waiting for the host to add music to the room.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-white/[0.07]">
          {playlist.map((track, idx) => {
            const isActive = idx === currentTrackIndex;
            return (
              <li
                key={track.id}
                className={`py-3 flex items-center justify-between gap-3 transition-colors ${
                  isActive ? 'text-[#F5F7FF]' : 'text-[#9AA3BA]'
                }`}
              >
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => isHost && onSelectTrack(track.id)}
                  className={`min-w-0 flex-1 text-left flex items-center gap-3 min-h-[44px] ${
                    isHost ? 'cursor-pointer hover:text-[#F5F7FF]' : 'cursor-default'
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 font-mono text-xs ${
                      isActive
                        ? 'bg-gradient-to-br from-[#8B5CF6]/30 to-[#38BDF8]/25 border border-[#8B5CF6]/45 text-[#F5F7FF] font-semibold'
                        : 'bg-white/[0.04] border border-white/[0.06] text-[#9AA3BA]'
                    }`}
                  >
                    {track.format === 'youtube' ? (
                      <Youtube className="w-4 h-4 text-[#38BDF8]" />
                    ) : track.format === 'spotify' ? (
                      <Disc3 className="w-4 h-4 text-[#1DB954]" />
                    ) : (
                      String(idx + 1).padStart(2, '0')
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-medium truncate ${
                        isActive ? 'text-[#C4B5FD]' : 'text-[#F5F7FF]'
                      }`}
                    >
                      {track.title}
                    </p>
                    <p className="text-xs text-[#9AA3BA] mt-0.5 truncate">
                      {track.artist ? (
                        <>
                          <span className="text-[#CBD5E1]">{track.artist}</span>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                        </>
                      ) : null}
                      <span className="font-mono uppercase">
                        {track.format === 'spotify'
                          ? `SPOTIFY ${track.spotifyType || 'EMBED'}`
                          : track.format}
                      </span>
                      {track.format !== 'youtube' && track.format !== 'spotify' && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-mono">{formatBytes(track.sizeBytes)}</span>
                        </>
                      )}
                      {track.durationSec !== null && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-mono">{formatTimeSec(track.durationSec)}</span>
                        </>
                      )}
                      {isActive && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="text-[#38BDF8] font-medium">Playing next / Active</span>
                        </>
                      )}
                    </p>
                  </div>
                </button>

                {isHost && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onMoveTrack(track.id, 'up')}
                      disabled={idx === 0}
                      aria-label={`Move ${track.title} up`}
                      className="min-h-[44px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-[#9AA3BA] hover:text-[#F5F7FF] hover:bg-white/[0.06] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMoveTrack(track.id, 'down')}
                      disabled={idx === playlist.length - 1}
                      aria-label={`Move ${track.title} down`}
                      className="min-h-[44px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-[#9AA3BA] hover:text-[#F5F7FF] hover:bg-white/[0.06] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveTrack(track.id)}
                      aria-label={`Remove ${track.title}`}
                      className="min-h-[44px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-[#9AA3BA] hover:text-[#FB7185] hover:bg-[#FB7185]/10 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
