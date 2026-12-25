import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  MAX_FILE_SIZE_BYTES,
  MAX_TRACK_DURATION_SEC,
  addSpotifyTrackSchema,
  addYoutubeTrackSchema,
  clientWsMessageSchema,
  createDemoTrackSchema,
  createRoomRequestSchema,
  joinRoomRequestSchema,
  roomCodeSchema,
  type ServerWsMessage,
  type TrackMeta,
} from './shared/protocol';
import { buildYoutubeWatchUrl, extractYoutubeVideoId } from './shared/youtube';
import {
  buildSpotifyUrl,
  isShortenedSpotifyLink,
  parseSpotifyUrl,
  sanitizeExternalThumbnailUrl,
} from './shared/spotify';
import { RoomManager, serverNowMs } from './server/roomManager';
import { parseMp3FileMetadata } from './server/metadata';
import { TempAudioStorage } from './server/storage';
import {
  SlidingWindowRateLimiter,
  generateDemoWavBuffer,
  parseWavDurationSec,
  sanitizeOriginalFilename,
  validateAudioFile,
} from './server/validation';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Initialize temporary disk storage and remove any orphaned files from prior restarts
const storage = new TempAudioStorage();
storage.initAndCleanupOrphans();

const roomManager = new RoomManager(storage);
roomManager.startSweepLoop(30_000);

// Rate limiters (room code guessing & room creation protection)
const joinRateLimiter = new SlidingWindowRateLimiter(20, 60_000);
const createRateLimiter = new SlidingWindowRateLimiter(12, 60_000);
const pruneInterval = setInterval(() => {
  joinRateLimiter.prune();
  createRateLimiter.prune();
}, 60_000);
pruneInterval.unref?.();

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.length > 0) {
    return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function getBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : undefined;
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '256kb' }));

// Configure Multer disk staging for bounded uploads (no large files buffered in RAM)
const uploadStagingDir = storage.getUploadStagingDir();
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, uploadStagingDir);
    },
    filename: (_req, _file, cb) => {
      cb(null, `up_${crypto.randomBytes(12).toString('hex')}.bin`);
    },
  }),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

// ---------------------------------------------------------------------------
// HTTP REST API
// ---------------------------------------------------------------------------

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    rooms: roomManager.getRoomCount(),
    serverNowMs: serverNowMs(),
  });
});

/** Create a new music room (returns separate secret hostToken — roomCode is NOT a credential). */
app.post('/api/rooms', (req, res) => {
  const ip = getClientIp(req);
  if (!createRateLimiter.allow(ip)) {
    res.status(429).json({ error: 'Too many room creation attempts. Please wait a minute.' });
    return;
  }
  const parsed = createRoomRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid request' });
    return;
  }
  const created = roomManager.createRoom(parsed.data.hostName);
  res.status(201).json({
    roomCode: created.roomCode,
    hostToken: created.hostToken,
    participantId: created.participantId,
    snapshot: created.snapshot,
  });
});

/** Join an existing room by 6-digit code (or reconnect with an existing participant sessionToken). */
app.post('/api/rooms/join', (req, res) => {
  const ip = getClientIp(req);
  if (!joinRateLimiter.allow(ip)) {
    res.status(429).json({ error: 'Too many join attempts. Please wait a minute and try again.' });
    return;
  }
  const parsed = joinRoomRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid join details' });
    return;
  }

  const result = roomManager.joinRoom(
    parsed.data.roomCode,
    parsed.data.name,
    parsed.data.sessionToken
  );
  if ('error' in result) {
    res.status(result.status).json({ error: result.error });
    return;
  }

  res.status(200).json(result);
});

