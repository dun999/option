import { useEffect, useState } from "react";
import { ArrowRight, Check, Copy } from "lucide-react";
import type { State } from "../vault/model";

function Message({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      className="secondary"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          setCopied(true);
        } catch {
          window.prompt("Copy this code", code);
        }
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? "Copied" : "Copy code"}
    </button>
  );
}

export function Quotes({
  links,
  code,
  setCode,
  busy,
  load,
  newRequest,
}: {
  links: State["links"];
  code: string;
  setCode: (code: string) => void;
  busy: string;
  load: () => void;
  newRequest: () => void;
}) {
  return (
    <div className="columns">
      <section className="box">
        <h2>Open a code</h2>
        <p>
          Paste a request to answer it with a price, or a reply to your own
          request to review it.
        </p>
        <textarea
          placeholder="Paste private code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <button className="primary" onClick={load} disabled={!code || !!busy}>
          Open code <ArrowRight />
        </button>
      </section>
      <section className="box">
        <div className="title">
          <h2>Outbox</h2>
          <button className="textlink" onClick={newRequest}>
            New request
          </button>
        </div>
        <p>
          Send codes over a trusted channel. Anyone with a request code can read
          the request. Only the vault that asked can read a reply.
        </p>
        {links.map(({ label, code }, index) => (
          <div className="line" key={links.length - index}>
            <span>{label}</span>
            <Message code={code} />
          </div>
        ))}
      </section>
    </div>
  );
}
