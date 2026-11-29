"use client";

import { useId, useState } from "react";
import { HeroDesk } from "./DeskPicture";
import { FIRMS, HarborPineSymbol, NorthgateSymbol } from "./examples";

const MERIDIAN = "#4B366B";

function MeridianSymbol({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <g fill="none" stroke={MERIDIAN} strokeWidth="1.5" strokeLinecap="round">
        <circle cx="12" cy="12" r="8.5" />
        <ellipse cx="12" cy="12" rx="3.8" ry="8.5" />
        <path d="M3.5 12h17" />
      </g>
    </svg>
  );
}

const EXAMPLES = [
  { id: "hp", name: FIRMS.hp.name, label: "Harbor & Pine", accent: FIRMS.hp.color, dot: "#66AFCB", Mark: HarborPineSymbol },
  { id: "ng", name: FIRMS.ng.name, label: "Northgate", accent: FIRMS.ng.color, dot: "#E98450", Mark: NorthgateSymbol },
  { id: "mc", name: "Meridian CFO", label: "Meridian CFO", accent: MERIDIAN, dot: "#AB94D2", Mark: MeridianSymbol },
];

/** Visitors can preview the same filing in three brands without losing their place in the example. */
export function HeroStage({ name, proofHref }: { name: string; proofHref: string }) {
  const group = useId();
  const [selected, setSelected] = useState(0);
  const firm = EXAMPLES[selected]!;

  const picker = (
    <fieldset className="phero-firms">
      <legend className="sr-only">Preview under an example firm’s name</legend>
      {EXAMPLES.map((option, index) => (
        <label key={option.id} className="phero-firm">
          <input className="sr-only" type="radio" name={group} aria-label={option.name}
            checked={selected === index} onChange={() => setSelected(index)} />
          <span className="phero-firm-option"><i aria-hidden="true" style={{ background: option.dot }} />{option.label}</span>
        </label>
      ))}
    </fieldset>
  );

  return <HeroDesk name={name} firm={firm.name} mark={<firm.Mark size={24} />} accent={firm.accent} picker={picker} proofHref={proofHref} />;
}
