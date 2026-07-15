export type SessionContext = "canto" | "pitch" | "exposicion";

export const CONTEXT_LABELS: Record<SessionContext, string> = {
  canto: "Presentación de canto",
  pitch: "Pitch",
  exposicion: "Exposición",
};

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
  /** true cuando se devolvió el respaldo demo (sin OPENAI_API_KEY o por fallo) */
  demo?: boolean;
  /** Por qué se usó el respaldo (para mostrarlo en la UI y no confundir) */
  demoReason?: string;
}
