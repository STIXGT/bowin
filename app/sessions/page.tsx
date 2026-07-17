import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  CONTEXT_LABELS,
  type AnalysisSession,
  type SessionContext,
} from "@/lib/types";

const CONTEXT_ICONS: Record<SessionContext, string> = {
  canto: "🎤",
  pitch: "🚀",
  exposicion: "📊",
  profesor: "🧑‍🏫",
  creador: "🎬",
};

type SessionCard = Pick<
  AnalysisSession,
  | "id"
  | "context"
  | "title"
  | "status"
  | "duration_seconds"
  | "created_at"
  | "report"
>;

function formatDate(value: string) {
  return new Intl.DateTimeFormat("es-EC", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatDuration(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.floor(seconds % 60);
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

export default async function SessionsPage() {
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  if (!claimsData?.claims) redirect("/login?next=%2Fsessions");

  const { data, error } = await supabase
    .from("analysis_sessions")
    .select("id, context, title, status, duration_seconds, created_at, report")
    .order("created_at", { ascending: false });

  const sessions = (data ?? []) as SessionCard[];

  return (
    <main className="mx-auto flex w-full max-w-shell flex-1 flex-col px-4 pb-16 md:px-10">
      <header className="flex flex-wrap items-center justify-between gap-4 py-6">
        <Link
          href="/sessions"
          className="text-headline bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent"
        >
          Bowin
        </Link>
        <div className="flex items-center gap-3">
          <Link
            href="/studio"
            className="btn-gradient rounded-full px-5 py-2 text-sm font-semibold shadow-card"
          >
            + Crear sesión
          </Link>
          <form action="/auth/signout" method="post">
            <button
              type="submit"
              className="rounded-full border border-line bg-card px-4 py-2 text-sm font-medium text-ink-soft transition hover:border-primary hover:text-primary"
            >
              Salir
            </button>
          </form>
        </div>
      </header>

      <section className="pt-10">
        <p className="text-sm font-semibold uppercase tracking-wide text-primary">
          Tu progreso
        </p>
        <h1 className="mt-2 text-display">Tus sesiones</h1>
        <p className="mt-3 max-w-xl text-ink-soft">
          Vuelve a cualquier presentación para revisar el video, la
          transcripción y cada recomendación de tu coach.
        </p>
      </section>

      {error && (
        <p className="mt-8 rounded-lg bg-danger-soft px-4 py-3 text-danger">
          No se pudieron cargar tus sesiones. Inténtalo de nuevo.
        </p>
      )}

      {!error && sessions.length === 0 ? (
        <section className="mt-10 flex flex-col items-center rounded-xl border border-dashed border-line bg-card px-6 py-16 text-center shadow-card">
          <span className="text-5xl">🎬</span>
          <h2 className="mt-5 text-headline">Aún no tienes sesiones</h2>
          <p className="mt-2 max-w-md text-ink-soft">
            Graba o sube tu primera presentación para comenzar a construir tu
            historial de mejora.
          </p>
          <Link
            href="/studio"
            className="btn-gradient mt-7 rounded-xl px-7 py-3 font-semibold shadow-card"
          >
            Crear mi primera sesión
          </Link>
        </section>
      ) : (
        <section className="mt-10 grid gap-gutter sm:grid-cols-2 lg:grid-cols-3">
          {sessions.map((session) => {
            const ready = session.status === "completed" && session.report;
            const content = (
              <>
                <div className="flex items-start justify-between gap-3">
                  <span className="flex size-14 items-center justify-center rounded-xl bg-primary-soft text-3xl">
                    {CONTEXT_ICONS[session.context]}
                  </span>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      ready
                        ? "bg-success-soft text-success"
                        : session.status === "failed"
                          ? "bg-danger-soft text-danger"
                          : "bg-warning-soft text-warning"
                    }`}
                  >
                    {ready
                      ? "Analizada"
                      : session.status === "failed"
                        ? "Con error"
                        : "Procesando"}
                  </span>
                </div>
                <div>
                  <h2 className="text-headline">
                    {session.title ?? CONTEXT_LABELS[session.context]}
                  </h2>
                  <p className="mt-1 text-sm text-ink-soft">
                    {formatDate(session.created_at)} ·{" "}
                    {formatDuration(session.duration_seconds)}
                  </p>
                </div>
                <span className="mt-auto text-sm font-semibold text-primary">
                  {ready ? "Volver a ver el análisis →" : "Análisis no disponible"}
                </span>
              </>
            );

            return ready ? (
              <Link
                key={session.id}
                href={`/sessions/${session.id}`}
                className="group flex min-h-64 flex-col gap-5 rounded-xl border border-line bg-card p-6 shadow-card transition hover:-translate-y-1 hover:border-primary/30 hover:shadow-pop"
              >
                {content}
              </Link>
            ) : (
              <article
                key={session.id}
                className="flex min-h-64 flex-col gap-5 rounded-xl border border-line bg-card p-6 opacity-75 shadow-card"
              >
                {content}
              </article>
            );
          })}
        </section>
      )}
    </main>
  );
}
