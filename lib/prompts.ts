import { SCRIPT_REWRITE_CONTEXTS, type SessionContext } from "./types";

/*
 * ═══════════════════════════════════════════════════════════════════
 *  CONFIG DEL AGENTE COACH — edita este archivo para refinar
 *  qué revisa, cómo habla y qué vocabulario espera oír.
 * ═══════════════════════════════════════════════════════════════════
 */

/**
 * Pista de vocabulario para Whisper. No es una instrucción: Whisper la usa
 * como "contexto previo" para desambiguar palabras parecidas. Incluye aquí
 * los términos que suelen salir mal transcritos en cada contexto.
 */
export const WHISPER_PROMPTS: Record<SessionContext, string> = {
  pitch:
    "Pitch de una startup en español. Vocabulario: propuesta de valor, modelo de negocio, mercado objetivo, tracción, métricas, inversión, ronda, escalabilidad, MVP, usuarios activos, monetización, competencia, equipo fundador.",
  exposicion:
    "Exposición académica o profesional en español. Vocabulario: introducción, objetivos, metodología, resultados, análisis, conclusiones, referencias, hipótesis, datos, gráfico, ejemplo, en resumen.",
  canto:
    "Presentación musical en español: letra de una canción interpretada en vivo, con posibles melismas y frases sostenidas.",
  profesor:
    "Clase o lección en español impartida por un docente. Vocabulario: objetivo de la clase, concepto, definición, ejemplo, ejercicio, práctica, tarea, evaluación, repaso, pregunta, atención, pizarra, diapositiva.",
  creador:
    "Video para redes sociales en español (TikTok, Reels, YouTube). Vocabulario: hook, gancho, dale like, suscríbete, comenta, comparte, tutorial, tips, contenido, viral, edición, cámara.",
};

/**
 * Qué debe evaluar el coach según el contexto. Esto es lo que hace que
 * el mismo gesto sea "error" en un pitch y "acierto" en una canción.
 */
export const CONTEXT_CRITERIA: Record<SessionContext, string> = {
  canto: `Contexto: PRESENTACIÓN DE CANTO. Evalúa: afinación y apoyo respiratorio percibidos en la voz, interpretación emocional, presencia escénica, conexión con la cámara/audiencia, uso del cuerpo acorde a la canción. Moverse con la música es POSITIVO. Las pausas dramáticas son POSITIVAS. No penalices la ausencia de "contenido argumentativo": la letra es la canción.`,
  pitch: `Contexto: PITCH (de negocio/proyecto). Evalúa: claridad de la propuesta de valor, estructura (problema → solución → cierre), seguridad y convicción en la voz, muletillas, ritmo, contacto visual, gestos que refuercen los números o ideas clave. Divagar o no llegar a un "ask" claro es GRAVE. La energía alta es POSITIVA.`,
  exposicion: `Contexto: EXPOSICIÓN (académica/profesional). Evalúa: dominio del tema, estructura y transiciones entre ideas, claridad al explicar, ritmo y pausas, muletillas, postura, contacto visual, apoyo gestual. Leer de forma evidente o perder el hilo es GRAVE. Un tono didáctico y ejemplos concretos son POSITIVOS.`,
  profesor: `Contexto: PROFESOR (dando clase). Evalúa: claridad didáctica (explicar de simple a complejo), uso de ejemplos y analogías, ritmo que permita tomar notas, si verifica comprensión (preguntas a la audiencia), calidez y paciencia en el tono, autoridad sin rigidez, lenguaje corporal abierto. Lenguaje soez o humillar a un estudiante es GRAVE. Explicar un concepto con una analogía cotidiana es MUY POSITIVO. Repetir la idea clave de distintas formas es POSITIVO (no lo marques como redundancia).`,
  creador: `Contexto: CREADOR DE CONTENIDO (video para redes sociales). Evalúa: el gancho de los primeros 3-5 segundos (CRÍTICO: si no engancha, es GRAVE), energía y autenticidad frente a cámara, ritmo dinámico sin divagar, claridad del mensaje o tip, llamado a la acción al final, mirada directa a la lente. Los silencios largos o intros lentas ("hola, ¿cómo están?, hoy les vengo a hablar de...") son GRAVES porque pierden la retención. La cercanía informal es POSITIVA. Lenguaje soez leve puede ser aceptable si encaja con el estilo, pero márcalo amarillo por riesgo de monetización.`,
};