/** Upload an MP3 or WAV audio track into a room (host token required). */
app.post(
  '/api/rooms/:code/tracks',
  (req, res, next) => {
    const codeResult = roomCodeSchema.safeParse(req.params.code);
    if (!codeResult.success) {
      res.status(400).json({ error: 'Invalid room code.' });
      return;
    }
    const token = getBearerToken(req);
    const auth = roomManager.authenticateHttpToken(codeResult.data, token, true);
    if (!auth) {
      res.status(403).json({ error: 'Host authorization required to upload tracks.' });
      return;
    }
    next();
  },
  (req, res, next) => {
    upload.single('audio')(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          res.status(413).json({
            error: `File exceeds the ${Math.round(MAX_FILE_SIZE_BYTES / (1024 * 1024))} MB upload limit.`,
          });
          return;
        }
        res.status(400).json({ error: err.message });
        return;
      }
      if (err) {
        next(err);
        return;
      }
      next();
    });
  },
  async (req, res) => {
    const roomCode = req.params.code;
    const token = getBearerToken(req);
    const auth = roomManager.authenticateHttpToken(roomCode, token, true);
    const file = req.file;

    if (!file) {
      res.status(400).json({ error: 'No audio file uploaded.' });
      return;
    }

    if (!auth) {
      await storage.deleteFile(file.path);
      res.status(403).json({ error: 'Room closed or unauthorized.' });
      return;
    }

    try {
      const header = await storage.readFileHeader(file.path, 32);
      const validation = validateAudioFile(header, file.originalname, file.mimetype);
      if (!validation.valid || !validation.format || !validation.mimeType) {
        await storage.deleteFile(file.path);
        res.status(400).json({ error: validation.error || 'Unsupported audio file.' });
        return;
      }

      let durationSec: number | null = null;
      if (validation.format === 'wav') {
        const raw = await fs.promises.readFile(file.path);
        durationSec = parseWavDurationSec(raw);
        if (durationSec !== null && durationSec > MAX_TRACK_DURATION_SEC) {
          await storage.deleteFile(file.path);
          res.status(400).json({
            error: `Track exceeds the ${Math.round(MAX_TRACK_DURATION_SEC / 60)}-minute duration limit.`,
          });
          return;
        }
      } else if (typeof req.body?.durationSec === 'string') {
        const clientDur = Number(req.body.durationSec);
        if (Number.isFinite(clientDur) && clientDur > 0) {
          if (clientDur > MAX_TRACK_DURATION_SEC) {
            await storage.deleteFile(file.path);
            res.status(400).json({
              error: `Track exceeds the ${Math.round(MAX_TRACK_DURATION_SEC / 60)}-minute duration limit.`,
            });
            return;
          }
          durationSec = Math.round(clientDur * 100) / 100;
        }
      }

      const trackId = `trk_${crypto.randomBytes(6).toString('hex')}`;
      const { safeName, title: fallbackTitle } = sanitizeOriginalFilename(file.originalname);
      await storage.moveIntoRoom(file.path, roomCode, trackId, validation.format);

      let displayTitle = fallbackTitle;
      let artist: string | null = null;
      let hasArtwork = false;
      let artworkMimeType: string | null = null;

      if (validation.format === 'mp3') {
        const storedPath = storage.getTrackFilePath(roomCode, trackId, 'mp3');
        const id3 = await parseMp3FileMetadata(storedPath);
        if (id3.title) displayTitle = id3.title;
        if (id3.artist) artist = id3.artist;
        if (id3.artwork) {
          await storage.writeTrackArtwork(roomCode, trackId, id3.artwork.data);
          hasArtwork = true;
          artworkMimeType = id3.artwork.mimeType;
        }
      }

      const meta: TrackMeta = {
        id: trackId,
        title: displayTitle,
        artist,
        hasArtwork,
        artworkMimeType,
        originalName: safeName,
        mimeType: validation.mimeType,
        format: validation.format,
        sizeBytes: file.size,
        durationSec,
        uploadedAtServerMs: serverNowMs(),
      };

      const autoPlay = req.body?.autoPlay === 'true';
      const added = await roomManager.addTrack(auth.room, meta, { autoPlay });
      if ('error' in added) {
        await storage.deleteTrack(roomCode, trackId, validation.format);
        res.status(added.status).json({ error: added.error });
        return;
      }

      res.status(201).json({ track: meta, autoPlayed: added.autoPlayed });
    } catch {
      await storage.deleteFile(file.path);
      res.status(500).json({ error: 'Failed to process uploaded audio file.' });
    }
  }
);

