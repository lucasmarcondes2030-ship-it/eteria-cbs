"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, getSupabase } from "@/lib/api";
import { ChatInterface } from "@/components/ChatInterface";
import { LoginScreen } from "@/components/LoginScreen";
import { NovaSenha } from "@/components/NovaSenha";
import { OnboardingEscritorio } from "@/components/OnboardingEscritorio";

type Me = { id: string; email: string | null; tenant_id: string | null; escritorio: string | null };
type Estado = { fase: "carregando" } | { fase: "login" } | { fase: "onboarding" } | { fase: "nova-senha" } | { fase: "app"; me: Me } | { fase: "erro"; mensagem: string };

export default function Home() {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" });
  // Quem chega pelo link de recuperação define a nova senha antes de entrar no chat.
  const recuperando = useRef(false);

  const carregar = useCallback(async () => {
    // Prévia da interface sem login, só no servidor de desenvolvimento (localhost:3000/?previa).
    if (process.env.NODE_ENV === "development" && window.location.search.includes("previa")) {
      const me = { id: "previa", email: "previa@eteria.local", tenant_id: "previa", escritorio: "Escritório Exemplo" };
      return setEstado({ fase: "app", me });
    }
    if (recuperando.current) return setEstado({ fase: "nova-senha" });
    try {
      const sb = await getSupabase();
      const { data } = await sb.auth.getSession();
      if (!data.session) return setEstado({ fase: "login" });
      const me = await api<Me>("/api/me");
      setEstado(me.tenant_id ? { fase: "app", me } : { fase: "onboarding" });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return setEstado({ fase: "login" });
      setEstado({ fase: "erro", mensagem: (e as Error).message });
    }
  }, []);

  useEffect(() => {
    let cancelar: (() => void) | undefined;
    carregar();
    getSupabase().then((sb) => {
      const { data } = sb.auth.onAuthStateChange((evento) => {
        if (evento === "PASSWORD_RECOVERY") {
          recuperando.current = true;
          setEstado({ fase: "nova-senha" });
        } else if (evento === "SIGNED_IN" || evento === "SIGNED_OUT") carregar();
      });
      cancelar = () => data.subscription.unsubscribe();
    });
    return () => cancelar?.();
  }, [carregar]);

  if (estado.fase === "carregando")
    return <div className="flex min-h-dvh items-center justify-center text-muted-grey">Carregando...</div>;
  if (estado.fase === "erro")
    return <div className="flex min-h-dvh items-center justify-center text-danger">{estado.mensagem}</div>;
  if (estado.fase === "login") return <LoginScreen />;
  if (estado.fase === "nova-senha")
    return (
      <NovaSenha
        aoConcluir={() => {
          recuperando.current = false;
          carregar();
        }}
      />
    );
  if (estado.fase === "onboarding") return <OnboardingEscritorio aoConcluir={carregar} />;
  return <ChatInterface email={estado.me.email} escritorio={estado.me.escritorio} />;
}
