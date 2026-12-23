import "@fontsource-variable/inter";
import "@fontsource/ibm-plex-mono/500.css";
import "@fontsource-variable/space-grotesk";
import "./style.css";
import "./home.css";
import "./terminal.css";
import "./motion.css";
import Script from "next/script";
import MarketIcons from "./market-icons";
export const metadata = {
  title: "Option • Private markets on Stellar",
  description: "Confidential, fully backed options on Stellar Testnet.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(localStorage.getItem('option.motion')==='paused')document.documentElement.dataset.motion='paused';if(localStorage.getItem('option.appearance')==='light')document.documentElement.dataset.theme='light'}catch{}",
          }}
        />
      </head>
      <body>
        <MarketIcons />
        {children}
        <Script src="/zk/snarkjs.min.js" strategy="afterInteractive" />
      </body>
    </html>
  );
}
