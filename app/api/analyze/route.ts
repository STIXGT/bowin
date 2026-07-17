import { buildMockReport } from "@/lib/mock-feedback";
import {
  buildCoachSystemPrompt,
  buildTranscriptFixPrompt,
  WHISPER_PROMPTS,
} from "@/lib/prompts";
import type {
  FeedbackReport,
  SessionContext,
  TranscriptSegment,
} from "@/lib/types";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120;

const MAX_MEDIA_BYTES = 24 * 1024 * 1024;
const MEDIA_BUCKET = "bowin-media";

interface Frame {
  t: number;
  dataUrl: string;
}

const REPORT_SCHEMA = {
  name: "feedback_report",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["resumen", "items", "guionMejorado"],
    properties: {
      resumen: {
        type: "string",
        description:
          "Resumen motivador de 2-3 frases: empieza por la fortaleza principal, luego la mejora de mayor impacto.",
      },
      guionMejorado: {
        type: ["string", "null"],
        description:
          "Reescritura completa y mejorada del discurso, lista para leerse en voz alta. Solo si las reglas del sistema lo piden; si no, null.",
      },
      items: {
        type: "array",
        description:
          "Puntos de feedback anclados a momentos del video. Incluye SIEMPRE al menos 2 verdes. Máximo 3 items entre amarillos y rojos combinados.",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["inicioSeg", "color", "categoria", "titulo", "tip"],
          properties: {
            inicioSeg: {
              type: "number",
              description:
                "Segundo del video donde ocurre. Debe estar dentro de la duración real.",
            },
            color: {
              type: "string",
              enum: ["verde", "amarillo", "rojo"],
              description:
                "verde = algo bien hecho, amarillo = mejora leve, rojo = error grave EN ESTE CONTEXTO.",
            },
            categoria: {
              type: "string",
              enum: ["cuerpo", "voz", "contenido", "escena"],
            },
            titulo: {
              type: "string",
              description: "Máximo 8 palabras, concreto y humano.",
            },
            tip: {
              type: "string",
              description:
                "Tip accionable en 1-2 frases: QUÉ hacer distinto (o seguir haciendo) y CÓMO. Tono de coach que apoya, nunca de juez.",
            },
          },
        },
      },
    },
  },
} as const;

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims) {
    return Response.json({ error: "Debes iniciar sesión" }, { status: 401 });
  }

  const formData = await request.formData();
  const sessionId = formData.get("sessionId");
  const mediaPath = formData.get("mediaPath");
  const cleanupMedia = formData.get("cleanupMedia") === "true";
  const contexto = (formData.get("contexto") as SessionContext) || "exposicion";
  const duracion = Number(formData.get("duracion")) || 60;
  const frames: Frame[] = JSON.parse(
    (formData.get("frames") as string) || "[]",
  );

  const apiKey = process.env.OPENAI_API_KEY;
  const userId = String(data.claims.sub);

  if (
    typeof sessionId !== "string" ||
    typeof mediaPath !== "string" ||
    !mediaPath.startsWith(`${userId}/${sessionId}/`) ||
    mediaPath.includes("..")
  ) {
    return Response.json({ error: "Sesión o archivo no válido" }, { status: 400 });
  }

  async function saveReport(report: FeedbackReport) {
    const { error } = await supabase
      .from("analysis_sessions")
      .update({
        report,
        status: "completed",
        updated_at: new Date().toISOString(),
      })
      .eq("id", sessionId);
    if (error) console.error("[analyze] no se pudo guardar el reporte:", error);
  }

  try {
    if (!apiKey) {
      // Modo demo: sin key igual se puede demostrar el flujo completo.
      await new Promise((r) => setTimeout(r, 2500));
      const report = buildMockReport(contexto, duracion);
      report.demoReason = "Falta OPENAI_API_KEY en .env.local";
      await saveReport(report);
      return Response.json(report);
    }

    const { data: stored, error: downloadError } = await supabase.storage
      .from(MEDIA_BUCKET)
      .download(mediaPath);
    if (downloadError || !stored) {
      throw new Error(downloadError?.message ?? "No se encontró el archivo");
    }
    if (stored.size > MAX_MEDIA_BYTES) {
      throw new Error("El archivo para transcribir supera los 24MB permitidos");
    }

    const media = new File([stored], mediaPath.split("/").pop() ?? "audio.wav", {
      type: stored.type,
    });

    let transcript = await transcribe(media, contexto, apiKey);
    transcript = await fixTranscript(transcript, contexto, apiKey);
    const report = await synthesize(
      { transcript, frames, contexto, duracion },
      apiKey,
    );
    report.transcript = transcript;
    await saveReport(report);
    return Response.json(report);
  } catch (error) {
    console.error("[analyze] pipeline falló, usando respaldo:", error);
    const report = buildMockReport(contexto, duracion);
    report.demoReason =
      error instanceof Error ? error.message : "Fallo desconocido del pipeline";
    await saveReport(report);
    return Response.json(report);
  } finally {
    if (cleanupMedia) {
      const { error } = await supabase.storage.from(MEDIA_BUCKET).remove([mediaPath]);
      if (error) console.warn("[analyze] no se pudo borrar el audio temporal:", error);
    }
  }
}

/**
 * Reintenta ante errores transitorios de red (ECONNRESET, timeouts) y 5xx.
 * Los 4xx no se reintentan: son errores reales (key inválida, archivo malo).
 */