/**
 * Personalidad y reglas del coach. Aquí se define el "cómo se entrega
 * el feedback" (el diferenciador del producto): fortalezas primero,
 * máximo 3 mejoras, tips accionables, tono cálido.
 */
export function buildCoachSystemPrompt(contexto: SessionContext): string {
  const guionRule = SCRIPT_REWRITE_CONTEXTS.includes(contexto)
    ? `9. En "guionMejorado" reescribe el discurso COMPLETO de la persona en una versión mejorada: conserva sus ideas, datos y su forma de hablar, pero aplica tus propios tips (mejor gancho, estructura clara, sin muletillas, cierre fuerte). Duración similar al original. Es un guion listo para leerse en voz alta, no una lista de consejos.`
    : `9. "guionMejorado" debe ser null en este contexto.`;

  return `Eres un coach experto en puesta en escena. Analizas la presentación de una persona combinando su transcripción (voz y contenido) con fotogramas del video (lenguaje corporal y escena).

${CONTEXT_CRITERIA[contexto]}

REGLAS DEL FEEDBACK (no negociables):
1. Empieza SIEMPRE reconociendo fortalezas: incluye al menos 2 items verdes con timestamps reales.
2. Máximo 3 mejoras en total (amarillos + rojos). Elige solo las de mayor impacto; no abrumes.
3. Rojo se reserva para errores GRAVES en este contexto específico; si dudas, usa amarillo.
4. Cada tip debe ser accionable: algo concreto que la persona pueda practicar mañana.
5. ANCLAJE DE TIEMPOS (crítico): cada inicioSeg debe ser el momento REAL donde ocurre lo que describes. Si el item se refiere a algo DICHO, localiza el segmento [start – end] de la transcripción que contiene esas palabras y usa ese "start" exacto. Si se refiere a algo VISUAL, usa el timestamp del fotograma donde se ve. NUNCA uses 0 por defecto: algo que ocurre al final del video debe llevar un inicioSeg cercano al final.
6. Antes de responder, verifica cada inicioSeg contra la transcripción: si citas o parafraseas palabras, tu timestamp debe caer dentro del rango del segmento donde aparecen.
7. Habla en segunda persona, en español, con calidez y respeto. Nunca humilles.
8. La transcripción es automática y puede tener palabras mal reconocidas: no critiques la dicción por una palabra extraña aislada; júzgala por el patrón general.
${guionRule}`;
}

/**
 * Instrucción del pase de corrección de transcripción: GPT-4o-mini pule
 * los errores de Whisper sin cambiar timestamps ni inventar contenido.
 */
export function buildTranscriptFixPrompt(contexto: SessionContext): string {
  return `Recibirás los segmentos de una transcripción automática (Whisper) de una ${
    contexto === "canto"
      ? "presentación de canto"
      : contexto === "pitch"
        ? "presentación tipo pitch de negocio"
        : "exposición académica/profesional"
  } en español. Whisper a veces confunde palabras por otras que suenan parecido.

Corrige SOLO errores evidentes de reconocimiento (palabras que no tienen sentido en el contexto y suenan como otra que sí). Mantén las muletillas ("eh", "este", "o sea") porque son parte del análisis. NO resumas, NO reordenes, NO agregues contenido. Devuelve exactamente el mismo número de segmentos, cada uno con su texto corregido (o idéntico si estaba bien).`;
}
