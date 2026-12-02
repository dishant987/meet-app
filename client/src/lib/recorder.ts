import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { ApiError, meetingsApi } from "@/lib/api";

export type RecorderState =
  | { phase: "idle" }
  | { phase: "recording"; startedAt: number }
  | { phase: "uploading"; progress: number }
  | { phase: "done" }
  | { phase: "saved-locally" };

// Lives outside React so an upload keeps going after the call screen closes (leave / end meeting).
let state: RecorderState = { phase: "idle" };
const listeners = new Set<() => void>();
function set(next: RecorderState) {
  state = next;
  listeners.forEach((l) => l());
}
export function useRecorderState() {
  return useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );
}

let recorder: MediaRecorder | null = null;
let chunks: Blob[] = [];
// A small audio-only copy (opus, ~11 MB/hour) for "Improve with the recording": Whisper takes files up to 25 MB.
let audioRecorder: MediaRecorder | null = null;
let audioChunks: Blob[] = [];
let audioStopped: Promise<void> = Promise.resolve();
let cleanup: (() => void) | null = null;
let ctx: { roomCode: string; hostKey?: string; title: string; onStop?: () => void } | null = null;

export const canRecord = () =>
  typeof MediaRecorder !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";

/**
 * Cheapest format first, so recording doesn't slow the call down:
 * MP4/H.264 is usually encoded by the graphics chip (almost no CPU) and plays everywhere (iPhone too);
 * VP8 is light in software; VP9 is the heaviest, only as a last resort.
 */
function pickMimeType() {
  for (const t of [
    "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
    "video/mp4;codecs=avc1,mp4a",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm",
    "video/mp4",
  ])
    if (MediaRecorder.isTypeSupported(t)) return t;
  return "";
}

/**
 * Records this tab (everyone's video + audio) plus my own microphone, which the tab doesn't play back.
 * shortcut: the whole recording is kept in memory (~300–600 MB per hour); switch to chunked multipart
 * uploads if people record meetings longer than ~2 hours.
 */
export async function startRecording(opts: {
  roomCode: string;
  hostKey?: string;
  title: string;
  mic?: MediaStreamTrack;
  onStop?: () => void;
}) {
  if (state.phase === "recording" || state.phase === "uploading") return;
  const display = await navigator.mediaDevices.getDisplayMedia({
    // 720p at 24 fps (normal for meeting recordings): the tab at full screen size (often 4K on scaled screens) made both
    // the call and the recording stutter, because the computer was also encoding the camera for the call.
    video: { frameRate: { ideal: 24, max: 24 }, width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 } },
    audio: true,
    // Chrome/Edge: offer "this tab" first and keep the picker simple
    preferCurrentTab: true,
    selfBrowserSurface: "include",
    surfaceSwitching: "exclude",
  } as DisplayMediaStreamOptions);

  // Mix tab audio (other people) + my mic into one track.
  const audioCtx = new AudioContext();
  const out = audioCtx.createMediaStreamDestination();
  if (display.getAudioTracks().length) audioCtx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(out);
  if (opts.mic && opts.mic.readyState === "live") audioCtx.createMediaStreamSource(new MediaStream([opts.mic])).connect(out);

  const [screen] = display.getVideoTracks();
  if (screen) {
    screen.contentHint = "motion"; // keep it smooth (people moving) rather than pin-sharp
    // some browsers ignore the size we asked for; scaling down here keeps the encoder's work small
    await screen.applyConstraints({ width: { max: 1280 }, height: { max: 720 }, frameRate: { max: 24 } }).catch(() => {});
  }
  const stream = new MediaStream([...display.getVideoTracks(), ...out.stream.getAudioTracks()]);
  const mimeType = pickMimeType();
  recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_500_000 });
  chunks = [];
  ctx = { roomCode: opts.roomCode, hostKey: opts.hostKey, title: opts.title, onStop: opts.onStop };
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = () => void finish();
  // The browser's own "Stop sharing" bar also ends the recording.
  display.getVideoTracks()[0]?.addEventListener("ended", () => stopRecording());
  cleanup = () => {
    display.getTracks().forEach((t) => t.stop());
    void audioCtx.close();
  };
  const audioType = ["audio/webm;codecs=opus", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t));
  audioChunks = [];
  // only when the shared tab's sound is in it: the host's mic alone would leave everyone else out of the transcript
  audioRecorder = audioType && display.getAudioTracks().length ? new MediaRecorder(out.stream, { mimeType: audioType, audioBitsPerSecond: 24_000 }) : null;
  if (audioRecorder) {
    const a = audioRecorder;
    a.ondataavailable = (e) => e.data.size && audioChunks.push(e.data);
    audioStopped = new Promise((resolve) => (a.onstop = () => resolve()));
    a.start(1000);
  } else audioStopped = Promise.resolve();
  recorder.start(1000); // a chunk every second, so a crash loses at most a second
  set({ phase: "recording", startedAt: Date.now() });
}

