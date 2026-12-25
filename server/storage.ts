import fs from 'fs';
import path from 'path';

const BASE_TMP_DIR = path.resolve(process.cwd(), 'tmp', 'rooms');

function assertSafeSegment(segment: string): void {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(segment)) {
    throw new Error(`Unsafe storage path segment rejected: ${segment}`);
  }
}

export class TempAudioStorage {
  private readonly rootDir: string;

  constructor(rootDir: string = BASE_TMP_DIR) {
    this.rootDir = path.resolve(rootDir);
  }

  /** Creates base tmp directory and clears any orphaned room folders from prior crashes/restarts. */
  initAndCleanupOrphans(): void {
    fs.mkdirSync(this.rootDir, { recursive: true });
    const entries = fs.readdirSync(this.rootDir, { withFileTypes: true });
    for (const entry of entries) {
      const target = path.resolve(this.rootDir, entry.name);
      if (target.startsWith(this.rootDir + path.sep)) {
        fs.rmSync(target, { recursive: true, force: true });
      }
    }
  }

  getRoomDir(roomCode: string): string {
    assertSafeSegment(roomCode);
    const dir = path.resolve(this.rootDir, roomCode);
    if (!dir.startsWith(this.rootDir + path.sep)) {
      throw new Error('Room storage path escaped base directory');
    }
    return dir;
  }

  ensureRoomDir(roomCode: string): string {
    const dir = this.getRoomDir(roomCode);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  getTrackFilePath(roomCode: string, trackId: string, format: 'mp3' | 'wav'): string {
    assertSafeSegment(trackId);
    const roomDir = this.getRoomDir(roomCode);
    const filePath = path.resolve(roomDir, `${trackId}.${format}`);
    if (!filePath.startsWith(roomDir + path.sep)) {
      throw new Error('Track storage path escaped room directory');
    }
    return filePath;
  }

  async writeTrackBuffer(
    roomCode: string,
    trackId: string,
    format: 'mp3' | 'wav',
    buffer: Buffer
  ): Promise<string> {
    this.ensureRoomDir(roomCode);
    const filePath = this.getTrackFilePath(roomCode, trackId, format);
    await fs.promises.writeFile(filePath, buffer);
    return filePath;
  }

  async readFileHeader(filePath: string, bytes = 32): Promise<Buffer> {
    const resolved = path.resolve(filePath);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      throw new Error('File path outside temp storage');
    }
    const fh = await fs.promises.open(resolved, 'r');
    try {
      const buf = Buffer.alloc(bytes);
      const { bytesRead } = await fh.read(buf, 0, bytes, 0);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  async moveIntoRoom(
    tempUploadPath: string,
    roomCode: string,
    trackId: string,
    format: 'mp3' | 'wav'
  ): Promise<string> {
    this.ensureRoomDir(roomCode);
    const dest = this.getTrackFilePath(roomCode, trackId, format);
    try {
      await fs.promises.rename(tempUploadPath, dest);
    } catch {
      // Cross-device fallback
      await fs.promises.copyFile(tempUploadPath, dest);
      await fs.promises.unlink(tempUploadPath).catch(() => {});
    }
    return dest;
  }

  getTrackArtworkPath(roomCode: string, trackId: string): string {
    assertSafeSegment(trackId);
    const roomDir = this.getRoomDir(roomCode);
    const filePath = path.resolve(roomDir, `${trackId}.art`);
    if (!filePath.startsWith(roomDir + path.sep)) {
      throw new Error('Artwork storage path escaped room directory');
    }
    return filePath;
  }

  async writeTrackArtwork(roomCode: string, trackId: string, buffer: Buffer): Promise<string> {
    this.ensureRoomDir(roomCode);
    const filePath = this.getTrackArtworkPath(roomCode, trackId);
    await fs.promises.writeFile(filePath, buffer);
    return filePath;
  }

  async deleteFile(filePath: string): Promise<void> {
    try {
      await fs.promises.unlink(filePath);
    } catch {
      // Already deleted
    }
  }

  async deleteTrack(roomCode: string, trackId: string, format: 'mp3' | 'wav'): Promise<void> {
    const filePath = this.getTrackFilePath(roomCode, trackId, format);
    const artPath = this.getTrackArtworkPath(roomCode, trackId);
    await Promise.all([this.deleteFile(filePath), this.deleteFile(artPath)]);
  }

  async deleteRoom(roomCode: string): Promise<void> {
    const dir = this.getRoomDir(roomCode);
    try {
      await fs.promises.rm(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failures for already-removed dirs
    }
  }

  getUploadStagingDir(): string {
    const staging = path.resolve(this.rootDir, '_staging');
    fs.mkdirSync(staging, { recursive: true });
    return staging;
  }
}
