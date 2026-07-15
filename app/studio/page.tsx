import type { SessionContext } from "@/lib/types";
import { StudioClient } from "./studio-client";

const VALID_CONTEXTS = [
  "canto",
  "pitch",
  "exposicion",
  "profesor",
  "creador",
] as const;

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ contexto?: string }>;
}) {
  const { contexto } = await searchParams;
  const initialContext: SessionContext = VALID_CONTEXTS.includes(
    contexto as SessionContext,
  )
    ? (contexto as SessionContext)
    : "exposicion";

  return <StudioClient initialContext={initialContext} />;
}