export function stopRecording() {
  if (audioRecorder && audioRecorder.state !== "inactive") audioRecorder.stop();
  if (recorder && recorder.state !== "inactive") recorder.stop();
}

function saveLocally(blob: Blob, title: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${title.replace(/[^\w\- ]+/g, "").trim() || "meeting"} recording.${blob.type.includes("mp4") ? "mp4" : "webm"}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** PUT with progress (fetch can't report upload progress). */
function upload(url: string, blob: Blob, contentType: string, timeoutMs = 0) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.timeout = timeoutMs; // 0 = none
    xhr.ontimeout = () => reject(new Error("Upload timed out"));
    xhr.setRequestHeader("content-type", contentType);
    xhr.upload.onprogress = (e) => e.lengthComputable && set({ phase: "uploading", progress: e.loaded / e.total });
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(blob);
  });
}

async function finish() {
  if (audioRecorder && audioRecorder.state !== "inactive") audioRecorder.stop();
  // its last piece arrives just after it stops; never wait long for the optional copy
  await Promise.race([audioStopped, new Promise((r) => setTimeout(r, 3000))]);
  const audioBlob = audioChunks.length ? new Blob(audioChunks, { type: "audio/webm" }) : null;
  audioRecorder = null;
  audioChunks = [];
  cleanup?.();
  const c = ctx!;
  c.onStop?.();
  const startedAt = state.phase === "recording" ? state.startedAt : Date.now();
  const contentType = (recorder?.mimeType || "video/webm").split(";")[0]!;
  const blob = new Blob(chunks, { type: contentType });
  chunks = [];
  recorder = null;
  if (blob.size === 0) return set({ phase: "idle" });

  const warnBeforeClose = (e: BeforeUnloadEvent) => e.preventDefault();
  window.addEventListener("beforeunload", warnBeforeClose);
  set({ phase: "uploading", progress: 0 });
  try {
    const durationSec = Math.round((Date.now() - startedAt) / 1000);
    const { id, uploadUrl, audioUploadUrl } = await meetingsApi.startRecording(c.roomCode, c.hostKey, contentType, durationSec, audioBlob ? "audio/webm" : undefined);
    await upload(uploadUrl, blob, contentType);
    // optional: without it the recording just can't improve the transcript later
    if (audioUploadUrl && audioBlob) await upload(audioUploadUrl, audioBlob, "audio/webm", 120_000).catch(() => {}); // never let it hold up the video
    await meetingsApi.completeRecording(c.roomCode, c.hostKey, id);
    set({ phase: "done" });
    toast.success("Recording saved. You'll find it on the meeting notes page.");
  } catch (err) {
    saveLocally(blob, c.title); // never lose a recording
    set({ phase: "saved-locally" });
    const reason = err instanceof ApiError ? err.message : (err as Error).message;
    toast.error(`Couldn't upload the recording (${reason}). A copy was downloaded to your computer.`, { duration: 10_000 });
  } finally {
    window.removeEventListener("beforeunload", warnBeforeClose);
  }
}
