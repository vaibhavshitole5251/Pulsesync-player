/**
 * Architectural boundary for future native Android system audio capture.
 *
 * Standard web browsers (Chrome / Safari / Firefox) CANNOT capture audio playing
 * inside other Android apps (Spotify, YouTube, Apple Music, etc.) due to OS
 * sandboxing, DRM protection, and privacy rules.
 *
 * When PulseSync is wrapped in a native Android companion app (Kotlin/Java) in a
 * future phase, that native shell can inject an implementation of
 * `NativeAudioCaptureAdapter` backed by Android 10+'s `AudioPlaybackCapture` API
 * (with explicit user `MediaProjection` consent and respecting each source app's
 * `ALLOW_CAPTURE_BY_ALL` / DRM flags).
 *
 * Web builds intentionally report `unsupported_web` and NEVER render a fake
 * "Capture Device Audio" button.
 */

export type NativeCaptureStatus =
  | 'unsupported_web'
  | 'requires_permission'
  | 'idle'
  | 'capturing'
  | 'blocked_by_app_policy'
  | 'error';

export interface NativeCaptureCapability {
  supported: boolean;
  platform: 'web' | 'android-native';
  apiName: 'none' | 'Android.AudioPlaybackCapture';
  reason: string;
}

export interface NativeAudioCaptureAdapter {
  getCapability(): NativeCaptureCapability;
  getStatus(): NativeCaptureStatus;
  /** Requests MediaProjection consent from the user and begins PCM/Opus capture. */
  startCapture(): Promise<{ ok: boolean; status: NativeCaptureStatus; message?: string }>;
  stopCapture(): Promise<void>;
}

export function getWebCaptureCapability(): NativeCaptureCapability {
  return {
    supported: false,
    platform: 'web',
    apiName: 'none',
    reason:
      'Browsers cannot intercept audio from other apps due to Android/iOS sandboxing and DRM. System audio capture requires a future native Android companion module using AudioPlaybackCapture + MediaProjection consent.',
  };
}
