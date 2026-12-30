import {
  ChartNoAxesCombined,
  ArrowRightLeft,
  MessagesSquare,
  BriefcaseBusiness,
  Vault,
  Wallet,
} from "lucide-react";
import { Brand, Network, Appearance } from "./landing";
import type { Tab } from "./use-navigation";
import { short } from "./download";

const tabs = [
  ["Discover", ChartNoAxesCombined],
  ["Trade", ArrowRightLeft],
  ["Private Quotes", MessagesSquare],
  ["Portfolio", BriefcaseBusiness],
  ["Vault", Vault],
] as const;
export function AppHeader({
  tab,
  navigate,
  address,
  goVault,
}: {
  tab: Tab;
  navigate: (tab: Tab) => void;
  address?: string;
  goVault: () => void;
}) {
  return (
    <header className="appheader">
      <div className="headerInner">
        <Brand go={() => navigate("Home")} />
        <nav aria-label="App" className="appnav">
          {tabs.map(([t, Icon]) => {
            return (
              <button
                className={tab === t ? "active" : ""}
                key={t}
                onClick={() => navigate(t)}
              >
                <Icon size={20} />
                <span>
                  {t === "Discover" ? (
                    "Markets"
                  ) : t === "Private Quotes" ? (
                    <>
                      <span className="longLabel">Private </span>Quotes
                    </>
                  ) : (
                    t
                  )}
                </span>
              </button>
            );
          })}
        </nav>
        <div className="tools">
          <Network />
          <Appearance />
          <button
            className={address ? "walletButton connected" : "walletButton"}
            onClick={goVault}
          >
            <Wallet size={17} />
            {address ? short(address) : "Connect wallet"}
          </button>
        </div>
      </div>
    </header>
  );
}
