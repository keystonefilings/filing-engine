# Florida name check, from the state's bulk data

Sunbiz's name search (search.sunbiz.org) refuses automated browsers: its Cloudflare check never clears,
from our machines or from Steel's (Nov 30). Florida publishes the same records for public use as bulk
data files, so the engine keeps its own index of every entity name on Florida's records and checks a name
against it before a Florida filing starts (`src/fl-names`).

## Where the data comes from
The Division of Corporations' Data Downloads (dos.fl.gov, Sunbiz > Other Services > Data Downloads),
read Nov 30:
- **SFTP** `sftp.floridados.gov`, user `Public`, with the password the state publishes on its Daily Data
  page for public use. The same files are offered "through your browser" on that host's Data Access
  Portal (behind a Cloudflare check); the engine uses SFTP (port 22), which has none.
- **Quarterly full file** `doc/quarterly/cor/cordata.zip`: everything on record, generated in January,
  April, July and October; ten text files inside, one per last digit of the document number. Large.
- **Daily files** `doc/cor/yyyymmddc.txt`: each work day's new filings (about 2,400 rows a day in
  November 2026).
- **Layout** (dos.sunbiz.org/data-definitions/cor.html): fixed-length ASCII records of 1,440 characters,
  no header, the same in both. Read here: document number (1, 12), name (13, 192), status (205: A or I),
  filing type (206, 15: DOMP, DOMNP, FORP, FORNP, DOMLP, FORLP, FLAL, FORL, NPREG, TRUST, AGENT), file
  date (473, MMDDYYYY). The officer and agent fields, which hold people's names, are not read or kept.
  The state warns that a row may not line up (a stray character or line break); such rows are skipped
  and counted.

## How a name is compared
s.605.0112(1)(b) (LLCs, 2025 text; s.607.0401 says the same for corporations): a name must be
distinguishable from every other entity or filing on record, except fictitious names, general
partnership registrations and LLP statements, and "a name that is different ... due to any of the
following is not considered distinguishable: 1. A suffix. 2. A definite or indefinite article. 3. The
word 'and' and the symbol '&.' 4. The singular, plural, or possessive form of a word. 5. A punctuation
mark or a symbol."

