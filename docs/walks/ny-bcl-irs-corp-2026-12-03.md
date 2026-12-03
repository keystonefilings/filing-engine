# New York corporation filed live, its EIN tried, and an assumed name filed for it, 2026-12-03

A person at Keystone did three real filings for one client on Thursday, 3 December 2026, and recorded
the screen without sound (three recordings, about 10 minutes in all):

1. a New York business corporation (Certificate of Incorporation, BCL s.402) on the DOS On-Line
   Filing System, signed in as the Keystone service company, paid from the draw-down account;
2. the corporation's EIN on the IRS EIN Assistant, which answered **Submit EIN Request** with its
   "currently unavailable" page;
3. a draw-down deposit by card, then a Certificate of Assumed Name for the new corporation through
   DOS E-Submission, which ended at "Submission Success".

The recordings are not in the repository. The client's entity name, the incorporator, the
addresses, the DOS ID, the file and work order numbers, the draw-down account number, the user ID,
the phone numbers and the Keystone profile details seen in them are left out of this note on
purpose; formats are given instead. The SSN typed into the IRS page and the card used for the
deposit are not recorded anywhere.

The portal maps were corrected from these recordings: `docs/portal-maps/ny-dos-corporations.md`
(Screens D1, E, F, the new F2, L and M) and `docs/portal-maps/irs-ein-online.md` (the corporation
branch and the unavailable page).

## Part 1: Certificate of Incorporation (DOS, about 2.5 minutes)

- **Proposed Entity Name** (`/efiling/2?p2_filing_type=...`): "Certificate of Incorporation for a
  Domestic Business Corporation (For Profit) - Proposed Entity Name", "CERTIFICATE OF INCORPORATION
  Under Section 402 of the Business Corporation Law". The name typed had "Inc" without a period.
- **The long form** (`/efiling/3?clear=3...`, title "... - Filing"):
  - The **Name box opened empty and editable** (white, "\* Name" with its ? help), not carried over
    read-only as the 2026-11-24 recording showed; the person typed the name again. English
    Translation stayed grey.
  - County picked from "-- Select County --". Shares: 200, Share Value "No Par Value"; the page showed
    **Tax On Shares $ 0.00**.
  - Service of Process: "enter Service of Process information"; the **The Corporation** button set the
    SOP name to THE CORPORATION. The person pasted a whole one-line address into Address and then cut
    the city and ZIP out into their own boxes: the engine must send the address already split (it
    does). State NY by default. The SOP email statement, Registered Agent, Effective Date and Duration
    Date were left at their defaults (upon filing, perpetual).
  - **Liability Statement ticked** (it prints as the SEVENTH paragraph, BCL s.719 wording).
  - Incorporator: a person's name and address; the typed **Signature of Incorporator** was the same
    name.
  - Filer: the company name typed; the address came from the service-company profile, in capitals.
  - On Continue, Chrome's own "Save address?" pop-up appeared. It is the browser's, not the site's.
- **Preview** (`/efiling/5?p5_tra_rec...`, title "... - **Preview**", not "Review"): FIRST name,
  SECOND purposes, THIRD county, FOURTH "200 SHARES WITH NO PAR VALUE", FIFTH the Secretary of State as
  agent with THE CORPORATION's address, SIXTH existence upon filing, SEVENTH director liability, the
  certification, "(signature)", "<NAME>, INCORPORATOR" with the address, and "Filed by:". Buttons
  < Go Back · Print Preview · Continue >.
- **Payment Information** (`/efiling/9?p9_filing_t...`): Customer Reference Number (white) and **FEIN
  of Entity Being Formed greyed out**, as on the 2026-11-24 recording. The person left this tab open
  here and went to the IRS (part 2), then came back to pay.

## Part 2: the EIN (IRS) and the filing (DOS), about 4 minutes

### IRS EIN Assistant, corporation route
- irs.gov "Get an employer identification number" → **Apply for an EIN** → `sa.www4.irs.gov/applyein/`
  → Begin Application.
- **Legal Structure**: Corporations → "You have chosen Corporations" / "Choose the type of legal
  structure\*": Corporation, S Corporation, Personal Service Corporation, Real Estate Investment Trust
  (REIT), Regulated Investment Company (RIC), Settlement Fund (IRC 468B). **Corporation** → a confirm
  box (what a corporation is and is not; change now or start over). Then "Why is the Corporation
  requesting an EIN?" with the help line for corporations formed abroad (call 267-941-1099), and
  "Choose one reason that best describes why you are applying for an EIN\*": Started a new business.
  No member count and no state question for a corporation on this page.
- **Identity** (`/applyein/identityOfEntities`): SSN/ITIN (masked), First, Middle, Last, Suffix. Your
  role: "I am the president, CEO, or other corporate officer who can legally bind the corporation." /
  "I am a third party applying for an EIN on behalf of this corporation." The responsible party was
  the incorporator.
