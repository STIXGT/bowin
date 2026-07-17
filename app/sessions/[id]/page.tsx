import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { AnalysisSession } from "@/lib/types";
import { SessionReport } from "./session-report";

const MEDIA_BUCKET = "bowin-media";

export default async function SessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: claimsData } = await supabase.auth.getClaims();
  if (!claimsData?.claims) {
    redirect(`/login?next=${encodeURIComponent(`/sessions/${id}`)}`);
  }

  const { data, error } = await supabase
    .from("analysis_sessions")
    .select("*")
    .eq("id", id)
    .single();

  if (error || !data) notFound();
  const session = data as AnalysisSession;
  if (!session.report || session.status !== "completed") notFound();

  const { data: signed, error: signedError } = await supabase.storage
    .from(MEDIA_BUCKET)
    .createSignedUrl(session.video_path, 60 * 60);
  if (signedError || !signed) notFound();

  return (
    <main className="mx-auto flex w-full max-w-shell flex-1 flex-col px-4 md:px-10">
      <header className="flex flex-wrap items-center justify-between gap-4 py-6">
        <Link
          href="/sessions"
          className="text-headline bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent"
        >
          Bowin
        </Link>
        <Link
          href="/sessions"
          className="rounded-full border border-line bg-card px-4 py-2 text-sm font-medium text-ink-soft transition hover:border-primary hover:text-primary"
        >
          ← Todas las sesiones
        </Link>
      </header>

      <SessionReport
        report={session.report}
        videoUrl={signed.signedUrl}
        duration={session.duration_seconds}
        context={session.context}
      />
    </main>
  );
}
