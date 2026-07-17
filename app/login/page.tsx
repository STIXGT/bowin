import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { LoginForm } from "./login-form";

function safeNext(value?: string) {
  return value?.startsWith("/") && !value.startsWith("//")
    ? value
    : "/sessions";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const next = safeNext(params.next);
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();

  if (data?.claims) redirect(next);

  return <LoginForm next={next} initialError={params.error} />;
}