- **Addresses** (`/applyein/addAddresses`): "Where is the Corporation physically located?" Street,
  City, State, ZIP, Phone (digits). New on this route: "Should the mail be directed to a specific
  person or department within your organization? (This is commonly referred to as the "Care of"
  name.)" "If yes, please enter name:". Then the mailing-address Yes/No.
- **Additional Details** (`/applyein/additionalDetails`) "Tell us about the Corporation":
  - Legal name of Corporation "(must match articles of incorporation, if filed)": may not end in
    'LLC', 'PLLC', 'LC'; only '-' and '&' allowed, so "Inc" went in **without its period**.
  - Trade name (may not end LLC, LC, PLLC, PA, Corp, Inc); County where the Corporation is located
    (text); State where located; State where the articles of incorporation are (or will be) filed;
    "Date Corporation started or acquired" Month + Year.
  - New: **"Closing month of accounting year\*"** (December).
  - "Tell us more about the Corporation": the same five Yes/No questions as the LLC (55,000 lb vehicle,
    gambling, Form 720, alcohol/tobacco/firearms, W-2 employees); all No.
- **Activity** (`/applyein/activityAndServices`): Other → "Tell us more about your Other activities":
  Consulting / Manufacturing / Organization / Rental / Repair / Sell goods / Service / Other →
  **Service** → "What is the primary service you provide?\*" (text).
- **Review & Submit**: as on the LLC route; the rows include "Has employees who receive Forms W-2 NO"
  and "Reason for Applying STARTED A NEW BUSINESS". **Submit EIN Request** pressed at about 11:50 a.m.
  ET (inside the published hours).
- Answer: **`/applyein/serviceUnavailable`**: "Apply for an Employer Identification Number (EIN)
  online is currently unavailable" / "We apologize for the inconvenience, but the system is
  experiencing technical difficulties. Please try back later. If the problem continues, please submit
  a Form SS-4 by fax or mail." Button "Go back to Apply for an employer identification number (EIN)".
  **No EIN was shown.** Whether the IRS took the application is unknown.

### Back on DOS: paying and the Confirmation page
- Additional Services: Plain Copy ($5.00), Certified Copy ($10.00), Certificate of Existence ($25.00).
- Fee Information before ticking anything: Certificate Filing Fee $125.00, **Tax on Shares $0.00**
  (200 no-par shares), the three extras $0, **TOTAL FEE $125.00**. Plain Copy ticked → **TOTAL FEE
  $130.00**.
- E-mail: the Distribution E-mail Address (read-only, from the profile) and Cc (empty).
- Payment: Drawdown Account selected, the account picked from "--Select One--"; **Account Balance
  $130.00**, exactly the total (the account had been funded beforehand). Payment Authorization ticked.
  **File Document**.
- The page greyed behind a spinner for about 14 seconds, then **`/efiling/22?p22_tra_r...`**, title
  "... - **Confirmation**", panel "Confirmation page": "Your document has been submitted for filing.",
  then "DOS ID : <7 digits>", "Entity Name : <name as typed>", "File Number : <12 digits, starting with
  the filing date as YYMMDD>", "A filing acknowledgement will be emailed to you at the email address
  you provided. If you have any questions or if you do not receive your filing acknowledgement, please
  contact the Department of State at Corporations@dos.ny.gov ." Button **Return Home**.

### The receipt email (about 4 minutes later)
- From `noreply@dos.ny.gov` to the account's distribution address; subject "<DOS ID> <NAME IN
  CAPITALS> - Ne..." (cut off in the inbox list).
- Body: "Thank you for submitting your CERTIFICATE OF INCORPORATION through the Department of State's
  Online Filing System. The CERTIFICATE OF INCORPORATION has been filed by the Department of State."
  A table: DOS ID, Entity Name (capitals, with the period), County, Filing Date (12/03/2026),
  **Statement Due (12/31/2028)**, then reminders (keep the receipt, the Biennial Statement, get an EIN
  from the IRS, report it to the NYS Department of Taxation and Finance).
- Attachments: **Filing Receipt.pdf** (entity name, document type, entity type DOMESTIC BUSINESS
  CORPORATION, DOS ID, file date, file number, transaction number, existence date, duration
  PERPETUAL) and **Plain Copy.pdf**.
- Statement Due is the last day of the filing month, two years on: the first Biennial Statement.

## Part 3: deposit and Certificate of Assumed Name (DOS, about 3.7 minutes)

