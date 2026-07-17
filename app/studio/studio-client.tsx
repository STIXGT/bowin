"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  extensionForVideo,
  MEDIA_BUCKET,
  uploadMedia,
} from "@/lib/supabase/upload";
import {
  CATEGORY_LABELS,
  CONTEXT_LABELS,
  type FeedbackItem,
  type FeedbackReport,
  type SessionContext,
  type TranscriptSegment,
} from "@/lib/types";

type Phase = "input" | "capture" | "analyzing" | "report";
type RecState = "preview" | "rec" | "paused";

interface Frame {
  t: number;
  dataUrl: string;
}

const FRAME_COUNT = 8;
// Normalmente subimos solo el audio en WAV (~2MB/min), así que el video
// local puede ser grande. El límite duro de Whisper (25MB) solo aplica si
// la extracción de audio falla y toca subir el video completo.
const MAX_VIDEO_MB = 80;
const MAX_UPLOAD_MB = 24;

const COLOR_STYLES: Record<
  FeedbackItem["color"],
  { dot: string; badge: string; border: string; label: string; icon: string }
> = {
  verde: {
    dot: "bg-success",
    badge: "bg-success-soft text-success",
    border: "border-success/40",
    label: "Bien hecho",
    icon: "✓",
  },
  amarillo: {
    dot: "bg-warning",
    badge: "bg-warning-soft text-warning",
    border: "border-warning/40",
    label: "A mejorar",
    icon: "→",
  },
  rojo: {
    dot: "bg-danger",
    badge: "bg-danger-soft text-danger",
    border: "border-danger/40",
    label: "Crítico",
    icon: "!",
  },
};

const LOADER_STEPS = [
  "Separando audio y fotogramas…",
  "Transcribiendo tu voz…",
  "Analizando tu lenguaje corporal…",
  "Sintetizando el feedback de tu coach…",
];

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Los .webm de MediaRecorder reportan duración Infinity: forzar un seek la corrige. */
function loadVideoMeta(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.src = url;
    video.onerror = () => reject(new Error("No se pudo leer el video"));
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) {
        resolve(video.duration);
        return;
      }
      video.ondurationchange = () => {
        if (Number.isFinite(video.duration)) resolve(video.duration);
      };
      video.currentTime = 1e7;
      // Si el truco del seek nunca entrega una duración finita, no colgarse.
      setTimeout(
        () => reject(new Error("No se pudo determinar la duración del video")),
        5000,
      );
    };
  });
}

async function extractFrames(url: string, duration: number): Promise<Frame[]> {
  const video = document.createElement("video");
  video.preload = "auto";
  video.muted = true;
  video.src = url;
  await new Promise<void>((resolve, reject) => {
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error("No se pudo decodificar el video"));
  });

  const canvas = document.createElement("canvas");
  const scale = Math.min(1, 480 / (video.videoWidth || 480));
  canvas.width = Math.round((video.videoWidth || 480) * scale);
  canvas.height = Math.round((video.videoHeight || 360) * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas no disponible");

  const frames: Frame[] = [];
  for (let i = 0; i < FRAME_COUNT; i++) {
    // Evita el fotograma 0 (a menudo negro) y el último exacto.
    const t = ((i + 0.5) / FRAME_COUNT) * duration;
    await new Promise<void>((resolve) => {
      video.onseeked = () => {
        video.onseeked = null; // evita que un seek tardío dispare el siguiente
        resolve();
      };
      video.currentTime = Math.min(t, Math.max(duration - 0.1, 0));
    });
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    frames.push({ t, dataUrl: canvas.toDataURL("image/jpeg", 0.7) });
  }
  return frames;
}

/**
 * Extrae la pista de audio del video como WAV mono a 16kHz (lo que Whisper
 * necesita). Subir ~2MB/min de audio en vez del video completo evita los
 * cortes de conexión (ECONNRESET) con archivos grandes.
 */
