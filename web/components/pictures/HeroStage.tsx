"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { DESK_LABEL } from "./DeskPicture";
import { PROOF_ID } from "./ProofPicture";
import "@/styles/components/hero-stage.css";

type StepState = "done" | "active" | "todo";
type StampTone = "done" | "inhand" | "turn";

interface HeroFirm {
  id: "hp" | "ng" | "mc";
  name: string;
  shortName: string;
  accent: string;
  accentInk: string;
  accentSoft: string;
  dot: string;
  font: string;
  domain: string;
  entity: string;
  filing: string;
  stamp: string;
  stampTone: StampTone;
  steps: { label: string; state: StepState }[];
  rows: { label: string; value: string; brand?: boolean }[];
}

const HERO_FIRMS: HeroFirm[] = [
  {
    id: "hp",
    name: "Harbor & Pine CPA",
    shortName: "Harbor & Pine",
    accent: "#1D4E63",
    accentInk: "#153D4F",
    accentSoft: "#E7F2F7",
    dot: "#4FA1C2",
    font: "'Lora', Georgia, serif",
    domain: "filings.harborpine.com",
    entity: "Two Sisters Bakery LLC",
    filing: "New Jersey LLC Formation + EIN",
    stamp: "Filed · cert saved",
    stampTone: "done",
    steps: [
      { label: "Client texted", state: "done" },
      { label: "You approved", state: "done" },
      { label: "Filed with NJ", state: "done" },
    ],
    rows: [
      { label: "Official portal", value: "NJ Division of Revenue & IRS" },
      { label: "Client sees", value: "Harbor & Pine CPA", brand: true },
      { label: "Filing record", value: "Certificate & EIN letter saved" },
    ],
  },
  {
    id: "ng",
    name: "Northgate Payroll",
    shortName: "Northgate",
    accent: "#C2410C",
    accentInk: "#9A3412",
    accentSoft: "#FCEEE8",
    dot: "#E36B36",
    font: "'Montserrat', 'Helvetica Neue', Arial, sans-serif",
    domain: "filings.northgate.co",
    entity: "Orchard Lane Inc.",
    filing: "Payroll Registration (NJ-REG)",
    stamp: "Submitted · live",
    stampTone: "inhand",
    steps: [
      { label: "Client texted", state: "done" },
      { label: "You approved", state: "done" },
      { label: "Filed with NJ", state: "active" },
    ],
    rows: [
      { label: "Official portal", value: "NJ Business Registration" },
      { label: "Client sees", value: "Northgate Payroll", brand: true },
      { label: "Filing record", value: "Submission receipt saved" },
    ],
  },
  {
    id: "mc",
    name: "Meridian CFO",
    shortName: "Meridian CFO",
    accent: "#4B366B",
    accentInk: "#3A2854",
    accentSoft: "#F1ECF7",
    dot: "#9D85C4",
    font: "'Lora', Georgia, serif",
    domain: "filings.meridiancfo.com",
    entity: "Hudson Ledger LLC",
    filing: "New York LLC Formation + EIN",
    stamp: "Proof ready",
    stampTone: "turn",
    steps: [
      { label: "Client texted", state: "done" },
      { label: "You approve", state: "active" },
      { label: "Filed with NY", state: "todo" },
    ],
    rows: [
      { label: "Official portal", value: "NYS Dept. of State & IRS" },
      { label: "Client sees", value: "Meridian CFO", brand: true },
      { label: "Filing record", value: "Every fee checked before paying" },
    ],
  },
];

