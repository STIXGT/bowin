import Link from "next/link";

const CONTEXTS = [
  {
    id: "pitch",
    emoji: "🚀",
    title: "Pitch",
    description:
      "Convence a inversores o jurados: claridad de propuesta, seguridad y cierre con impacto.",
  },
  {
    id: "exposicion",
    emoji: "📊",
    title: "Exposición",
    description:
      "Clases, defensas y charlas: dominio del tema, ritmo y conexión con tu audiencia.",
  },
  {
    id: "canto",
    emoji: "🎤",
    title: "Canto",
    description:
      "Interpretación y presencia: afinación percibida, emoción y dominio del escenario.",
  },
  {
    id: "profesor",
    emoji: "🧑‍🏫",
    title: "Profesor",
    description:
      "Clases y lecciones: claridad didáctica, ejemplos, ritmo para tomar notas y conexión con estudiantes.",
  },
  {
    id: "creador",
    emoji: "🎬",
    title: "Creador de contenido",
    description:
      "Videos para redes: gancho de los primeros segundos, energía, retención y llamado a la acción.",
  },
] as const;

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-shell flex-1 flex-col px-4 md:px-10">
      <header className="flex items-center justify-between py-6">
        <span className="text-headline bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent">
          Bowin
        </span>
        <span className="rounded-full bg-primary-soft px-4 py-1.5 text-sm font-medium text-primary-strong">
          Coach escénico con IA
        </span>
      </header>

      <section className="flex flex-col items-center gap-6 pt-16 pb-12 text-center md:pt-24">
        <h1 className="text-display max-w-3xl text-balance">
          Presenta como si tuvieras un coach{" "}
          <span className="bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent">
            a tu lado
          </span>
        </h1>
        <p className="max-w-xl text-lg leading-7 text-ink-soft">
          Sube o graba tu presentación y recibe feedback momento a momento
          sobre tu voz, tu lenguaje corporal y tu dominio del tema. Primero lo
          que hiciste bien, después cómo mejorar.
        </p>
        <div className="flex items-center gap-3 text-sm font-medium text-ink-soft">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-success" /> Fortalezas
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-warning" /> A mejorar
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full bg-danger" /> Crítico
          </span>
        </div>
      </section>

      <section className="pb-section">
        <h2 className="pb-6 text-center text-sm font-medium uppercase tracking-wide text-ink-soft">
          Elige el contexto de tu presentación
        </h2>
        <div className="grid gap-gutter sm:grid-cols-2 lg:grid-cols-3">
          {CONTEXTS.map((ctx) => (
            <Link
              key={ctx.id}
              href={`/studio?contexto=${ctx.id}`}
              className="group flex flex-col gap-3 rounded-xl border border-line bg-card p-6 shadow-card transition hover:-translate-y-1 hover:shadow-pop"
            >
              <span className="text-3xl">{ctx.emoji}</span>
              <span className="text-headline">{ctx.title}</span>
              <p className="text-sm leading-6 text-ink-soft">
                {ctx.description}
              </p>
              <span className="mt-auto pt-2 text-sm font-semibold text-primary group-hover:text-secondary">
                Empezar sesión →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </main>
  );
}