async function extractAudioWav(blob: Blob): Promise<Blob | null> {
  try {
    const buf = await blob.arrayBuffer();
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(buf);
    ctx.close();
    const rate = 16000;
    const length = Math.ceil(decoded.duration * rate);
    if (length === 0) return null;
    const offline = new OfflineAudioContext(1, length, rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    return encodeWav(rendered);
  } catch {
    return null; // el llamador sube el video completo como plan B
  }
}

function encodeWav(buffer: AudioBuffer): Blob {
  const samples = buffer.getChannelData(0);
  const rate = buffer.sampleRate;
  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true); // 16 bits
  writeStr(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([view], { type: "audio/wav" });
}

/** Decodifica el audio del video y devuelve picos normalizados para la forma de onda. */
function useWaveform(blob: Blob | null, bars = 160) {
  const [waveform, setWaveform] = useState<{
    source: Blob;
    bars: number;
    peaks: number[];
  } | null>(null);

  useEffect(() => {
    if (!blob) return;
    let cancelled = false;
    (async () => {
      try {
        const buf = await blob.arrayBuffer();
        const AudioCtx =
          window.AudioContext ??
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        const ctx = new AudioCtx();
        const audio = await ctx.decodeAudioData(buf);
        ctx.close();
        const data = audio.getChannelData(0);
        const block = Math.max(1, Math.floor(data.length / bars));
        const raw: number[] = [];
        for (let i = 0; i < bars; i++) {
          let max = 0;
          for (let j = i * block; j < (i + 1) * block; j += 16) {
            const v = Math.abs(data[j] ?? 0);
            if (v > max) max = v;
          }
          raw.push(max);
        }
        const top = Math.max(...raw, 0.01);
        if (!cancelled) {
          setWaveform({
            source: blob,
            bars,
            peaks: raw.map((v) => Math.max(v / top, 0.06)),
          });
        }
      } catch {
        if (!cancelled) setWaveform(null); // sin onda, el resto de la UI sigue
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [blob, bars]);

  return waveform?.source === blob && waveform.bars === bars
    ? waveform.peaks
    : null;
}

export function StudioClient({
  initialContext,
}: {
  initialContext: SessionContext;
}) {
  const [phase, setPhase] = useState<Phase>("input");
  const [recState, setRecState] = useState<RecState>("preview");
  const [elapsed, setElapsed] = useState(0);
  const [contexto, setContexto] = useState<SessionContext>(initialContext);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [duration, setDuration] = useState(0);
  const [report, setReport] = useState<FeedbackReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaderStep, setLoaderStep] = useState(0);

  const liveVideoRef = useRef<HTMLVideoElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (phase !== "analyzing") return;
    const id = setInterval(
      () => setLoaderStep((s) => Math.min(s + 1, LOADER_STEPS.length - 1)),
      3200,
    );
    return () => clearInterval(id);
  }, [phase]);

  // Conecta el stream a la vista previa DESPUÉS de que React monte el <video>.
  // (Antes se hacía con requestAnimationFrame y a veces quedaba en negro.)
  useEffect(() => {
    if (phase === "capture" && liveVideoRef.current && streamRef.current) {
      liveVideoRef.current.srcObject = streamRef.current;
      liveVideoRef.current.play().catch(() => {});
    }
  }, [phase]);

  // Cronómetro de grabación (se congela al pausar).
  useEffect(() => {
    if (phase !== "capture" || recState !== "rec") return;
    const id = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(id);
  }, [phase, recState]);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (liveVideoRef.current) liveVideoRef.current.srcObject = null;
  }, []);

  useEffect(() => () => stopStream(), [stopStream]);

  // Única fuente de limpieza de object URLs: revoca el anterior cuando
  // videoUrl cambia y el vigente cuando el componente se desmonta.
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const acceptVideo = useCallback(async (blob: Blob) => {
    setError(null);
    if (blob.size > MAX_VIDEO_MB * 1024 * 1024) {
      setError(
        `El video pesa más de ${MAX_VIDEO_MB}MB. Graba o recorta un clip más corto (ideal: menos de 2 minutos).`,
      );
      return;
    }
    const url = URL.createObjectURL(blob);
    try {
      const d = await loadVideoMeta(url);
      setVideoUrl(url);
      setVideoBlob(blob);
      setDuration(d);
    } catch {
      URL.revokeObjectURL(url);
      setError("No se pudo leer ese archivo de video. Prueba con mp4 o webm.");
    }
  }, []);

  /** Paso 1: abrir cámara en vista previa (todavía NO graba). */
  const startCamera = useCallback(async () => {
    setError(null);
    try {
      stopStream(); // suelta cualquier stream anterior antes de pedir uno nuevo
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720 },
        // Audio más limpio = transcripción más precisa.
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      setElapsed(0);
      setRecState("preview");
      setPhase("capture");
    } catch {
      setError(
        "No se pudo acceder a la cámara o micrófono. Revisa los permisos del navegador.",
      );
      setPhase("input");
    }
  }, [stopStream]);

  /** Paso 2: empezar a grabar sobre el stream ya visible. */
  const beginRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
      ? "video/webm;codecs=vp8,opus"
      : "video/webm";
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
    recorder.onstop = async () => {
      mediaRecorderRef.current = null;
      stopStream();
      await acceptVideo(new Blob(chunks, { type: mimeType }));
      setPhase("input");
    };
    mediaRecorderRef.current = recorder;
    recorder.start();
    setElapsed(0);
    setRecState("rec");
  }, [acceptVideo, stopStream]);

  const togglePause = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;
    if (recorder.state === "recording") {
      recorder.pause();
      setRecState("paused");
    } else if (recorder.state === "paused") {
      recorder.resume();
      setRecState("rec");
    }
  }, []);

  const stopRecording = useCallback(() => {
    mediaRecorderRef.current?.stop();
  }, []);

  const cancelCamera = useCallback(() => {
    stopStream();
    setPhase("input");
  }, [stopStream]);

  const analyze = useCallback(async () => {
    if (!videoBlob || !videoUrl) return;
    setLoaderStep(0);
    setPhase("analyzing");
    setError(null);
    let sessionId: string | null = null;
    let videoPath: string | null = null;
    let analysisPath: string | null = null;
    let sessionCreated = false;
    const supabase = createClient();

    try {
      const frames = await extractFrames(videoUrl, duration);
      const wav = await extractAudioWav(videoBlob);
      const media = wav
        ? new File([wav], "audio.wav", { type: "audio/wav" })
        : new File([videoBlob], "presentacion.webm", {
            type: videoBlob.type || "video/webm",
          });

      if (media.size > MAX_UPLOAD_MB * 1024 * 1024) {
        throw new Error(
          `El archivo para transcribir supera los ${MAX_UPLOAD_MB}MB permitidos. Prueba con un clip más corto.`,
        );
      }

      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();
      if (userError || !user) {
        throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
      }

      sessionId = crypto.randomUUID();
      const videoType = videoBlob.type || "video/webm";
      videoPath = `${user.id}/${sessionId}/video.${extensionForVideo(videoType)}`;
      const storedVideo = new File([videoBlob], videoPath.split("/").at(-1)!, {
        type: videoType,
      });
      await uploadMedia(storedVideo, videoPath);

      const { error: insertError } = await supabase
        .from("analysis_sessions")
        .insert({
          id: sessionId,
          user_id: user.id,
          context: contexto,
          title: CONTEXT_LABELS[contexto],
          status: "processing",
          duration_seconds: duration,
          video_path: videoPath,
        });
      if (insertError) throw insertError;
      sessionCreated = true;

      analysisPath = videoPath;
      if (wav) {
        analysisPath = `${user.id}/${sessionId}/audio.wav`;
        await uploadMedia(media, analysisPath);
      }

      const fd = new FormData();
      fd.append("sessionId", sessionId);
      fd.append("mediaPath", analysisPath);
      fd.append("cleanupMedia", String(analysisPath !== videoPath));
      fd.append("frames", JSON.stringify(frames));
      fd.append("contexto", contexto);
      fd.append("duracion", String(duration));

      const res = await fetch("/api/analyze", { method: "POST", body: fd });
      if (!res.ok) throw new Error(`El análisis respondió ${res.status}`);
      setReport((await res.json()) as FeedbackReport);
      setPhase("report");
    } catch (e) {
      console.error(e);
      if (sessionCreated && sessionId) {
        await supabase
          .from("analysis_sessions")
          .update({ status: "failed", updated_at: new Date().toISOString() })
          .eq("id", sessionId);
      }
      setError(e instanceof Error ? e.message : "Algo falló durante el análisis.");
      setPhase("input");
    } finally {
      if (analysisPath && analysisPath !== videoPath) {
        await supabase.storage.from(MEDIA_BUCKET).remove([analysisPath]);
      }
      if (!sessionCreated && videoPath) {
        await supabase.storage.from(MEDIA_BUCKET).remove([videoPath]);
      }
    }
  }, [videoBlob, videoUrl, duration, contexto]);

  const reset = useCallback(() => {
    setReport(null);
    setError(null);
    setVideoUrl(null); // el efecto de limpieza revoca el URL anterior
    setVideoBlob(null);
    setDuration(0);
    setPhase("input");
  }, []);

  return (
    <main className="mx-auto flex w-full max-w-shell flex-1 flex-col px-4 md:px-10">
      <header className="flex items-center justify-between py-6">
        <Link
          href="/sessions"
          className="text-headline bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent"
        >
          Bowin
        </Link>
        <div className="flex items-center gap-3">
          <span className="rounded-full bg-secondary-soft px-4 py-1.5 text-sm font-medium text-secondary-strong">
            {CONTEXT_LABELS[contexto]}
          </span>
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="rounded-full border border-line bg-card px-4 py-1.5 text-sm font-medium text-ink-soft transition hover:border-primary hover:text-primary"
            >
              Salir
            </button>
          </form>
        </div>
      </header>

      {phase === "input" && (
        <InputView
          contexto={contexto}
          onContextChange={setContexto}
          videoUrl={videoUrl}
          duration={duration}
          error={error}
          onFile={(file) => acceptVideo(file)}
          onOpenCamera={startCamera}
          onAnalyze={analyze}
          onDiscard={reset}
        />
      )}

      {phase === "capture" && (
        <section className="flex flex-1 flex-col items-center justify-center gap-6 pb-16">
          <div className="relative w-full max-w-2xl overflow-hidden rounded-xl bg-ink shadow-pop">
            <video
              ref={liveVideoRef}
              autoPlay
              muted
              playsInline
              className="aspect-video w-full -scale-x-100 object-cover"
            />
            <div className="absolute left-4 top-4">
              {recState === "preview" ? (
                <span className="rounded-full bg-black/60 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur">
                  Vista previa — aún no grabamos
                </span>
              ) : (
                <span className="flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur">
                  <span
                    className={`size-2 rounded-full bg-red-500 ${recState === "rec" ? "animate-pulse" : ""}`}
                  />
                  {recState === "paused" ? "En pausa" : "Grabando"} ·{" "}
                  {formatTime(elapsed)}
                </span>
              )}
            </div>
          </div>

          {elapsed > 110 && recState !== "preview" && (
            <p className="rounded-lg bg-warning-soft px-4 py-2 text-sm font-medium text-warning">
              Los clips de menos de 2 minutos se analizan mejor. Considera
              cerrar tu idea.
            </p>
          )}

          <div className="flex flex-wrap items-center justify-center gap-3">
            {recState === "preview" ? (
              <>
                <button
                  onClick={cancelCamera}
                  className="rounded-xl border border-line bg-card px-6 py-3 text-sm font-semibold text-ink-soft transition hover:text-ink"
                >
                  Cancelar
                </button>
                <button
                  onClick={beginRecording}
                  className="btn-gradient flex items-center gap-2 rounded-xl px-8 py-3 text-sm font-semibold shadow-card transition hover:opacity-90"
                >
                  <span className="size-2.5 rounded-full bg-white" />
                  Empezar grabación
                </button>
              </>
            ) : (
              <>
                <button
                  onClick={togglePause}
                  className="rounded-xl border border-line bg-card px-6 py-3 text-sm font-semibold transition hover:shadow-card"
                >
                  {recState === "paused" ? "▶ Reanudar" : "⏸ Pausar"}
                </button>
                <button
                  onClick={stopRecording}
                  className="flex items-center gap-2 rounded-xl bg-ink px-8 py-3 text-sm font-semibold text-white transition hover:bg-ink/80"
                >
                  <span className="size-2.5 rounded-sm bg-red-500" />
                  Detener grabación
                </button>
              </>
            )}
          </div>
        </section>
      )}

      {phase === "analyzing" && (
        <section className="flex flex-1 flex-col items-center justify-center gap-8 pb-24 text-center">
          <div className="relative size-20">
            <div className="absolute inset-0 rounded-full bg-gradient-to-r from-primary to-secondary opacity-20 blur-xl" />
            <div className="absolute inset-0 animate-spin rounded-full border-4 border-primary-soft border-t-primary" />
          </div>
          <div className="flex flex-col gap-2">
            <h2 className="text-headline">Tu coach está mirando tu video</h2>
            <p className="text-ink-soft">{LOADER_STEPS[loaderStep]}</p>
          </div>
        </section>
      )}

      {phase === "report" && report && videoUrl && (
        <ReportView
          report={report}
          videoUrl={videoUrl}
          videoBlob={videoBlob}
          duration={duration}
          onReset={reset}
        />
      )}
    </main>
  );
}

