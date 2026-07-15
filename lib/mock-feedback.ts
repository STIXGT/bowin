import type { FeedbackItem, FeedbackReport, SessionContext } from "./types";

/**
 * Respaldo para la demo: se usa cuando falta OPENAI_API_KEY o si el
 * pipeline falla en vivo. Los timestamps se reescalan a la duración
 * real del video para que la línea de tiempo siempre se vea bien.
 */
export function buildMockReport(
  context: SessionContext,
  durationSec: number,
): FeedbackReport {
  const demoLines = [
    "Hola a todos, gracias por estar aquí el día de hoy.",
    "Quiero contarles sobre un proyecto en el que hemos estado trabajando.",
    "El problema que resolvemos afecta a miles de personas cada día.",
    "Nuestra solución es simple, accesible y está lista para escalar.",
    "Gracias por su atención, con gusto respondo sus preguntas.",
  ];
  const segLen = Math.max(durationSec, 1) / demoLines.length;

  const base: FeedbackReport = {
    demo: true,
    transcript: demoLines.map((text, i) => ({
      start: Math.round(i * segLen * 10) / 10,
      end: Math.round((i + 1) * segLen * 10) / 10,
      text,
    })),
    resumen:
      context === "canto"
        ? "Tienes una presencia cálida y afinación estable en las secciones tranquilas. Con más apoyo respiratorio en los agudos y contacto visual sostenido, tu interpretación va a conectar mucho más."
        : context === "pitch"
          ? "Abres con energía y tu propuesta de valor se entiende. Si reduces las muletillas al explicar el modelo de negocio y sostienes la mirada al cierre, tu pitch gana mucha autoridad."
          : "Dominas el tema y tu estructura es clara. Trabajar el ritmo en la parte central y usar más las manos para enfatizar hará tu exposición más memorable.",
    items: ([
      {
        inicioSeg: 0.05,
        color: "verde",
        categoria: "escena",
        titulo: "Apertura con energía",
        tip: "Entraste con postura erguida y saludo directo a cámara. Mantén esa entrada: marca el tono de toda la presentación.",
      },
      {
        inicioSeg: 0.25,
        color: "verde",
        categoria: "voz",
        titulo: "Volumen claro y proyectado",
        tip: "Tu voz se escucha con confianza en el primer tercio. Sigue proyectando desde el diafragma como aquí.",
      },
      {
        inicioSeg: 0.45,
        color: "amarillo",
        categoria: "voz",
        titulo: "Ritmo acelerado en la parte central",
        tip: "Aquí hablas notablemente más rápido. Haz una pausa de 1 segundo después de cada idea clave: le da tiempo a la audiencia de procesar.",
      },
      {
        inicioSeg: 0.65,
        color: "rojo",
        categoria: "cuerpo",
        titulo: "Mirada fuera de la audiencia",
        tip: "Durante varios segundos miras hacia abajo o a un costado. Elige 3 puntos frente a ti y alterna la mirada entre ellos cada frase.",
      },
      {
        inicioSeg: 0.85,
        color: "verde",
        categoria: "contenido",
        titulo: "Cierre con mensaje claro",
        tip: "Terminas resumiendo la idea principal en una frase. Excelente: es lo que la audiencia se lleva a casa.",
      },
    ] satisfies FeedbackItem[]).map((item) => ({
      ...item,
      inicioSeg: Math.round(item.inicioSeg * Math.max(durationSec, 1) * 10) / 10,
    })),
  };
  return base;
}
