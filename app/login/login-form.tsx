"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function LoginForm({
  next,
  initialError,
}: {
  next: string;
  initialError?: string;
}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError ?? "");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState<"login" | "signup" | null>(null);

  async function authenticate(mode: "login" | "signup") {
    setLoading(mode);
    setError("");
    setMessage("");
    const supabase = createClient();

    const result =
      mode === "login"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({
            email,
            password,
            options: {
              emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
            },
          });

    setLoading(null);
    if (result.error) {
      setError(result.error.message);
      return;
    }

    if (result.data.session) {
      router.push(next);
      router.refresh();
      return;
    }

    setMessage("Revisa tu correo para confirmar la cuenta antes de continuar.");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void authenticate("login");
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-12">
      <Link
        href="/"
        className="mb-8 text-center text-headline bg-gradient-to-r from-primary to-secondary bg-clip-text text-transparent"
      >
        Bowin
      </Link>
      <section className="rounded-xl border border-line bg-card p-7 shadow-pop">
        <h1 className="text-headline text-center">Entra a tu estudio</h1>
        <p className="mt-2 text-center text-sm leading-6 text-ink-soft">
          Guarda tus sesiones y analiza archivos de forma privada.
        </p>

        <form className="mt-7 grid gap-5" onSubmit={submit}>
          <label className="grid gap-2 text-sm font-medium">
            Correo electrónico
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="rounded-md border border-line bg-white px-4 py-3 outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
          </label>
          <label className="grid gap-2 text-sm font-medium">
            Contraseña
            <input
              type="password"
              autoComplete="current-password"
              required
              minLength={6}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="rounded-md border border-line bg-white px-4 py-3 outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
            />
          </label>

          {error && (
            <p className="rounded-md bg-danger-soft px-4 py-3 text-sm text-danger">
              {error}
            </p>
          )}
          {message && (
            <p className="rounded-md bg-success-soft px-4 py-3 text-sm text-success">
              {message}
            </p>
          )}

          <button
            type="submit"
            disabled={loading !== null}
            className="rounded-md btn-gradient px-5 py-3 font-semibold shadow-card disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading === "login" ? "Entrando…" : "Iniciar sesión"}
          </button>
          <button
            type="button"
            disabled={loading !== null}
            onClick={() => void authenticate("signup")}
            className="rounded-md border border-primary px-5 py-3 font-semibold text-primary transition hover:bg-primary-soft disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading === "signup" ? "Creando cuenta…" : "Crear cuenta"}
          </button>
        </form>
      </section>
    </main>
  );
}