/** Add a real synthesized WAV track so groups can test multi-phone sync immediately. */
app.post('/api/rooms/:code/tracks/demo', async (req, res) => {
  const codeResult = roomCodeSchema.safeParse(req.params.code);
  if (!codeResult.success) {
    res.status(400).json({ error: 'Invalid room code.' });
    return;
  }
  const auth = roomManager.authenticateHttpToken(codeResult.data, getBearerToken(req), true);
  if (!auth) {
    res.status(403).json({ error: 'Host authorization required.' });
    return;
  }
  const parsed = createDemoTrackSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid demo preset.' });
    return;
  }

  const demo = generateDemoWavBuffer(parsed.data.preset);
  const trackId = `trk_${crypto.randomBytes(6).toString('hex')}`;
  await storage.writeTrackBuffer(codeResult.data, trackId, 'wav', demo.buffer);

  const meta: TrackMeta = {
    id: trackId,
    title: demo.title,
    originalName: `${parsed.data.preset}-demo.wav`,
    mimeType: 'audio/wav',
    format: 'wav',
    sizeBytes: demo.buffer.length,
    durationSec: demo.durationSec,
    uploadedAtServerMs: serverNowMs(),
  };

  const added = await roomManager.addTrack(auth.room, meta);
  if ('error' in added) {
    await storage.deleteTrack(codeResult.data, trackId, 'wav');
    res.status(added.status).json({ error: added.error });
    return;
  }

  res.status(201).json({ track: meta });
});

