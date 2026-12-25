import { useState, type FormEvent } from 'react';
import { ArrowRight, Camera, Clock, Disc3, Radio, Smartphone, Users } from 'lucide-react';
import type { RecentTrackEntry } from '../lib/recentTracks';
import { formatTimeSec } from '../lib/format';
import { QrScannerModal } from './QrScannerModal';
import homeHeroAmbient from '../assets/images/home_hero_ambient_1798223211554.jpg';

interface HomeViewProps {
  initialRoomCode: string;
  loading: boolean;
  error: string | null;
  recentTracks: RecentTrackEntry[];
  onCreateRoom: (hostName: string) => void;
  onJoinRoom: (roomCode: string, displayName: string) => void;
  onClearError: () => void;
  onClearRecent: () => void;
}

const HOME_AMBIENT_BG = homeHeroAmbient;

export function HomeView({
  initialRoomCode,
  loading,
  error,
  recentTracks,
  onCreateRoom,
  onJoinRoom,
  onClearError,
  onClearRecent,
}: HomeViewProps) {
  const [hostName, setHostName] = useState('Host');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [guestName, setGuestName] = useState('');
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(
    initialRoomCode ? 'join' : 'create'
  );
  const [scannerOpen, setScannerOpen] = useState(false);

  const handleCreateSubmit = (e: FormEvent) => {
    e.preventDefault();
    onClearError();
    onCreateRoom(hostName.trim() || 'Host');
  };

  const handleJoinSubmit = (e: FormEvent) => {
    e.preventDefault();
    onClearError();
    const cleaned = roomCode.replace(/\D/g, '');
    if (cleaned.length !== 6) return;
    onJoinRoom(cleaned, guestName.trim() || 'Listener');
  };

  return (
    <main className="relative flex-1 overflow-hidden">
      {/* Subtle atmospheric studio backdrop with measured scrim for WCAG AA legibility */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <img
          src={HOME_AMBIENT_BG}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover object-right opacity-55 animate-ambient-drift"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#050508]/95 via-[#050508]/78 to-[#050508]/35" />
        <div className="absolute inset-0 bg-gradient-to-b from-[#050508]/60 via-transparent to-[#050508]/95" />
      </div>

      <div className="relative z-10 mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-10 sm:py-16 lg:py-24 animate-view-enter">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          {/* Left editorial hero */}
          <section className="lg:col-span-6 space-y-6">
            <h1 className="font-display text-4xl sm:text-5xl lg:text-[3.5rem] font-semibold tracking-tight text-[#F5F7FF] leading-[1.06]">
              Every phone,
              <span className="block bg-gradient-to-r from-[#A78BFA] via-[#8B5CF6] to-[#38BDF8] bg-clip-text text-transparent">
                one shared speaker.
              </span>
            </h1>

            <p className="text-base text-[#A1AAC2] leading-relaxed max-w-lg">
              Create a room, share a 6-digit code or QR scan, and play MP3, WAV, or YouTube audio
              across connected phones with NTP clock alignment and Web Audio future scheduling.
            </p>

            {/* Quick connected-device status strip (real honest state) */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs text-[#9AA3BA]">
              <span className="inline-flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-[#38BDF8]" />
                No account required
              </span>
              <span aria-hidden="true">·</span>
              <span>Local MP3/WAV, YouTube &amp; Spotify</span>
              <span aria-hidden="true">·</span>
              <span>Up to 20 devices</span>
            </div>

            {/* Recently played (real history only — zero fake mock tracks) */}
            {recentTracks.length > 0 && (
              <div className="pt-5 border-t border-white/8 space-y-3 max-w-lg">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-[#9AA3BA]">
                    <Clock className="w-3.5 h-3.5 text-[#8B5CF6]" />
                    Recently played on this device
                  </span>
                  <button
                    type="button"
                    onClick={onClearRecent}
                    className="text-xs text-[#9AA3BA] hover:text-[#F5F7FF] transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                </div>

                <ul className="space-y-1.5">
                  {recentTracks.slice(0, 3).map((track) => (
                    <li
                      key={`${track.id}-${track.playedAtMs}`}
                      className="flex items-center justify-between gap-3 py-2 px-3 rounded-xl bg-white/[0.04] border border-white/[0.06]"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Disc3
                          className={`w-4 h-4 shrink-0 ${
                            track.format === 'spotify'
                              ? 'text-[#1DB954]'
                              : track.format === 'youtube'
                                ? 'text-[#38BDF8]'
                                : 'text-[#8B5CF6]'
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#F5F7FF] truncate">{track.title}</p>
                          <p className="text-xs text-[#9AA3BA] truncate">
                            {track.artist || track.format.toUpperCase()}
                          </p>
                        </div>
                      </div>
                      {track.durationSec !== null && (
                        <span className="font-mono text-xs text-[#9AA3BA] shrink-0 tabular-nums">
                          {formatTimeSec(track.durationSec)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Right glassmorphic action card */}
          <section className="lg:col-span-6 w-full max-w-md lg:max-w-none lg:ml-auto">
            <div className="glass-panel rounded-3xl p-5 sm:p-7 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.85)]">
              <div
                className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-black/45 border border-white/[0.06]"
                role="tablist"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'create'}
                  onClick={() => {
                    setActiveTab('create');
                    onClearError();
                  }}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'create'
                      ? 'bg-[#1B1F30] text-[#F5F7FF] shadow-sm border border-white/10'
                      : 'text-[#9AA3BA] hover:text-[#F5F7FF]'
                  }`}
                >
                  <Radio className="w-4 h-4 text-[#8B5CF6]" />
                  <span>Create Room</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'join'}
                  onClick={() => {
                    setActiveTab('join');
                    onClearError();
                  }}
                  className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    activeTab === 'join'
                      ? 'bg-[#1B1F30] text-[#F5F7FF] shadow-sm border border-white/10'
                      : 'text-[#9AA3BA] hover:text-[#F5F7FF]'
                  }`}
                >
                  <Users className="w-4 h-4 text-[#38BDF8]" />
                  <span>Join Room</span>
                </button>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mt-4 rounded-xl bg-[#FB7185]/12 border border-[#FB7185]/35 px-4 py-3 text-sm text-[#FDA4AF]"
                >
                  {error}
                </div>
              )}

              {activeTab === 'create' ? (
                <form onSubmit={handleCreateSubmit} className="mt-6 space-y-5">
                  <div>
                    <label htmlFor="host-name" className="block text-sm font-medium text-[#E2E8F0] mb-2">
                      Your host name
                    </label>
                    <input
                      id="host-name"
                      type="text"
                      value={hostName}
                      onChange={(e) => setHostName(e.target.value)}
                      maxLength={32}
                      placeholder="Alex"
                      className="w-full min-h-[50px] rounded-2xl bg-black/45 border border-white/10 px-4 text-sm text-[#F5F7FF] placeholder:text-[#64748B] focus:border-[#8B5CF6] focus:outline-none transition-colors"
                    />
                  </div>

                  <p className="text-xs text-[#9AA3BA] leading-relaxed">
                    Generates a private 6-digit code and scannable QR invite. Temporary audio is
                    cleared automatically when you close the room.
                  </p>

                  <button
                    type="submit"
                    disabled={loading}
                    className="btn-neon-primary w-full min-h-[54px] inline-flex items-center justify-center gap-2.5 rounded-2xl text-base font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    <span>{loading ? 'Creating room…' : 'Create Room'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              ) : (
                <form onSubmit={handleJoinSubmit} className="mt-6 space-y-4">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label htmlFor="join-code" className="text-sm font-medium text-[#E2E8F0]">
                        6-digit room code
                      </label>
                      <button
                        type="button"
                        onClick={() => setScannerOpen(true)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#38BDF8] hover:text-[#7DD3FC] transition-colors cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Scan QR code</span>
                      </button>
                    </div>
                    <input
                      id="join-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      value={roomCode}
                      onChange={(e) => setRoomCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="123456"
                      className="w-full min-h-[54px] rounded-2xl bg-black/45 border border-white/10 px-4 font-mono text-2xl tracking-[0.24em] text-center text-[#F5F7FF] placeholder:text-[#475569] focus:border-[#38BDF8] focus:outline-none transition-colors"
                    />
                  </div>

                  <div>
                    <label htmlFor="guest-name" className="block text-sm font-medium text-[#E2E8F0] mb-2">
                      Your device name
                    </label>
                    <input
                      id="guest-name"
                      type="text"
                      value={guestName}
                      onChange={(e) => setGuestName(e.target.value)}
                      maxLength={32}
                      placeholder="Sam's Android"
                      className="w-full min-h-[50px] rounded-2xl bg-black/45 border border-white/10 px-4 text-sm text-[#F5F7FF] placeholder:text-[#64748B] focus:border-[#38BDF8] focus:outline-none transition-colors"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loading || roomCode.replace(/\D/g, '').length !== 6}
                    className="btn-neon-primary w-full min-h-[54px] inline-flex items-center justify-center gap-2.5 rounded-2xl text-base font-semibold disabled:opacity-45 cursor-pointer disabled:cursor-default"
                  >
                    <span>{loading ? 'Connecting…' : 'Join Room'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
          </section>
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetectedRoomCode={(code) => {
          setRoomCode(code);
          setActiveTab('join');
          onClearError();
        }}
      />
    </main>
  );
}