function FirmEmblem({ id }: { id: HeroFirm["id"] }): ReactNode {
  if (id === "hp") {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        className="hst-emblem"
        src="/cofile/example-firm/harbor-pine-symbol.svg"
        width={20}
        height={20}
        alt=""
      />
    );
  }
  if (id === "ng") {
    return (
      <svg className="hst-emblem" width={16} height={20} viewBox="0 0 20 26" aria-hidden="true" focusable="false">
        <g fill="#C2410C">
          <rect x="1" y="3" width="4" height="21" />
          <rect x="15" y="3" width="4" height="21" />
          <path d="M1 3h5.2L19 19.6V24h-4.6L1 7.4Z" />
        </g>
      </svg>
    );
  }
  return (
    <svg className="hst-emblem" width={20} height={20} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke="#4B366B" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="8.5" />
        <ellipse cx="12" cy="12" rx="3.8" ry="8.5" />
        <line x1="3.5" y1="12" x2="20.5" y2="12" />
      </g>
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <path d="M2.2 6.3 4.8 8.9 9.8 3.3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <rect x="2.2" y="5.4" width="7.6" height="5.2" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.2" />
      <path d="M3.9 5.4V3.9a2.1 2.1 0 0 1 4.2 0v1.5" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function HeroStage() {
  const [index, setIndex] = useState(0);
  const [locked, setLocked] = useState(false);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (locked || hovered) return;
    if (typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      setIndex((i) => (i + 1) % HERO_FIRMS.length);
    }, 6500);
    return () => window.clearInterval(id);
  }, [locked, hovered]);

  const firm = HERO_FIRMS[index]!;
  const vars = {
    "--hf-accent": firm.accent,
    "--hf-accent-ink": firm.accentInk,
    "--hf-accent-soft": firm.accentSoft,
    "--hf-font": firm.font,
  } as CSSProperties;

  const choose = (i: number) => {
    setIndex(i);
    setLocked(true);
  };

  return (
    <figure className="hst-fig" aria-label="Interactive white-label filing proof showcase">
      <div
        className="hst"
        style={vars}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <div className="hst-top">
          <div className="hst-tabs" role="group" aria-label="Preview under a firm's name">
            {HERO_FIRMS.map((f, i) => {
              const active = i === index;
              return (
                <button
                  key={f.id}
                  type="button"
                  className={active ? "hst-tab is-active" : "hst-tab"}
                  aria-pressed={active}
                  onClick={() => choose(i)}
                >
                  <span className="hst-tab-dot" style={{ background: f.dot }} aria-hidden="true" />
                  <span className="hst-tab-full">{f.name}</span>
                  <span className="hst-tab-short" aria-hidden="true">{f.shortName}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="hst-card sheet" data-firm={firm.id}>
          <div className="hst-stripe" aria-hidden="true" />
          <div className="hst-portal">
            <div className="hst-brand">
              <FirmEmblem id={firm.id} />
              <span className="hst-firm-name">{firm.name}</span>
            </div>
            <span className="hst-domain">
              <LockIcon />
              <span>{firm.domain}</span>
            </span>
          </div>

          <div className="hst-body" key={firm.id}>
            <div className="hst-head">
              <div className="hst-head-text">
                <p className="hst-entity">{firm.entity}</p>
                <p className="hst-filing">{firm.filing}</p>
              </div>
              <span className={`hst-stamp is-${firm.stampTone}`}>
                <span className="hst-stamp-dot" aria-hidden="true" />
                <span>{firm.stamp}</span>
              </span>
            </div>

            <ol className="hst-rail" aria-label="Filing progress">
              {firm.steps.map((step, sIdx) => {
                const next = firm.steps[sIdx + 1];
                const lineDone = step.state === "done" && next && next.state !== "todo";
                return (
                  <li key={step.label} className={`hst-step is-${step.state}${lineDone ? " is-line-done" : ""}`}>
                    <span className="hst-node" aria-hidden="true">
                      {step.state === "done" ? <CheckIcon /> : step.state === "active" ? <span className="hst-node-core" /> : null}
                    </span>
                    <span className="hst-step-label">{step.label}</span>
                  </li>
                );
              })}
            </ol>

            <dl className="hst-ledger">
              {firm.rows.map((row) => (
                <div key={row.label} className="hst-row">
                  <dt>{row.label}</dt>
                  <dd className={row.brand ? "is-brand" : undefined}>
                    {row.brand ? <span className="hst-brand-dot" aria-hidden="true" /> : null}
                    <span>{row.value}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        <div className="hst-foot">
          <span className="hst-behind">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="hst-co-mark"
              src="/cofile/identity/cofile-mark-small-brass.svg"
              width={34}
              height={14}
              alt="CoFile"
            />
            <span>Filed behind the scenes by CoFile</span>
          </span>
          <span className="hst-sees">
            Your client only sees <strong>{firm.name}</strong>
          </span>
        </div>
      </div>

      <figcaption className="hst-cap">
        <span>{DESK_LABEL}</span>
        <a className="hst-proof-link" href={`#${PROOF_ID}`}>
          Inspect sample proof <span aria-hidden="true">&darr;</span>
        </a>
      </figcaption>
    </figure>
  );
}