### Draw-down deposit (Screen M), seen to the end for the first time
- Menu **Replenish DD Account** → `/ords/r/corpanc/ecorp/210?clear=21...` "Drawdown Deposit": Company
  Name; \*Drawdown Accounts ("Select One" / "<company> - F##"); **Account Balance shown as "$.00"**
  when empty; \*Deposit Amount (text). Payment Authorization: "By checking this box I authorize the
  amount listed above to be charged to my credit card." Refund Policy. Payment Redirect: "You will be
  redirected to our credit card payment processor ... After processing the payment is complete you
  will be returned to this site." < Go Back · Reset · Continue. A "Hidden Items" panel at the foot.
- Continue → **`api.convergepay.com/hosted-payments/`** (Elavon Converge): "Back to Order Section",
  the DOS logo, Order Section "Amount <n> USD"; PAYMENT CARD: Card Number\*, Expiration Date(MMYY)\*
  (inline "Expiration Date is invalid" while typing), CVV2\*; the note "After you submit your payment,
  do not close your browser. </br>Please wait to be redirected back to the on-line filing
  application." (the `</br>` is printed literally); **Submit Payment**; Elavon Privacy Policy.
- Submit Payment → `filings.dos.ny.gov/ords/ecorp/converge/redirect` "Please do not close your browser
  until processing is complete and you are taken to the next page." (spinner) →
  `/ords/f?p=92201:211:<session>` **"Replenishment Status"**: panel "Deposit Sucessful" (sic) "The
  deposit was successful. The new balance is listed below.", the account and its new Account Balance;
  buttons Make another deposit · Home.
- The first deposit was $130.00.

### Home
- A banner: "The E-Corp system will be down for maintenance Monday 12/7/2026 between 7:00pm and
  10:00pm."
- The E-Submission panel: Initial Organization Filing · Amend an Existing Record · **Assumed Name
  Filing** · Assumed Name Amendment · E-Submission Dashboard, and "To resubmit an E-Submission
  transaction that was returned for correction, go to the E-Submission Dashboard and locate the Work
  Order Number."

### Certificate of Assumed Name (Screen L)
1. **Entity selection first** (`/ecorp/158?p158_filing_category=ASSUMED NAME INITIAL...`), "E-Submission
   Amendment Entity Selection": one panel "DOSID or Entity Name" with \*DOS ID and \*Entity Name
   (typing in one greys the other). < Go Back · Reset · Search. The result is an APEX interactive
   grid (Search, Go, Actions): pencil | Entity Name (link) | DOS ID | Date of Initial DOS Filing |
   County | Entity Type | Entity Status | Entitytypecategory, "1 - 1". The row read DOMESTIC BUSINESS
   CORPORATION, Active, CORPORATION. The entity's name link opens the next page.
2. **Filing Selection** (`/ecorp/150?p150_do...`): opens with PLEASE MAKE A SELECTION three times, then
   **DOS fills Business Category (DOMESTIC) and Entity Type (DOMESTIC BUSINESS CORPORATION) from the
   record**; Filing Type & Section of Law loads with a spinner and offers only CERTIFICATE OF ASSUMED
   NAME. Continue >. (The first recording showed this page before the entity search; on the live
   assumed-name route it comes after.)
3. **Filing Information** (`/ecorp/152?p151_tra...`):
   - Submitter Name and Address: **display text** from the profile (Name, Address Line 1, Address Line
     2, City, State, Postal Code), not boxes. \*Email Address prefilled, CC Email Address.
   - Customer Reference Number (optional). Document Imaging: \*Upload Document (PDF).
   - New: **Counties and Boroughs**: "Number of Counties" and "Number of Counties Within City of New
     York", each with a "Fee:" that fills in once typed. The person typed 1 in the New York City box:
     "Fee: $100.00".
   - \*Level Of Service: "Select Processing Time" / 2 HOUR - $150.00 / SAME DAY - $75.00 / 24 HOUR -
     $25.00 / ROUTINE - $0.00 (24 HOUR picked). Additional Services: Plain Copy ($5.00 per document,
     ticked), Certified Copy ($10.00 per document), Certificate of Status Short-Form ($25.00).
   - Fee Summary: Filing Fee $25.00, County Fee $100.00, Expedited Service Fee $25.00, Plain Copy Fee
     $5.00, Certified Copy Fee $0.00, Certificate Of Status Fee $0.00, **Total Fees $155.00**.