`flNameKey` reduces a name to what distinguishes it: entity endings at the end (LLC, L.L.C., Limited
Liability Company, Inc., Corp., Co., P.A., LP ...), "a", "an", "the" and "and"/"&", plural and possessive
endings, punctuation and spacing. So "Tallahassee Sport, Inc.", "Tallahassee Sports, LLC" and
"Tallahassee's Sports, LP" (the Division's own example) share one key. Spacing is ignored too, which
errs toward showing a possible conflict for a person to judge.

- **Taken**: an *active* entity has the same key. The run stops before anything is entered at Sunbiz,
  as `name_unavailable`, and the existing name-resolution flow offers alternatives (now checked against
  the index too).
- **Free, with a warning**: only an *inactive* entity has it. The examiner may still refuse it; the run
  goes on and notes it.
- **Free**: nothing on record. The run notes the date the index runs to.
- **Not checked**: the index hasn't been loaded. The run notes it and goes on; the examiner decides, as
  before.

The index runs a day or so behind the state, and a renamed or dissolved entity only changes in it with
the next quarterly file (the daily corporate files carry new filings; the events files, not read yet,
carry name changes and dissolutions). The state's examiner always has the last word.

## Setting it up
1. Set on the worker (and anywhere `npm run fl-names` runs): `DATABASE_URL`, `FL_DATA_SFTP_PASSWORD`
   (the published public password), and optionally `FL_DATA_SFTP_HOST`, `FL_DATA_SFTP_USER`.
2. First load: `npm run fl-names -- sync`. It copies cordata.zip (about 1.8 GB) to disk, imports the copy
   into the `fl_entity_names` table, then does the same for the daily files since. About 47,000 rows a second
   into a local Postgres; expect several million rows (all of Florida's entities, active and inactive). With
   `FL_NAMES_ACTIVE_ONLY=true` only active ones are kept (a smaller table, no inactive warnings).
3. Keep it current: `FL_NAMES_SYNC=true` on the worker. It looks for new files two minutes after start
   and then every `FL_NAMES_SYNC_EVERY_MS` (6 hours), loading a new quarterly file when one appears.
   Only one process syncs at a time (a Postgres advisory lock).
4. Check: `npm run fl-names -- status`, and `npm run fl-names -- check "Some Name LLC"`.

**Reading the zip**: the parts inside cordata.zip are Deflate64-compressed (method 9), which Node's zlib
(and unzipper) cannot inflate; both first syncs died exactly there, with `Z_DATA_ERROR "too many length or
distance symbols"`, after a clean 1.8 GB copy. 7-Zip reads Deflate64, so a zip on disk is unpacked with 7z
(p7zip-full, in the image): each part streams out of `7z x -so` straight into the import, and nothing
decompressed is written to disk.

**The copy** (`src/fl-names/download.ts`, `sftp.ts`). The state's server drops the connection partway through
the large file: both first production syncs lost it half a second after opening cordata.zip, while it was
being read straight into the import. So files are copied to `FL_NAMES_DOWNLOAD_DIR` (default
`<tmp>/fl-names`, on the machine's own disk) before anything is imported:
- 8 MB at a time, in 30 KiB reads with 8 in flight. When the connection drops, the bytes already received are
  kept, a new connection is made and the copy goes on from there; the log says where (`connection lost at
  412 MB of 1793 MB ...; reconnecting`). Progress is logged every 100 MB.
- A read that gets nothing for 60 seconds is abandoned and retried. After 8 tries in a row that bring no new
  bytes (backing off from 1 to 30 seconds), the sync fails with the reason.
- The partial copy is kept as `cordata.zip.part`, next to a note of the state's file it belongs to (size and
  date). The next sync, by hand or the worker's, resumes it. If the state has published a newer file since,
  it starts over.
- Before copying, it checks there's room for the file plus 256 MB. If not, it says so: point
  `FL_NAMES_DOWNLOAD_DIR` at a bigger disk (a Fly volume, for example).
- After a sync that went through, the copies are deleted; after one that failed, they're kept to resume.
- Each folder listing uses its own connection and is retried, so a dropped connection isn't mistaken for an
  empty folder.

Without outbound port 22, download the files another way and load a local copy laid out like the
state's folders: `npm run fl-names -- import <dir>` (`<dir>/doc/quarterly/cor/cordata.zip`,
`<dir>/doc/cor/yyyymmddc.txt`).

## Where it's used
- **The Florida adapters' first screen** (`ctx.nameCheck`, before the disclaimer is accepted).
- **Name resolution** (`src/name-resolution`): alternatives offered for a taken Florida name are checked
  against the index; when it can't run they stay marked "not checked".
- **`GET /v1/name-availability?state=FL&name=...`** (API key or a firm's session): `{ checked, available,
  caution?, detail }`; `caution` when only an inactive entity has the name.
- **The intake form** (web `components/IntakeForm.tsx`, `lib/name-check.ts`): on the Florida formation forms,
  half a second after the name stops changing, one line under the name says what the index found: taken
  (with the entity), free with a caution, or free; nothing when there's no answer. Sending a taken name is held
  once with an explanation; sending again files it as it is, and the run then stops before the state as above.
  The firm's portal asks with its session, a client link with the link's key, and a firm's public page with
  the platform's key (`PLATFORM_API_KEY`; without it, public pages don't check).
- **Free alternatives** (`POST /v1/name-suggestions`, `src/name-resolution/suggest.ts`): when the intake
  form's check finds the name taken, or free only because an inactive entity had it, the form asks once for a
  few alternatives and shows them under the name as buttons ("These are free on Florida's records:"); picking
  one puts it in the name box and shows it as free at once. The purpose is further down the form, so once it is
  filled in (or changed) the list is asked for again with it. A held taken name's message goes once the name changes. The candidates come from the same generator as name resolution, given the name,
  its ending and the business purpose if the form has one: Claude (`ANTHROPIC_API_KEY`, model
  `NAME_GENERATOR_MODEL`) or, without a key, word combinations from the name and the purpose. Each candidate is
  checked against the index and only clear ones are kept (at most 15 checks and two batches per request; up to 3
  names by default, 5 at most). Answers are kept 15 minutes; requests are limited to 20 a minute per account and
  600 an hour in all, since each one can call the model. The same three kinds of page ask, with the same keys.

## Tested
`test/fl-names.test.ts` (records, the statute's examples, imports including a quarterly zip, the sync's
rules, the check, the suggestions and the API), `test/fl-names-download.test.ts` (the copy and a sync, against
a real SFTP server on 127.0.0.1 that drops the connection every so many bytes, answers short, goes quiet, or
drops on open or on listing: `test/sftp-server.ts`), `web/lib/name-check-view.test.ts` (what the form shows), `test/fl-names-postgres.test.ts` (the table in a real Postgres), and the
replica runs in `test/florida-checkout.test.ts` (a taken name stops on the first screen). The parser was
also run on a real daily file (20261124c.txt, 2,362 rows, every row 1,440 characters and parsed), which
is not kept in the repository since its officer fields name people.
