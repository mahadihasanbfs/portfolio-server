// Makes a small poster for a photo or video, for chats where WhatsApp sent none.
const os = require("os");
const path = require("path");
const fs = require("fs/promises");
const { execFile } = require("child_process");
const sharp = require("sharp");

const SIZE = 480;
const shrink = async (buffer) => (await sharp(buffer, { limitInputPixels: 50e6 }).rotate().resize(SIZE, SIZE, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 70 }).toBuffer()).toString("base64");

// First frame of a video. Needs ffmpeg on the server. The file is from a stranger, so ffmpeg is held to
// the MP4/MOV/3GP reader and local files only (no playlists that fetch other addresses).
const frame = async (buffer) => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wa-thumb-"));
      try {
            const input = path.join(dir, "in"), output = path.join(dir, "out.jpg");
            await fs.writeFile(input, buffer);
            await new Promise((resolve, reject) => execFile(
                  process.env.FFMPEG_PATH || "ffmpeg",
                  ["-nostdin", "-v", "error", "-protocol_whitelist", "file", "-f", "mov", "-i", input, "-frames:v", "1", "-q:v", "4", output],
                  { timeout: 20000 },
                  (e) => (e ? reject(e) : resolve())
            ));
            return await shrink(await fs.readFile(output));
      } finally {
            await fs.rm(dir, { recursive: true, force: true });
      }
};

// A browser recording (WebM or MP4) -> a WhatsApp voice note: Ogg/Opus, plus its length and loudness bars.
const ffmpeg = (args) => new Promise((resolve, reject) => execFile(process.env.FFMPEG_PATH || "ffmpeg", ["-nostdin", "-v", "error", ...args], { timeout: 60000 }, (e) => (e ? reject(e) : resolve())));

const voice = async (buffer, mimetype) => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), "wa-voice-"));
      try {
            const input = path.join(dir, "in"), ogg = path.join(dir, "out.ogg"), pcm = path.join(dir, "out.pcm");
            await fs.writeFile(input, buffer);
            // Only the two containers browsers record, read from the local file only.
            const read = ["-protocol_whitelist", "file", "-f", /mp4/.test(mimetype) ? "mov" : "matroska", "-i", input, "-vn", "-t", "300", "-ac", "1"];
            await ffmpeg([...read, "-c:a", "libopus", "-b:a", "32k", "-ar", "48000", ogg]);
            await ffmpeg([...read, "-ar", "8000", "-f", "s16le", pcm]);
            const raw = await fs.readFile(pcm);
            const samples = Math.floor(raw.length / 2), step = Math.max(1, Math.floor(samples / 64));
            const levels = Array.from({ length: 64 }, (_, i) => {
                  let sum = 0;
                  for (let j = i * step; j < Math.min(samples, (i + 1) * step); j++) sum += Math.abs(raw.readInt16LE(j * 2));
                  return sum / step;
            });
            const peak = Math.max(...levels, 1);
            return { audio: await fs.readFile(ogg), seconds: Math.max(1, Math.round(samples / 8000)), waveform: Uint8Array.from(levels, (l) => Math.round((l / peak) * 100)) };
      } finally {
            await fs.rm(dir, { recursive: true, force: true });
      }
};

const make = (type, buffer) => (type === "video" ? frame(buffer) : shrink(buffer));

module.exports = { make, voice };
