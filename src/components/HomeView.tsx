import { useState, type FormEvent } from 'react';
import { ArrowRight, Radio, Users } from 'lucide-react';

interface HomeViewProps {
  initialRoomCode: string;
  loading: boolean;
  error: string | null;
  onCreateRoom: (hostName: string) => void;
  onJoinRoom: (roomCode: string, displayName: string) => void;
  onClearError: () => void;
}

export function HomeView({
  initialRoomCode,
  loading,
  error,
  onCreateRoom,
  onJoinRoom,
  onClearError,
}: HomeViewProps) {
  const [hostName, setHostName] = useState('Host');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [guestName, setGuestName] = useState('');
  const [activeTab, setActiveTab] = useState<'create' | 'join'>(
    initialRoomCode ? 'join' : 'create'
  );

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
    <main className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 sm:py-14 lg:py-20">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        {/* Left editorial pitch */}
        <section className="lg:col-span-6 space-y-6">
          <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-[#F1F3F5] leading-[1.08]">
            Turn everyone&apos;s phone into one shared speaker.
          </h1>
          <p className="text-base text-[#98A2B3] leading-relaxed max-w-xl">
            Create a temporary room, share a 6-digit code or QR scan, and play the same MP3 or WAV
            track together using Web Audio future scheduling and NTP-style clock alignment. No app
            install or account needed.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-4 border-t border-[#232830]">
            <div>
              <p className="font-mono text-sm font-semibold text-[#F1F3F5]">NTP offset sync</p>
              <p className="text-xs text-[#98A2B3] mt-1 leading-relaxed">
                Burst WebSocket measurements estimate clock offset without trusting wall time.
              </p>
            </div>
            <div>
              <p className="font-mono text-sm font-semibold text-[#F1F3F5]">Future scheduling</p>
              <p className="text-xs text-[#98A2B3] mt-1 leading-relaxed">
                Phones decode tracks first, then start at the exact same scheduled AudioContext instant.
              </p>
            </div>
            <div>
              <p className="font-mono text-sm font-semibold text-[#F1F3F5]">Honest calibration</p>
              <p className="text-xs text-[#98A2B3] mt-1 leading-relaxed">
                Per-device delay slider compensates for phone speaker and DSP differences.
              </p>
            </div>
          </div>

          <p className="text-xs text-[#667085] leading-relaxed max-w-lg">
            Browser audio sync targets tight alignment (under 50 ms on good local Wi-Fi with active
            screens), though hardware buffering, Bluetooth, and mobile background limits prevent
            universal guarantees.
          </p>
        </section>

        {/* Right action card */}
        <section className="lg:col-span-6 w-full">
          <div className="rounded-2xl bg-[#12151A] border border-[#232830] p-5 sm:p-6">
            {/* Interactive segmented toggle */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#0B0D10]" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'create'}
                onClick={() => {
                  setActiveTab('create');
                  onClearError();
                }}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'create'
                    ? 'bg-[#181C23] text-[#F1F3F5]'
                    : 'text-[#98A2B3] hover:text-[#F1F3F5]'
                }`}
              >
                <Radio className="w-4 h-4" />
                <span>Create room</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'join'}
                onClick={() => {
                  setActiveTab('join');
                  onClearError();
                }}
                className={`min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'join'
                    ? 'bg-[#181C23] text-[#F1F3F5]'
                    : 'text-[#98A2B3] hover:text-[#F1F3F5]'
                }`}
              >
                <Users className="w-4 h-4" />
                <span>Join room</span>
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-xl bg-[#F05A5A]/12 border border-[#F05A5A]/40 px-4 py-3 text-sm text-[#FCA5A5]"
              >
                {error}
              </div>
            )}

            {activeTab === 'create' ? (
              <form onSubmit={handleCreateSubmit} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="host-name" className="block text-sm font-medium text-[#F1F3F5] mb-1.5">
                    Your name
                  </label>
                  <input
                    id="host-name"
                    type="text"
                    value={hostName}
                    onChange={(e) => setHostName(e.target.value)}
                    maxLength={32}
                    placeholder="Alex"
                    className="w-full min-h-[48px] rounded-xl bg-[#0B0D10] border border-[#232830] px-4 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#FF6B35] focus:outline-none"
                  />
                </div>

                <p className="text-xs text-[#98A2B3] leading-relaxed">
                  You will receive a unique 6-digit code, a QR code for friends, and a private host
                  session token kept only in memory.
                </p>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#FF6B35] text-[#0B0D10] text-base font-semibold hover:bg-[#FF8052] active:scale-[0.99] disabled:opacity-50 transition-all cursor-pointer"
                >
                  <span>{loading ? 'Creating room…' : 'Create music room'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinSubmit} className="mt-5 space-y-4">
                <div>
                  <label htmlFor="join-code" className="block text-sm font-medium text-[#F1F3F5] mb-1.5">
                    6-digit room code
                  </label>
                  <input
                    id="join-code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full min-h-[52px] rounded-xl bg-[#0B0D10] border border-[#232830] px-4 font-mono text-2xl tracking-[0.22em] text-center text-[#F1F3F5] placeholder:text-[#4B5563] focus:border-[#FF6B35] focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="guest-name" className="block text-sm font-medium text-[#F1F3F5] mb-1.5">
                    Your device or display name
                  </label>
                  <input
                    id="guest-name"
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    maxLength={32}
                    placeholder="Sam's iPhone"
                    className="w-full min-h-[48px] rounded-xl bg-[#0B0D10] border border-[#232830] px-4 text-sm text-[#F1F3F5] placeholder:text-[#667085] focus:border-[#FF6B35] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading || roomCode.replace(/\D/g, '').length !== 6}
                  className="w-full min-h-[52px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#FF6B35] text-[#0B0D10] text-base font-semibold hover:bg-[#FF8052] active:scale-[0.99] disabled:opacity-45 transition-all cursor-pointer disabled:cursor-default"
                >
                  <span>{loading ? 'Joining room…' : 'Join room'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
