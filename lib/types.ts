export type SessionContext =
  | "canto"
  | "pitch"
  | "exposicion"
  | "profesor"
  | "creador";

export const CONTEXT_LABELS: Record<SessionContext, string> = {
  canto: "Canto",
  pitch: "Pitch",
  exposicion: "Exposición",
  profesor: "Profesor",
  creador: "Creador de contenido",
};

/** Contextos donde se genera el "guion mejorado" a partir de lo que dijiste */
export const SCRIPT_REWRITE_CONTEXTS: SessionContext[] = [
  "pitch",
  "exposicion",
  "creador",
];

export type FeedbackColor = "verde" | "amarillo" | "rojo";

export type FeedbackCategory = "cuerpo" | "voz" | "contenido" | "escena";

export const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  cuerpo: "Lenguaje corporal",
  voz: "Voz",
  contenido: "Contenido",
  escena: "Escena",
};

export interface FeedbackItem {
  /** Segundo del video donde ocurre */
  inicioSeg: number;
  color: FeedbackColor;
  categoria: FeedbackCategory;
  titulo: string;
  /** Tip accionable: qué hacer distinto (o seguir haciendo) */
  tip: string;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface FeedbackReport {
  resumen: string;
  items: FeedbackItem[];
  /** Transcripción con timestamps para la vista sincronizada */
  transcript?: TranscriptSegment[];
  /** Reescritura mejorada del discurso (solo en SCRIPT_REWRITE_CONTEXTS) */
  guionMejorado?: string | null;
  /** true cuando se devolvió el respaldo demo (sin OPENAI_API_KEY o por fallo) */
  demo?: boolean;
  /** Por qué se usó el respaldo (para mostrarlo en la UI y no confundir) */
  demoReason?: string;
}

export interface AnalysisSession {
  id: string;
  user_id: string;
  context: SessionContext;
  title: string | null;
  status: "processing" | "completed" | "failed";
  duration_seconds: number;
  video_path: string;
  report: FeedbackReport | null;
  created_at: string;
  updated_at: string;
}
