import { useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Music2, Plus, Trash2, Upload } from 'lucide-react';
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
      onError(`File is too large. Maximum size is ${Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB.`);
      return;
    }

    const durationSec = await probeDuration(file);
    if (durationSec !== null && durationSec > MAX_TRACK_DURATION_SEC) {
      onError(`Track exceeds the ${Math.round(MAX_TRACK_DURATION_SEC / 60)}-minute duration limit.`);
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
    <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5 space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-[#232830]">
        <h3 className="text-base font-semibold text-[#F1F3F5]">Playlist</h3>
        <p className="text-xs text-[#98A2B3] tabular-nums">
          {playlist.length} {playlist.length === 1 ? 'track' : 'tracks'}
          {currentTrack && connected.length > 0 && (
            <>
              <span aria-hidden="true" className="mx-1.5">·</span>
              {downloadedCurrent}/{connected.length} downloaded current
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
            className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
              isDragging
                ? 'border-[#FF6B35] bg-[#FF6B35]/10'
                : 'border-[#303744] bg-[#0E1115]'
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
            <Upload className="w-5 h-5 mx-auto text-[#98A2B3]" />
            <p className="text-sm font-medium text-[#F1F3F5] mt-2">
              Upload MP3 or WAV tracks
            </p>
            <p className="text-xs text-[#98A2B3] mt-1">
              Up to {Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB and{' '}
              {Math.round(MAX_TRACK_DURATION_SEC / 60)} min per track · deleted when room closes
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadProgress !== null}
              className="mt-4 min-h-[44px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#181C23] border border-[#232830] text-sm font-medium text-[#F1F3F5] hover:border-[#FF6B35] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Choose audio files</span>
            </button>

            {uploadProgress !== null && (
              <div className="mt-4 text-left">
                <div className="flex items-center justify-between text-xs text-[#98A2B3] mb-1.5">
                  <span className="truncate">{uploadingName}</span>
                  <span className="font-mono">{uploadProgress}%</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#232830] overflow-hidden">
                  <div
                    className="h-full bg-[#FF6B35] transition-all duration-150"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Instant test tracks so users can test multi-phone sync without finding an MP3 */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#98A2B3] mr-1">Quick test tracks:</span>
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
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#181C23] border border-[#232830] text-xs font-medium text-[#F1F3F5] hover:border-[#3A424F] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {addingDemo === preset ? 'Adding…' : label}
              </button>
            ))}
          </div>
        </div>
      )}

      {playlist.length === 0 ? (
        <div className="py-8 text-center">
          <Music2 className="w-7 h-7 mx-auto text-[#4B5563]" />
          <p className="text-sm text-[#98A2B3] mt-2">
            {isHost
              ? 'No tracks yet. Upload an MP3/WAV or add a quick test track above.'
              : 'Waiting for the host to add music to the room.'}
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[#232830]">
          {playlist.map((track, idx) => {
            const isActive = idx === currentTrackIndex;
            return (
              <li
                key={track.id}
                className={`py-3 flex items-center justify-between gap-3 ${
                  isActive ? 'text-[#F1F3F5]' : 'text-[#98A2B3]'
                }`}
              >
                <button
                  type="button"
                  disabled={!isHost}
                  onClick={() => isHost && onSelectTrack(track.id)}
                  className={`min-w-0 flex-1 text-left flex items-center gap-3 min-h-[44px] ${
                    isHost ? 'cursor-pointer hover:text-[#F1F3F5]' : 'cursor-default'
                  }`}
                >
                  <span
                    className={`font-mono text-xs w-6 text-center shrink-0 ${
                      isActive ? 'text-[#FF6B35] font-semibold' : 'text-[#667085]'
                    }`}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-sm font-medium truncate ${
                        isActive ? 'text-[#FF6B35]' : 'text-[#F1F3F5]'
                      }`}
                    >
                      {track.title}
                    </p>
                    <p className="text-xs text-[#98A2B3] font-mono mt-0.5 truncate">
                      {track.format === 'youtube' ? 'YOUTUBE' : track.format.toUpperCase()}
                      {track.format !== 'youtube' && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          {formatBytes(track.sizeBytes)}
                        </>
                      )}
                      {track.durationSec !== null && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          {formatTimeSec(track.durationSec)}
                        </>
                      )}
                      {isActive && (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-sans text-[#FF6B35]">Selected</span>
                        </>
                      )}
                    </p>
                  </div>
                </button>

                {isHost && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onMoveTrack(track.id, 'up')}
                      disabled={idx === 0}
                      aria-label={`Move ${track.title} up`}
                      className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#98A2B3] hover:text-[#F1F3F5] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowUp className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onMoveTrack(track.id, 'down')}
                      disabled={idx === playlist.length - 1}
                      aria-label={`Move ${track.title} down`}
                      className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#98A2B3] hover:text-[#F1F3F5] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                    >
                      <ArrowDown className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveTrack(track.id)}
                      aria-label={`Remove ${track.title}`}
                      className="min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#98A2B3] hover:text-[#F05A5A] cursor-pointer"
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
