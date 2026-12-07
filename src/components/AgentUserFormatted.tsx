import { memo, useMemo } from "react";

type Block =
  | { t: 0; text: string }
  | { t: 1; text: string }
  | { t: 2; label: string; rest: string }
  | { t: 3; items: string[] }
  | { t: 4; items: string[] };

function parseBlocks(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.split("\n");
  let para: string[] = [];
  let list: string[] | null = null;
  let listOrdered = false;

  const flushPara = () => {
    if (para.length) {
      out.push({ t: 0, text: para.join(" ") });
      para = [];
    }
  };
  const flushList = () => {
    if (list?.length) {
      out.push(listOrdered ? { t: 3, items: list } : { t: 4, items: list });
      list = null;
    }
  };

  for (let i = 0; i < lines.length && out.length < 200; i++) {
    const raw = lines[i].trim();
    if (!raw) { flushPara(); flushList(); continue; }

    // ordered: "1. " "1) " — fast check, no regex
    let n = 0;
    while (n < raw.length && raw.charCodeAt(n) >= 48 && raw.charCodeAt(n) <= 57) n++;
    if (n > 0 && n < 5 && (raw[n] === "." || raw[n] === ")") && raw[n + 1] === " ") {
      flushPara();
      const item = raw.slice(n + 2).trim();
      if (!list || !listOrdered) { flushList(); list = []; listOrdered = true; }
      if (list.length < 60 && item) list.push(item);
      continue;
    }
    // bullet: "- " "* " "• "
    const c0 = raw.charCodeAt(0);
    if ((c0 === 45 || c0 === 42 || c0 === 8226) && raw[1] === " ") {
      flushPara();
      const item = raw.slice(2).trim();
      if (!list || listOrdered) { flushList(); list = []; listOrdered = false; }
      if (list.length < 60 && item) list.push(item);
      continue;
    }
    flushList();

    // heading: short line ending in ":"
    if (raw.charCodeAt(raw.length - 1) === 58 && raw.length <= 48 && !raw.includes("  ")) {
      flushPara();
      out.push({ t: 1, text: raw });
      continue;
    }
    // "Label: rest" — short label before first colon
    const ci = raw.indexOf(":");
    if (ci > 0 && ci <= 26) {
      const label = raw.slice(0, ci);
      let ok = true;
      for (let k = 0; k < label.length; k++) {
        const c = label.charCodeAt(k);
        if (!((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 32 || c === 47 || c === 45 || c === 95)) { ok = false; break; }
      }
      if (ok) {
        flushPara();
        out.push({ t: 2, label: `${label}:`, rest: raw.slice(ci + 1).trim() });
        continue;
      }
    }
    para.push(raw);
    if (para.join(" ").length > 2000) flushPara();
  }
  flushPara();
  flushList();
  return out;
}

const AgentUserFormatted = memo(function AgentUserFormatted({ text }: { text: string }) {
  const blocks = useMemo(() => parseBlocks(text), [text]);
  return (
    <>
      {blocks.map((b, i) => {
        if (b.t === 1) return <p key={i} className="agent-user-heading">{b.text}</p>;
        if (b.t === 2) return <p key={i}>{b.label && <strong>{b.label} </strong>}{b.rest}</p>;
        if (b.t === 3) return <ol key={i} className="agent-user-list">{b.items.map((s, j) => <li key={j}>{s}</li>)}</ol>;
        if (b.t === 4) return <ul key={i} className="agent-user-list">{b.items.map((s, j) => <li key={j}>{s}</li>)}</ul>;
        return <p key={i}>{b.text}</p>;
      })}
    </>
  );
});

export default AgentUserFormatted;
