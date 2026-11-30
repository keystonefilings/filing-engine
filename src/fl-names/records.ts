/**
 * Florida's corporate data files, as the Division of Corporations publishes them for public download
 * (dos.sunbiz.org/data-definitions/cor.html, read Nov 30): fixed-length ASCII records of 1440 characters,
 * no header, the same layout in the daily files (doc/cor/yyyymmddc.txt, each work day's new filings) and
 * the quarterly full file (doc/quarterly/cor/cordata.zip, ten parts). Only the fields a name check needs
 * are read here; the officer and agent fields (people's names) are left alone.
 *
 *   1  Corporation Number   1   12   the document number
 *   2  Corporation Name     13  192
 *   3  Status               205 1    "A" active, "I" inactive
 *   4  Filing Type          206 15   DOMP, DOMNP, FORP, FORNP, DOMLP, FORLP, FLAL, FORL, NPREG, TRUST, AGENT
 *  17  File Date            473 8    MMDDYYYY (the formation filing; can be a future effective date)
 */
export const FL_RECORD_LENGTH = 1440;

export const FL_FILING_TYPES: Record<string, string> = {
  DOMP: "Domestic Profit", DOMNP: "Domestic Non-Profit", FORP: "Foreign Profit", FORNP: "Foreign Non-Profit",
  DOMLP: "Domestic Limited Partnership", FORLP: "Foreign Limited Partnership", FLAL: "Florida Limited Liability Co.",
  FORL: "Foreign Limited Liability Co.", NPREG: "Non-Profit, Registration", TRUST: "Declaration of Trust",
  AGENT: "Designation of Registered Agent",
};

export interface FlEntity {
  docNumber: string;
  name: string;
  /** flNameKey(name): equal keys are names Florida doesn't treat as distinguishable. */
  key: string;
  status: "A" | "I";
  filingType: string;
  /** YYYY-MM-DD, when the record carries a valid one. */
  fileDate?: string;
}

/** MMDDYYYY to YYYY-MM-DD, or undefined. */
function isoDate(mmddyyyy: string): string | undefined {
  const m = /^(\d{2})(\d{2})(\d{4})$/.exec(mmddyyyy);
  if (!m) return undefined;
  const [, mm, dd, yyyy] = m;
  const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.getUTCMonth() + 1 !== Number(mm) ? undefined : `${yyyy}-${mm}-${dd}`;
}

/**
 * One record, or null for a row that doesn't line up (the state's own guide: "a file may include one or more
 * rows that don't line up properly", from a special character or a line break inside a field).
 */
export function parseCorRecord(line: string): FlEntity | null {
  const l = line.replace(/\r$/, "");
  if (l.length !== FL_RECORD_LENGTH) return null;
  const docNumber = l.slice(0, 12).trim();
  const name = l.slice(12, 204).trim();
  const status = l.slice(204, 205);
  const filingType = l.slice(205, 220).trim();
  if (!/^[A-Z0-9]{6,12}$/.test(docNumber) || !name || (status !== "A" && status !== "I") || !/^[A-Z]{2,15}$/.test(filingType)) return null;
  const key = flNameKey(name);
  if (!key) return null;
  const fileDate = isoDate(l.slice(472, 480));
  return { docNumber, name, key, status, filingType, ...(fileDate ? { fileDate } : {}) };
}

/**
 * Endings that are a "suffix" in s.605.0112(1)(b) and s.607.0401: an entity type, however written. Compared
 * as whole words at the end of the name, after "L.L.C." and "P.A." are read as one word.
 */
const SUFFIXES = [
  "PROFESSIONAL LIMITED LIABILITY COMPANY", "LIMITED LIABILITY LIMITED PARTNERSHIP", "LIMITED LIABILITY PARTNERSHIP",
  "LIMITED LIABILITY COMPANY", "LIMITED LIABILITY CO", "LIMITED PARTNERSHIP", "PROFESSIONAL ASSOCIATION", "PROFESSIONAL CORPORATION",
  "LIMITED COMPANY", "CORPORATION", "INCORPORATED", "COMPANY", "LIMITED", "CHARTERED",
  "PLLC", "LLLP", "LLC", "LLP", "LC", "LP", "PA", "PC", "PL", "INC", "CORP", "CO", "LTD",
].map((s) => s.split(" ")).sort((a, b) => b.length - a.length);
/** Articles and "and" (with "&" read as "and") don't distinguish a name. */
const IGNORED = new Set(["A", "AN", "THE", "AND"]);

/** Singular, plural and possessive forms of a word share one stem ("SPORT", "SPORTS", "SPORT'S", "SPORTS'"). */
function stem(word: string): string {
  if (word.length <= 3 || /\d/.test(word)) return word;
  let w = word;
  if (w.endsWith("IES")) w = `${w.slice(0, -3)}Y`;
  else if (w.endsWith("S") && !w.endsWith("SS")) w = w.slice(0, -1);
  if (w.length > 3 && w.endsWith("E")) w = w.slice(0, -1); // "HOUSES" and "HOUSE", "BOXES" and "BOX"
  return w;
}

/**
 * A name reduced to what distinguishes it on Florida's records. s.605.0112(1)(b) (LLCs, 2025 text) and
 * s.607.0401 (corporations): "A name that is different from the name of another entity or filing due to any
 * of the following is not considered distinguishable: 1. A suffix. 2. A definite or indefinite article.
 * 3. The word 'and' and the symbol '&.' 4. The singular, plural, or possessive form of a word. 5. A
 * punctuation mark or a symbol." Spaces are ignored too, so "SUN SHINE" and "SUNSHINE" meet: a key errs
 * toward showing a possible conflict, which a person then judges. The examiner has the last word.
 */
export function flNameKey(name: string): string {
  const upper = name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toUpperCase()
    .replace(/&/g, " AND ").replace(/['’‘`´]/g, "");
  const raw = upper.split(/[^A-Z0-9]+/).filter(Boolean);
  // "L.L.C.", "P.A." and "A.B.C." read as one word.
  const words: string[] = [];
  for (let i = 0; i < raw.length;) {
    if (/^[A-Z]$/.test(raw[i]!) && /^[A-Z]$/.test(raw[i + 1] ?? "")) {
      let w = "";
      while (i < raw.length && /^[A-Z]$/.test(raw[i]!)) w += raw[i++];
      words.push(w);
    } else words.push(raw[i++]!);
  }
  for (let again = true; again && words.length > 1;) {
    again = false;
    for (const s of SUFFIXES) {
      if (words.length > s.length && s.every((w, k) => words[words.length - s.length + k] === w)) {
        words.splice(words.length - s.length);
        again = true;
        break;
      }
    }
  }
  // "A" beside "and" or another initial is an initial ("A & B Group"), not the article.
  const initial = (i: number) => words[i] === "A" && [words[i - 1], words[i + 1]].some((n) => n === "AND" || (n !== undefined && n.length === 1));
  return words.filter((w, i) => !IGNORED.has(w) || initial(i)).map(stem).join("");
}
