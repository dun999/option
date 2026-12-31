import { useEffect, useState } from "react";

const routes = {
  Home: "/",
  Discover: "/market",
  Trade: "/market#trade",
  "Private Quotes": "/market#quotes",
  Portfolio: "/market#portfolio",
  Vault: "/market#vault",
} as const;
export type Tab = keyof typeof routes;
export type Dialog =
  | ""
  | "Choose market"
  | "Connect wallet"
  | "Unlock vault"
  | "Review offer"
  | "Leave early"
  | "Make a bid"
  | "Restore backup";

function activeTab({ pathname, hash }: Location): Tab {
  if (hash === "#markets") return "Discover";
  return (
    (Object.keys(routes) as Tab[]).find(
      (tab) => hash !== "" && routes[tab] === "/market" + hash,
    ) ?? (pathname === "/market" ? "Discover" : "Home")
  );
}

export function useNavigation(
  initial: "Home" | "Discover",
  busy: string,
  clearError: () => void,
) {
  const [tab, setTab] = useState<Tab>(initial);
  const [modal, setModal] = useState<Dialog>("");

  function navigate(tab: Tab) {
    const url = routes[tab];
    if (url !== location.pathname + location.search + location.hash)
      window.history.pushState(null, "", url);
    setTab(tab);
    setModal("");
    clearError();
    window.scrollTo(0, 0);
  }

  useEffect(() => {
    function route() {
      setTab(activeTab(location));
      setModal("");
      clearError();
      window.scrollTo(0, 0);
    }
    route();
    window.addEventListener("popstate", route);
    window.addEventListener("hashchange", route);
    return () => {
      window.removeEventListener("popstate", route);
      window.removeEventListener("hashchange", route);
    };
  }, [clearError]);

  useEffect(() => {
    function close(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) setModal("");
    }
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [busy]);
  return { tab, modal, setModal, navigate };
}