4. **Payment** (`/ecorp/153`): Filing Summary (Business Type, Filing Type, Entity Name, File Name = the
   uploaded file's name, each fee, Total Fees $155.00); \*Drawdown Account preselected; Balance;
   Payment Authorization "By checking this box I authorize the total fee listed above to be charged to
   my credit card or drawdown account."; Refund Policy; < Go Back · Reset · **Submit**.
5. **The balance was $25 short.** The $130 deposit had left out the 24-hour fee. The person left by the
   menu, deposited $25.00 more through Converge (balance $155.00), and **did the whole E-Submission
   again from Home**: search, pick, filing type, upload, counties, service level, copy.
6. Submit → **Filing Results** (`/ecorp/154?p154_e...`): panel "Submission Success": "The filing has
   been successfully submitted for processing. You will be contacted when the filing is completed. You
   can also check the status on the E-Submission dashboard." **Work Order Number: <15 digits, the
   date as YYYYMMDD and 7 more>**. Buttons Go To Dashboard · Home.
7. **E-Submission Dashboard** (`/ecorp/90`): "E-Submission Applications"; a red note on finding a
   Work Order Number and the pencil icon (a refile button shows for a transaction returned for
   correction); \*Start Date and \*End Date (calendars); a grid (Search, Go, Rows 15, Actions, Submit)
   with pencil | Entity Name | Customer Reference # | Transaction Type | Work Order Number |
   Submission Date/Time | User ID.

## What the engine does differently now

- **NY formation.**
  - The long form's Name box is typed with the approved name when it opens empty; when it is filled,
    it must be the approved name.
  - The FEIN box is skipped when the page has it disabled (with a note).
  - After File Document the engine waits out the spinner for the **Confirmation** page and closes the
    submit intent on it: the success line, the DOS ID, the file number and the approved name (with or
    without the period). An APEX error toast instead is reported as DOS's answer. The page is saved
    as a PDF.
  - The formation adapter stays dry-run only until the live deposit is built.
- **Draw-down balance.**
  - "$.00" is read as $0.00; before this it was read as no balance at all.
  - The balance on the payment and deposit pages no longer reads as a site change: it differs on
    every run.
- **NY E-Submission, assumed name.**
  - The run follows the live order: entity selection first, by DOS ID (or by name when there is no
    DOS ID). The engine waits for the grid, requires exactly one row whose name matches the request,
    and refuses an inactive, dissolved, surrendered or revoked entity.
  - On Filing Selection the engine lets DOS fill the category and entity type, then checks them. If
    DOS lists the entity as another kind than the request says (which is priced differently), the
    run stops.
  - The county counts are filled from the request's counties (New York City counties and the
    others).
  - Filing Results are confirmed by "successfully submitted for processing" and a Work Order Number
    of 10 to 20 digits; the page is saved as a PDF.
  - The deposit is the whole approved total, $155 here, so the shortfall seen live (a deposit
    without the expedite fee) cannot happen.
- **IRS EIN, corporation.**
  - The corporation route is mapped: the sub-type, the Identity wording, Care of, the corporation
    details with the closing month, and Other → Service → primary service. A New York business
    corporation, a New Jersey for-profit corporation and a Florida profit corporation take it.
    Other kinds of Florida entity stop with "not walked yet".
  - The unavailable page is checked after every Continue. Before Submit it fails the run with
    "nothing was submitted, try again later".
  - After Submit the IRS submit intent stays open, so the filing goes to **reconciliation**: an EIN
    may or may not have been issued, and the IRS allows one EIN per responsible party per day.

## Decided after the walk

- **Tax on shares: $0, what DOS charged (owner, 2026-12-03).**
  - On 2026-11-26 (decision 16) the owner had confirmed that New York charges the tax on shares
    under Tax Law s.180: for 200 no-par shares, $10, so $135 with no extras. The fee table quoted it.
  - This live filing showed **Tax on Shares $0.00** and charged **$125 + $5 plain copy = $130**, and
    DOS filed it (Confirmation page and receipt).
  - The owner decided to go with what DOS charged. The fee table now quotes Tax on Shares $0, so this
    filing would be approved and deposited at $130 and pass the fee check. The intake form's fee
    note says so.
  - Par-value shares have not been filed live. If the page ever shows a tax, the fee check stops the
    run before File Document and the deposit stays in the account.

## Open for the owner

- **EIN before the state filing.**
  - Here the person filed the state filing after the IRS failed.
  - The engine's rule 4 stops the state run when the EIN sub-run fails. With the unavailable page
    after Submit, the filing goes to reconciliation.
  - Rule 4 is unchanged.
- **The live deposit is still not built.** The flow is now seen end to end (Converge hosted page,
  redirect, Replenishment Status), but the card vault for the account's NY state fees is still an
  open decision.

## Not handled yet

- Reading the DOS receipt email (`noreply@dos.ny.gov`, Filing Receipt.pdf and Plain Copy.pdf) into
  the filing's documents.
- A reminder for the first Biennial Statement (Statement Due: the end of the filing month, two years
  on).
- Polling the E-Submission Dashboard by Work Order Number until the filing is completed or returned
  for correction.
- On the IRS route: the S corporation and other corporation sub-types, and the other answers under
  Other (Consulting is walked for the LLC only).
