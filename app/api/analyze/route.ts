import { buildMockReport } from "@/lib/mock-feedback";
import type {
  FeedbackReport,
  SessionContext,
  TranscriptSegment,
} from "@/lib/types";

export const maxDuration = 120;

interface Frame {
  t: number;
  dataUrl: string;
}

const CONTEXT_CRITERIA: Record<SessionContext, string> = {
  canto: `Contexto: PRESENTACIÓN DE CANTO. Evalúa: afinación y apoyo respiratorio percibidos en la voz, interpretación emocional, presencia escénica, conexión con la cámara/audiencia, uso del cuerpo acorde a la canción. Moverse con la música es POSITIVO. Las pausas dramáticas son POSITIVAS. No penalices la ausencia de "contenido argumentativo": la letra es la canción.`,
  pitch: `Contexto: PITCH (de negocio/proyecto). Evalúa: claridad de la propuesta de valor, estructura (problema → solución → cierre), seguridad y convicción en la voz, muletillas, ritmo, contacto visual, gestos que refuercen los números o ideas clave. Divagar o no llegar a un "ask" claro es GRAVE. La energía alta es POSITIVA.`,
  exposicion: `Contexto: EXPOSICIÓN (académica/profesional). Evalúa: dominio del tema, estructura y transiciones entre ideas, claridad al explicar, ritmo y pausas, muletillas, postura, contacto visual, apoyo gestual. Leer de forma evidente o perder el hilo es GRAVE. Un tono didáctico y ejemplos concretos son POSITIVOS.`,
};

const REPORT_SCHEMA = {
  name: "feedback_report",
  strict: true,
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["resumen", "items"],
    properties: {
      resumen: {
        type: "string",
        description:
          "Resumen motivador de 2-3 frases: empieza por la fortaleza principal, luego la mejora de mayor impacto.",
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
  const formData = await request.formData();
  const video = formData.get("video");
  const contexto = (formData.get("contexto") as SessionContext) || "exposicion";
  const duracion = Number(formData.get("duracion")) || 60;
  const frames: Frame[] = JSON.parse(
    (formData.get("frames") as string) || "[]",
  );

  const apiKey = process.env.OPENAI_API_KEY;

  if (!apiKey || !(video instanceof File)) {
    // Modo demo: sin key igual se puede demostrar el flujo completo.
    await new Promise((r) => setTimeout(r, 2500));
    const report = buildMockReport(contexto, duracion);
    report.demoReason = !apiKey
      ? "Falta OPENAI_API_KEY en .env.local"
      : "No llegó el archivo de video";
    return Response.json(report);
  }

  try {
    const transcript = await transcribe(video, apiKey);
    const report = await synthesize(
      { transcript, frames, contexto, duracion },
      apiKey,
    );
    report.transcript = transcript;
    return Response.json(report);
  } catch (error) {
    console.error("[analyze] pipeline falló, usando respaldo:", error);
    const report = buildMockReport(contexto, duracion);
    report.demoReason =
      error instanceof Error ? error.message : "Fallo desconocido del pipeline";
    return Response.json(report);
  }
}

async function transcribe(
  video: File,
  apiKey: string,
): Promise<TranscriptSegment[]> {
  const fd = new FormData();
  fd.append("file", video, video.name || "video.webm");
  fd.append("model", "whisper-1");
  fd.append("response_format", "verbose_json");
  fd.append("language", "es");

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: fd,
  });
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

  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4o",
      temperature: 0.4,
      response_format: { type: "json_schema", json_schema: REPORT_SCHEMA },
      messages: [
        {
          role: "system",
          content: `Eres un coach experto en puesta en escena. Analizas la presentación de una persona combinando su transcripción (voz y contenido) con fotogramas del video (lenguaje corporal y escena).

${CONTEXT_CRITERIA[contexto]}

REGLAS DEL FEEDBACK (no negociables):
1. Empieza SIEMPRE reconociendo fortalezas: incluye al menos 2 items verdes con timestamps reales.
2. Máximo 3 mejoras en total (amarillos + rojos). Elige solo las de mayor impacto; no abrumes.
3. Rojo se reserva para errores GRAVES en este contexto específico; si dudas, usa amarillo.
4. Cada tip debe ser accionable: algo concreto que la persona pueda practicar mañana.
5. Todos los inicioSeg deben estar entre 0 y la duración del video.
6. Habla en segunda persona, en español, con calidez y respeto. Nunca humilles.`,
        },
        { role: "user", content: userContent },
      ],
    }),
  });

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
