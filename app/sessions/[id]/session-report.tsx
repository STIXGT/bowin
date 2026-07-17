"use client";

import { useRouter } from "next/navigation";
import { ReportView } from "@/app/studio/studio-client";
import type { FeedbackReport, SessionContext } from "@/lib/types";

export function SessionReport({
  report,
  videoUrl,
  duration,
  context,
}: {
  report: FeedbackReport;
  videoUrl: string;
  duration: number;
  context: SessionContext;
}) {
  const router = useRouter();

  return (
    <ReportView
      report={report}
      videoUrl={videoUrl}
      videoBlob={null}
      duration={duration}
      onReset={() => router.push(`/studio?contexto=${context}`)}
    />
  );
}