async function fetchWithRetry(
  makeRequest: () => Promise<Response>,
  label: string,
  tries = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const res = await makeRequest();
      if (res.ok || (res.status < 500 && res.status !== 429)) return res;
      lastError = new Error(`${label}: HTTP ${res.status}`);
    } catch (error) {
      lastError = error;
      console.warn(`[analyze] ${label} intento ${attempt}/${tries} falló:`, error);
    }
    if (attempt < tries) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

async function transcribe(
  media: File,
  contexto: SessionContext,
  apiKey: string,
): Promise<TranscriptSegment[]> {
  const fd = new FormData();
  fd.append("file", media, media.name || "audio.wav");
  // whisper-1 es el único modelo de OpenAI que devuelve timestamps por
  // segmento (verbose_json), necesarios para la línea de tiempo y el karaoke.
  // La precisión de palabras se compensa con el prompt de dominio + fixTranscript.
  fd.append("model", "whisper-1");
  fd.append("response_format", "verbose_json");
  fd.append("language", "es");
  fd.append("temperature", "0");
  fd.append("prompt", WHISPER_PROMPTS[contexto]);

  const res = await fetchWithRetry(
    () =>
      fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
      }),
    "transcripción",
  );
  if (!res.ok) {
    throw new Error(`Transcripción falló (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  return (data.segments ?? []).map(
    (s: { start: number; end: number; text: string }) => ({
      start: s.start,
      end: s.end,
      text: s.text,
    }),
  );
}

/**
 * Pule errores de reconocimiento de Whisper con GPT-4o-mini sin tocar los
 * timestamps. Si algo falla, devuelve la transcripción original: este paso
 * nunca debe tumbar el pipeline.
 */
async function fixTranscript(
  transcript: TranscriptSegment[],
  contexto: SessionContext,
  apiKey: string,
): Promise<TranscriptSegment[]> {
  if (transcript.length === 0) return transcript;
  try {
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: "transcript_fix",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              required: ["textos"],
              properties: {
                textos: {
                  type: "array",
                  description:
                    "Los textos corregidos, en el mismo orden y misma cantidad que los segmentos recibidos.",
                  items: { type: "string" },
                },
              },
            },
          },
        },
        messages: [
          { role: "system", content: buildTranscriptFixPrompt(contexto) },
          {
            role: "user",
            content: transcript
              .map((s, i) => `${i + 1}. ${s.text.trim()}`)
              .join("\n"),
          },
        ],
      }),
    });
    if (!res.ok) return transcript;
    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return transcript;
    const { textos } = JSON.parse(raw) as { textos: string[] };
    if (!Array.isArray(textos) || textos.length !== transcript.length) {
      return transcript;
    }
    return transcript.map((s, i) => ({ ...s, text: textos[i] }));
  } catch {
    return transcript;
  }
}

async function synthesize(
  input: {
    transcript: TranscriptSegment[];
    frames: Frame[];
    contexto: SessionContext;
    duracion: number;
  },
  apiKey: string,
): Promise<FeedbackReport> {
  const { transcript, frames, contexto, duracion } = input;

  const transcriptText =
    transcript.length > 0
      ? transcript
          .map((s) => `[${s.start.toFixed(1)}s – ${s.end.toFixed(1)}s] ${s.text.trim()}`)
          .join("\n")
      : "(No se detectó habla en el audio)";

  const userContent: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string; detail: "low" } }
  > = [
    {
      type: "text",
      text: `Duración del video: ${duracion.toFixed(1)} segundos.\n\nTRANSCRIPCIÓN CON TIMESTAMPS:\n${transcriptText}\n\nA continuación, ${frames.length} fotogramas del video en orden cronológico. El timestamp de cada uno se indica antes de la imagen.`,
    },
  ];

  for (const frame of frames) {
    userContent.push({
      type: "text",
      text: `Fotograma en el segundo ${frame.t.toFixed(1)}:`,
    });
    userContent.push({
      type: "image_url",
      image_url: { url: frame.dataUrl, detail: "low" },
    });
  }

  const synthesisBody = JSON.stringify({
    model: "gpt-4o",
    temperature: 0.4,
    response_format: { type: "json_schema", json_schema: REPORT_SCHEMA },
    messages: [
      { role: "system", content: buildCoachSystemPrompt(contexto) },
      { role: "user", content: userContent },
    ],
  });

  const res = await fetchWithRetry(
    () =>
      fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: synthesisBody,
      }),
    "síntesis",
  );

  if (!res.ok) {
    throw new Error(`Síntesis falló (${res.status}): ${await res.text()}`);
  }
  const data = await res.json();
  const raw = data.choices?.[0]?.message?.content;
  if (!raw) {
    throw new Error(
      `GPT-4o no devolvió contenido (finish_reason: ${data.choices?.[0]?.finish_reason ?? "desconocido"})`,
    );
  }
  const report = JSON.parse(raw) as FeedbackReport;

  // Sanea timestamps fuera de rango antes de pintar la línea de tiempo.
  report.items = report.items
    .map((item) => ({
      ...item,
      inicioSeg: Math.min(Math.max(item.inicioSeg, 0), duracion),
    }))
    .sort((a, b) => a.inicioSeg - b.inicioSeg);

  return report;
}
