import { useCallback, useEffect, useRef, useState } from "react";

function errorMessage(cause: unknown) {
  if (!(cause instanceof Error)) return "Unable to complete this action";
  if (cause.message.startsWith("Simulation"))
    return "Contract rejected this action. Check your funds, quote deadline and vault status.";
  if (cause.message.startsWith("Account not found"))
    return "This account has no test XLM yet. Choose Fund XLM in Vault, then retry.";
  return cause.message.slice(0, 180);
}

export function useTask() {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const clearError = useCallback(() => setError(""), []);
  const running = useRef(false);
  useEffect(() => {
    if (!toast) return;
    const timeout = setTimeout(() => setToast(""), 5000);
    return () => clearTimeout(timeout);
  }, [toast]);

  async function run(label: string, action: () => Promise<void>) {
    // Button disabling applies on the next render. Guard this tick as well.
    if (running.current) return;
    running.current = true;
    setBusy(label);
    setError("");
    setToast("");
    try {
      await action();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      running.current = false;
      setBusy("");
    }
  }
  return { run, busy, setBusy, error, setError, clearError, toast, setToast };
}
