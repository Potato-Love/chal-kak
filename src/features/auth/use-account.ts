"use client";

import { useEffect, useState } from "react";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "../../lib/supabase/browser";

export type Account =
  | { status: "checking" | "signed-out" | "unconfigured" }
  | { status: "signed-in"; id: string; email?: string };

export function useAccount(): Account {
  const [account, setAccount] = useState<Account>({ status: "checking" });

  useEffect(() => {
    const client = getSupabaseBrowserClient();
    if (!client) return;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      setAccount(session?.user
        ? { status: "signed-in", id: session.user.id, email: session.user.email }
        : { status: "signed-out" });
    });
    return () => subscription.unsubscribe();
  }, []);

  return isSupabaseConfigured ? account : { status: "unconfigured" };
}