/** Add a YouTube link for synchronized iframe playback across connected devices (host token required). */
app.post('/api/rooms/:code/tracks/youtube', async (req, res) => {
  const codeResult = roomCodeSchema.safeParse(req.params.code);
  if (!codeResult.success) {
    res.status(400).json({ error: 'Invalid room code.' });
    return;
  }
  const auth = roomManager.authenticateHttpToken(codeResult.data, getBearerToken(req), true);
  if (!auth) {
    res.status(403).json({ error: 'Host authorization required.' });
    return;
  }
  const parsed = addYoutubeTrackSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid YouTube link.' });
    return;
  }

  const videoId = extractYoutubeVideoId(parsed.data.url);
  if (!videoId) {
    res.status(400).json({
      error: 'Please paste a valid YouTube or YouTube Music video link.',
    });
    return;
  }

  // Construct strictly fixed allowlisted oEmbed URL using only the validated 11-char videoId
  let resolvedTitle = parsed.data.title?.trim() || '';
  let resolvedArtist: string | null = null;
  let resolvedThumb: string | null = null;
  if (!resolvedTitle || !resolvedThumb) {
    try {
      const watchUrl = buildYoutubeWatchUrl(videoId);
      const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      try {
        const oembedRes = await fetch(oembedUrl, { signal: controller.signal });
        if (oembedRes.ok) {
          const data = (await oembedRes.json()) as {
            title?: unknown;
            author_name?: unknown;
            thumbnail_url?: unknown;
          };
          if (!resolvedTitle && typeof data.title === 'string' && data.title.trim()) {
            resolvedTitle = data.title.trim().slice(0, 80);
          }
          if (typeof data.author_name === 'string' && data.author_name.trim()) {
            resolvedArtist = data.author_name.trim().slice(0, 64);
          }
          resolvedThumb = sanitizeExternalThumbnailUrl(data.thumbnail_url);
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Fallback cleanly when oEmbed is unavailable
    }
  }

  const trackId = `yt_${crypto.randomBytes(6).toString('hex')}`;
  const meta: TrackMeta = {
    id: trackId,
    title: resolvedTitle || `YouTube Video (${videoId})`,
    artist: resolvedArtist,
    thumbnailUrl: resolvedThumb,
    originalName: `youtube:${videoId}`,
    mimeType: 'video/youtube',
    format: 'youtube',
    youtubeVideoId: videoId,
    sizeBytes: 0,
    durationSec: null,
    uploadedAtServerMs: serverNowMs(),
  };

  const added = await roomManager.addTrack(auth.room, meta, {
    autoPlay: parsed.data.autoPlay,
  });
  if ('error' in added) {
    res.status(added.status).json({ error: added.error });
    return;
  }

  res.status(201).json({ track: meta, autoPlayed: added.autoPlayed });
});

/** Add a Spotify track, album, or playlist via official Spotify Embed metadata (host token required). */
app.post('/api/rooms/:code/tracks/spotify', async (req, res) => {
  const codeResult = roomCodeSchema.safeParse(req.params.code);
  if (!codeResult.success) {
    res.status(400).json({ error: 'Invalid room code.' });
    return;
  }
  const auth = roomManager.authenticateHttpToken(codeResult.data, getBearerToken(req), true);
  if (!auth) {
    res.status(403).json({ error: 'Host authorization required.' });
    return;
  }
  const parsed = addSpotifyTrackSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Invalid Spotify link.',
    });
    return;
  }

  if (isShortenedSpotifyLink(parsed.data.url)) {
    res.status(400).json({
      error:
        'Short spotify.link URLs are not supported. Open the link in Spotify and copy the full open.spotify.com URL.',
    });
    return;
  }

  const spotify = parseSpotifyUrl(parsed.data.url);
  if (!spotify) {
    res.status(400).json({
      error: 'Please paste a valid open.spotify.com track, album, or playlist link.',
    });
    return;
  }

  // Strictly canonical URL built from allowlisted type + validated 22-char base62 ID
  const canonicalUrl = buildSpotifyUrl(spotify.type, spotify.id);
  let resolvedTitle = parsed.data.title?.trim() || '';
  let resolvedThumb: string | null = null;
  let oembedFound = false;

  try {
    const oembedUrl = `https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);
    try {
      const oembedRes = await fetch(oembedUrl, { signal: controller.signal });
      if (oembedRes.ok) {
        oembedFound = true;
        const data = (await oembedRes.json()) as {
          title?: unknown;
          thumbnail_url?: unknown;
        };
        if (!resolvedTitle && typeof data.title === 'string' && data.title.trim()) {
          resolvedTitle = data.title.trim().slice(0, 80);
        }
        resolvedThumb = sanitizeExternalThumbnailUrl(data.thumbnail_url);
      } else if (oembedRes.status === 404) {
        res.status(404).json({
          error: 'Spotify could not find that track, album, or playlist (it may be private or removed).',
        });
        return;
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    // Allow graceful fallback when Spotify oEmbed is temporarily unreachable
  }

  const typeLabel =
    spotify.type === 'track' ? 'Track' : spotify.type === 'album' ? 'Album' : 'Playlist';
  const trackId = `sp_${crypto.randomBytes(6).toString('hex')}`;
  const meta: TrackMeta = {
    id: trackId,
    title: resolvedTitle || `Spotify ${typeLabel} (${spotify.id.slice(0, 6)})`,
    artist: oembedFound ? `Spotify ${typeLabel}` : `Spotify ${typeLabel} · Embed`,
    thumbnailUrl: resolvedThumb,
    originalName: `spotify:${spotify.type}:${spotify.id}`,
    mimeType: 'audio/spotify-embed',
    format: 'spotify',
    spotifyType: spotify.type,
    spotifyId: spotify.id,
    sizeBytes: 0,
    durationSec: null,
    uploadedAtServerMs: serverNowMs(),
  };

  const added = await roomManager.addTrack(auth.room, meta, {
    autoPlay: false,
    selectImmediately: parsed.data.selectImmediately,
  });
  if ('error' in added) {
    res.status(added.status).json({ error: added.error });
    return;
  }

  res.status(201).json({ track: meta, oembedResolved: oembedFound });
});

/** Download a room audio track (restricted to authorized room participants via Bearer token). */
app.get('/api/rooms/:code/tracks/:trackId/audio', async (req, res) => {
  const codeResult = roomCodeSchema.safeParse(req.params.code);
  if (!codeResult.success) {
    res.status(400).json({ error: 'Invalid room code.' });
    return;
  }
  const auth = roomManager.authenticateHttpToken(codeResult.data, getBearerToken(req), false);
  if (!auth) {
    res.status(403).json({ error: 'Authorized room session required to download audio.' });
    return;
  }

  const track = auth.room.playlist.find((t) => t.id === req.params.trackId);
  if (!track || (track.format !== 'mp3' && track.format !== 'wav')) {
    res.status(404).json({ error: 'Downloadable audio track not found in room playlist.' });
    return;
  }

  const filePath = storage.getTrackFilePath(codeResult.data, track.id, track.format);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: 'Audio file is no longer available.' });
    return;
  }

  const stat = await fs.promises.stat(filePath);
  const totalSize = stat.size;
  res.setHeader('Content-Type', track.mimeType);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', `inline; filename="${track.id}.${track.format}"`);

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(totalSize - 1, Number(match[2])) : totalSize - 1;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= end && start < totalSize) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        const partial = fs.createReadStream(filePath, { start, end });
        partial.on('error', () => {
          if (!res.headersSent) res.status(500).end();
        });
        partial.pipe(res);
        return;
      }
      res.status(416);
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }
  }

  res.setHeader('Content-Length', String(totalSize));
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  stream.pipe(res);
});

/** Serve embedded album artwork extracted from uploaded MP3 (authenticated participant access). */
app.get('/api/rooms/:code/tracks/:trackId/artwork', async (req, res) => {
  const codeResult = roomCodeSchema.safeParse(req.params.code);
  if (!codeResult.success) {
    res.status(400).json({ error: 'Invalid room code.' });
    return;
  }
  const auth = roomManager.authenticateHttpToken(codeResult.data, getBearerToken(req), false);
  if (!auth) {
    res.status(403).json({ error: 'Authorized room session required.' });
    return;
  }
  const track = auth.room.playlist.find((t) => t.id === req.params.trackId);
  if (!track || !track.hasArtwork || !track.artworkMimeType) {
    res.status(404).json({ error: 'Artwork not available.' });
    return;
  }
  const artPath = storage.getTrackArtworkPath(codeResult.data, track.id);
  if (!fs.existsSync(artPath)) {
    res.status(404).json({ error: 'Artwork file not found.' });
    return;
  }
  const stat = await fs.promises.stat(artPath);
  res.setHeader('Content-Type', track.artworkMimeType);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', 'private, max-age=3600');
  const stream = fs.createReadStream(artPath);
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
  });
  stream.pipe(res);
});

/** Close a room and delete all temporary audio files immediately (host token required). */
app.delete('/api/rooms/:code', async (req, res) => {
  const codeResult = roomCodeSchema.safeParse(req.params.code);
  if (!codeResult.success) {
    res.status(400).json({ error: 'Invalid room code.' });
    return;
  }
  const auth = roomManager.authenticateHttpToken(codeResult.data, getBearerToken(req), true);
  if (!auth) {
    res.status(403).json({ error: 'Host authorization required to close the room.' });
    return;
  }
  await roomManager.closeRoom(codeResult.data, 'host_closed');
  res.status(200).json({ closed: true });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

// Error handler (keeps stack traces off responses)
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[server error]', err.message);
  if (!res.headersSent) {
    res.status(500).json({ error: 'Unexpected server error.' });
  }
});

// ---------------------------------------------------------------------------
// Frontend (Vite middleware in dev, static dist/ in production)
// ---------------------------------------------------------------------------

async function start(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);

  // Attach typed WebSocket server on the same HTTP server/port
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

  wss.on('connection', (ws: WebSocket) => {
    let authedRoomCode: string | null = null;
    let authedParticipantId: string | null = null;
    let isHost = false;

    const sendError = (code: string, message: string): void => {
      const msg: ServerWsMessage = { type: 'error', code, message };
      if (ws.readyState === 1) ws.send(JSON.stringify(msg));
    };

    const authTimeout = setTimeout(() => {
      if (!authedParticipantId) {
        sendError('AUTH_TIMEOUT', 'Authentication handshake timed out.');
        ws.close(4000, 'Auth timeout');
      }
    }, 10_000);

    ws.on('message', async (raw) => {
      const t1 = serverNowMs(); // Timestamp as soon as message hits the server

      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        sendError('INVALID_JSON', 'Malformed WebSocket message.');
        return;
      }

      const parsed = clientWsMessageSchema.safeParse(json);
      if (!parsed.success) {
        sendError('INVALID_EVENT', parsed.error.issues[0]?.message || 'Invalid event payload.');
        return;
      }

      const msg = parsed.data;

      if (msg.type === 'auth:hello') {
        clearTimeout(authTimeout);
        const attached = roomManager.attachWebSocket(msg.roomCode, msg.token, msg.role, ws);
        if (!attached) {
          sendError('UNAUTHORIZED', 'Invalid room code or session token.');
          ws.close(4003, 'Unauthorized');
          return;
        }
        authedRoomCode = attached.room.roomCode;
        authedParticipantId = attached.participant.id;
        isHost = attached.participant.isHost;
        return;
      }

      if (!authedRoomCode || !authedParticipantId) {
        sendError('UNAUTHENTICATED', 'Send auth:hello before other events.');
        return;
      }

      // Fast-path NTP pong with tight t1/t2 stamping
      if (msg.type === 'sync:ping') {
        const pong: ServerWsMessage = {
          type: 'sync:pong',
          seq: msg.seq,
          t0: msg.t0,
          t1,
          t2: serverNowMs(),
        };
        if (ws.readyState === 1) ws.send(JSON.stringify(pong));
        return;
      }

      const activeCtx = roomManager.getRoomAndParticipant(authedRoomCode, authedParticipantId);
      if (!activeCtx) {
        sendError('ROOM_GONE', 'Room is no longer active.');
        ws.close(1000, 'Room gone');
        return;
      }
      const { room, participant } = activeCtx;

      if (msg.type === 'participant:status') {
        roomManager.updateParticipantStatus(room, participant, msg);
        return;
      }

      // Every host-only command is strictly validated server-side
      if (!isHost) {
        sendError('FORBIDDEN', 'Only the host can perform this action.');
        return;
      }

      switch (msg.type) {
        case 'host:select_track':
          if (!roomManager.selectTrack(room, msg.trackId)) {
            sendError('NOT_FOUND', 'Track not found.');
          }
          break;
        case 'host:remove_track':
          await roomManager.removeTrack(room, msg.trackId);
          break;
        case 'host:move_track':
          roomManager.moveTrack(room, msg.trackId, msg.direction);
          break;
        case 'host:play':
          if (!roomManager.schedulePlay(room, msg.trackId, msg.offsetSec)) {
            sendError('EMPTY_PLAYLIST', 'Add an audio track before starting playback.');
          }
          break;
        case 'host:pause':
          roomManager.pausePlayback(room, msg.offsetSec);
          break;
        case 'host:resume':
          roomManager.resumePlayback(room);
          break;
        case 'host:seek':
          roomManager.seekPlayback(room, msg.offsetSec);
          break;
        case 'host:next':
          roomManager.stepTrack(room, 1);
          break;
        case 'host:prev':
          roomManager.stepTrack(room, -1);
          break;
        case 'host:schedule_beep':
          roomManager.scheduleBeep(room, msg.leadMs);
          break;
        case 'host:close_room':
          await roomManager.closeRoom(room.roomCode, 'host_closed');
          break;
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (authedRoomCode && authedParticipantId) {
        roomManager.detachWebSocket(authedRoomCode, authedParticipantId, ws);
      }
    });

    ws.on('error', () => {
      clearTimeout(authTimeout);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`PulseSync server listening on http://localhost:${PORT} (mode: ${isProduction ? 'prod' : 'dev'})`);
  });

  const shutdown = () => {
    roomManager.stopSweepLoop();
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  console.error('Failed to start PulseSync server:', err);
  process.exit(1);
});