function InputView({
  contexto,
  onContextChange,
  videoUrl,
  duration,
  error,
  onFile,
  onOpenCamera,
  onAnalyze,
  onDiscard,
}: {
  contexto: SessionContext;
  onContextChange: (c: SessionContext) => void;
  videoUrl: string | null;
  duration: number;
  error: string | null;
  onFile: (file: File) => void;
  onOpenCamera: () => void;
  onAnalyze: () => void;
  onDiscard: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  return (
    <section className="flex flex-1 flex-col items-center gap-8 pb-16 pt-8">
      <div className="flex flex-col items-center gap-3 text-center">
        <h1 className="text-display text-balance">Tu sesión de práctica</h1>
        <p className="max-w-lg text-ink-soft">
          Graba tu presentación aquí mismo o sube un clip ya grabado (ideal:
          menos de 2 minutos).
        </p>
      </div>

      <div className="flex max-w-full flex-wrap justify-center gap-1.5 rounded-2xl border border-line bg-card p-1.5 shadow-card">
        {(Object.keys(CONTEXT_LABELS) as SessionContext[]).map((c) => (
          <button
            key={c}
            onClick={() => onContextChange(c)}
            className={`rounded-full px-4 py-2 text-sm font-medium transition ${
              c === contexto
                ? "btn-gradient shadow-card"
                : "text-ink-soft hover:text-ink"
            }`}
          >
            {CONTEXT_LABELS[c]}
          </button>
        ))}
      </div>

      {error && (
        <p className="max-w-lg rounded-lg bg-danger-soft px-4 py-3 text-center text-sm font-medium text-danger">
          {error}
        </p>
      )}

      {!videoUrl ? (
        <div className="grid w-full max-w-2xl gap-gutter sm:grid-cols-2">
          <button
            onClick={onOpenCamera}
            className="flex flex-col items-center gap-3 rounded-xl border border-line bg-card p-10 shadow-card transition hover:-translate-y-1 hover:shadow-pop"
          >
            <span className="flex size-14 items-center justify-center rounded-full btn-gradient text-2xl">
              🎥
            </span>
            <span className="font-semibold">Grabar ahora</span>
            <span className="text-sm text-ink-soft">
              Verás tu cámara antes de empezar
            </span>
          </button>
          <button
            onClick={() => fileInputRef.current?.click()}
            className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line bg-card p-10 shadow-card transition hover:-translate-y-1 hover:shadow-pop"
          >
            <span className="flex size-14 items-center justify-center rounded-full bg-primary-soft text-2xl">
              📁
            </span>
            <span className="font-semibold">Subir video</span>
            <span className="text-sm text-ink-soft">mp4, webm o mov</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="video/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onFile(file);
              e.target.value = "";
            }}
          />
        </div>
      ) : (
        <div className="flex w-full max-w-2xl flex-col items-center gap-5">
          <div className="w-full overflow-hidden rounded-xl bg-ink shadow-pop">
            <video src={videoUrl} controls className="aspect-video w-full" />
          </div>
          <p className="text-sm text-ink-soft">
            Duración: {formatTime(duration)}
          </p>
          <div className="flex gap-3">
            <button
              onClick={onDiscard}
              className="rounded-xl border border-line bg-card px-6 py-3 text-sm font-semibold text-ink-soft transition hover:text-ink"
            >
              Descartar
            </button>
            <button
              onClick={onAnalyze}
              className="btn-gradient rounded-xl px-8 py-3 text-sm font-semibold shadow-card transition hover:opacity-90"
            >
              Analizar mi presentación ✨
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function ReportView({
  report,
  videoUrl,
  videoBlob,
  duration,
  onReset,
}: {
  report: FeedbackReport;
  videoUrl: string;
  videoBlob: Blob | null;
  duration: number;
  onReset: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [selected, setSelected] = useState<FeedbackItem | null>(
    report.items.find((i) => i.color === "verde") ?? report.items[0] ?? null,
  );
  const peaks = useWaveform(videoBlob);

  const strengths = report.items.filter((i) => i.color === "verde");
  const improvements = report.items.filter((i) => i.color !== "verde");

  const seekTo = (time: number, item?: FeedbackItem) => {
    if (item) setSelected(item);
    if (videoRef.current) {
      videoRef.current.currentTime = time;
      if (videoRef.current.paused) videoRef.current.play().catch(() => {});
    }
  };

  return (
    <section className="flex flex-col gap-6 pb-16">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-headline">Tu feedback, momento a momento</h1>
          <p className="text-sm text-ink-soft">
            <span className="font-semibold text-success">
              {strengths.length} fortalezas
            </span>{" "}
            ·{" "}
            <span className="font-semibold text-warning">
              {improvements.length} oportunidades
            </span>{" "}
            — toca cualquier punto para saltar a ese momento
          </p>
        </div>
        <div className="flex items-center gap-3">
          {report.demo && (
            <span
              title={report.demoReason}
              className="cursor-help rounded-full bg-warning-soft px-3 py-1 text-xs font-semibold text-warning"
            >
              Modo demo · {report.demoReason ?? "respaldo activado"}
            </span>
          )}
          <button
            onClick={onReset}
            className="btn-gradient flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold shadow-card transition hover:opacity-90"
          >
            🎥 Grabar otra presentación
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-card p-6 shadow-card">
        <p className="text-xs font-medium uppercase tracking-wide text-ink-soft">
          Resumen de tu coach
        </p>
        <p className="pt-2 text-lg leading-7">{report.resumen}</p>
      </div>

      <div className="grid gap-gutter lg:grid-cols-5">
        <div className="flex flex-col gap-4 lg:col-span-3">
          <div className="overflow-hidden rounded-xl bg-ink shadow-pop">
            <video
              ref={videoRef}
              src={videoUrl}
              controls
              className="aspect-video w-full"
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            />
          </div>

          {/* Línea de tiempo estilo estudio: onda + playhead + marcadores */}
          <div className="rounded-xl border border-line bg-card p-5 shadow-card">
            <div className="flex items-center justify-between pb-4">
              <span className="text-xs font-medium uppercase tracking-wide text-ink-soft">
                Línea de tiempo
              </span>
              <span className="font-mono text-xs tabular-nums text-ink">
                {formatTime(currentTime)}
                <span className="text-ink-soft/50"> / {formatTime(duration)}</span>
              </span>
            </div>

            <div className="relative">
              {peaks ? (
                <Waveform
                  peaks={peaks}
                  progress={duration > 0 ? currentTime / duration : 0}
                  onSeek={(ratio) => seekTo(ratio * duration)}
                />
              ) : (
                <div className="h-16 rounded-md bg-surface" />
              )}
              <div
                className="pointer-events-none absolute inset-y-0 w-px bg-ink"
                style={{
                  left: `${Math.min((currentTime / duration) * 100, 100)}%`,
                }}
              >
                <div className="absolute -top-1 left-1/2 size-2 -translate-x-1/2 rounded-full bg-ink" />
              </div>
            </div>

            <div className="relative mt-4 h-5">
              <div className="absolute top-1/2 h-px w-full -translate-y-1/2 bg-line" />
              <div
                className="absolute top-1/2 h-px -translate-y-1/2 bg-ink/40"
                style={{
                  width: `${Math.min((currentTime / duration) * 100, 100)}%`,
                }}
              />
              {report.items.map((item, idx) => (
                <button
                  key={idx}
                  onClick={() => seekTo(item.inicioSeg, item)}
                  title={`${formatTime(item.inicioSeg)} — ${item.titulo}`}
                  className={`absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full transition hover:scale-150 ${COLOR_STYLES[item.color].dot} ${selected === item ? "scale-150 ring-4 ring-ink/10" : ""}`}
                  style={{
                    left: `${Math.min(Math.max((item.inicioSeg / duration) * 100, 1), 99)}%`,
                  }}
                />
              ))}
            </div>

            {selected && (
              <div className="mt-4 flex gap-3 rounded-lg bg-surface p-4 transition-all">
                <span
                  className={`w-1 shrink-0 self-stretch rounded-full ${COLOR_STYLES[selected.color].dot}`}
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 pb-1.5">
                    <span
                      className={`flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${COLOR_STYLES[selected.color].badge}`}
                    >
                      {COLOR_STYLES[selected.color].icon}{" "}
                      {COLOR_STYLES[selected.color].label}
                    </span>
                    <span className="text-xs font-medium text-ink-soft">
                      {CATEGORY_LABELS[selected.categoria]}
                    </span>
                    <span className="font-mono text-xs tabular-nums text-ink-soft">
                      {formatTime(selected.inicioSeg)}
                    </span>
                  </div>
                  <p className="font-semibold">{selected.titulo}</p>
                  <p className="pt-1 text-sm leading-6 text-ink-soft">
                    {selected.tip}
                  </p>
                </div>
              </div>
            )}
          </div>

          {report.transcript && report.transcript.length > 0 && (
            <TranscriptPanel
              segments={report.transcript}
              currentTime={currentTime}
              duration={duration}
              onSeek={(t) => seekTo(t)}
            />
          )}
        </div>

        {/* Success-first: fortalezas antes que mejoras */}
        <div className="flex flex-col gap-5 lg:col-span-2">
          <FeedbackGroup
            title="✅ Lo que hiciste muy bien"
            items={strengths}
            selected={selected}
            onSelect={(item) => seekTo(item.inicioSeg, item)}
          />
          <FeedbackGroup
            title="🎯 Tus próximas oportunidades"
            items={improvements}
            selected={selected}
            onSelect={(item) => seekTo(item.inicioSeg, item)}
          />
          {report.guionMejorado && <ScriptCard text={report.guionMejorado} />}
        </div>
      </div>
    </section>
  );
}

function ScriptCard({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // sin permiso de clipboard: el usuario puede seleccionar el texto
    }
  };

  return (
    <div className="flex flex-col rounded-xl border border-line bg-card p-5 shadow-card">
      <div className="flex items-center justify-between pb-1">
        <h2 className="text-sm font-medium uppercase tracking-wide text-ink-soft">
          ✨ Tu guion, mejorado
        </h2>
        <button
          onClick={copy}
          className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
            copied
              ? "bg-success-soft text-success"
              : "bg-primary-soft text-primary-strong hover:bg-secondary-soft hover:text-secondary-strong"
          }`}
        >
          {copied ? "✓ Copiado" : "Copiar"}
        </button>
      </div>
      <p className="pb-3 text-xs text-ink-soft">
        Reescrito a partir de lo que dijiste, aplicando el feedback. Léelo en
        voz alta en tu próxima práctica.
      </p>
      <div className="max-h-72 overflow-y-auto rounded-lg bg-surface p-4">
        <p className="whitespace-pre-wrap text-[15px] leading-7">{text}</p>
      </div>
    </div>
  );
}

function Waveform({
  peaks,
  progress,
  onSeek,
}: {
  peaks: number[];
  progress: number;
  onSeek: (ratio: number) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    // Redimensionar el canvas lo borra y tira la textura: solo si cambió.
    if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
      canvas.width = width * dpr;
      canvas.height = height * dpr;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, "#4648d4");
    gradient.addColorStop(1, "#6b38d4");

    const gap = 1.5;
    const barW = width / peaks.length - gap;
    peaks.forEach((peak, i) => {
      const x = i * (barW + gap);
      const h = Math.max(peak * height * 0.9, 2);
      const y = (height - h) / 2;
      ctx.fillStyle = i / peaks.length <= progress ? gradient : "#e2e8f0";
      ctx.beginPath();
      ctx.roundRect(x, y, barW, h, barW / 2);
      ctx.fill();
    });
  }, [peaks, progress]);

  return (
    <canvas
      ref={canvasRef}
      role="button"
      aria-label="Forma de onda del audio: haz clic para saltar a ese momento"
      className="h-16 w-full cursor-pointer"
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        onSeek((e.clientX - rect.left) / rect.width);
      }}
    />
  );
}

function TranscriptPanel({
  segments,
  currentTime,
  duration,
  onSeek,
}: {
  segments: TranscriptSegment[];
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);

  let activeIdx = segments.findIndex(
    (s) => currentTime >= s.start && currentTime < s.end,
  );
  if (activeIdx === -1) {
    // Entre segmentos: mantiene resaltado el último ya dicho.
    for (let i = segments.length - 1; i >= 0; i--) {
      if (segments[i].start <= currentTime) {
        activeIdx = i;
        break;
      }
    }
  }

  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [activeIdx]);

  return (
    <div className="rounded-xl border border-line bg-card p-5 shadow-card">
      <div className="flex items-center justify-between pb-3">
        <h2 className="text-xs font-medium uppercase tracking-wide text-ink-soft">
          Transcripción
        </h2>
        <span className="font-mono text-xs tabular-nums text-ink-soft">
          {formatTime(Math.min(currentTime, duration))} · sigue al video
        </span>
      </div>
      <div className="max-h-60 overflow-y-auto pr-2 text-[15px] leading-8">
        {segments.map((seg, idx) => (
          <button
            key={idx}
            ref={idx === activeIdx ? activeRef : undefined}
            onClick={() => onSeek(seg.start + 0.01)}
            title={formatTime(seg.start)}
            className={`mr-1.5 inline rounded-md px-1 py-0.5 text-left transition-colors duration-200 ${
              idx === activeIdx
                ? "bg-ink font-medium text-white"
                : idx < activeIdx
                  ? "text-ink hover:bg-line/70"
                  : "text-ink/30 hover:bg-line/70 hover:text-ink/60"
            }`}
          >
            {seg.text.trim()}
          </button>
        ))}
      </div>
    </div>
  );
}

function FeedbackGroup({
  title,
  items,
  selected,
  onSelect,
}: {
  title: string;
  items: FeedbackItem[];
  selected: FeedbackItem | null;
  onSelect: (item: FeedbackItem) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      <h2 className="text-sm font-medium uppercase tracking-wide text-ink-soft">
        {title}
      </h2>
      {items.map((item, idx) => (
        <button
          key={idx}
          onClick={() => onSelect(item)}
          className={`flex items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-card transition hover:-translate-y-0.5 hover:shadow-pop ${
            selected === item ? "border-primary ring-1 ring-primary/30" : "border-line"
          }`}
        >
          <span
            className={`mt-1 flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${COLOR_STYLES[item.color].badge}`}
          >
            {COLOR_STYLES[item.color].icon}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-medium text-ink-soft">
              min {formatTime(item.inicioSeg)} ·{" "}
              {CATEGORY_LABELS[item.categoria]}
            </span>
            <span className="text-sm font-semibold">{item.titulo}</span>
            <span className="line-clamp-2 pt-0.5 text-xs leading-5 text-ink-soft">
              {item.tip}
            </span>
          </span>
        </button>
      ))}
    </div>
  );
}
