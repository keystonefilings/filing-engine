# NY Department of State: Division of Corporations On-Line Filing System (service company)

Status: MAPPED FROM THE USER'S SCREEN RECORDING (2026-11-24, five clips). The user drove the site signed in as the Keystone Filings service company; this map was written from the video frames. The site itself was never reachable from the cloud browser, and the user's Chrome kept being reset by its Techloq filter (see "Site reliability"). The recording shows each flow up to its final button (File Document or Submit); the map stops there. Real entity names, DOS IDs, people, addresses, emails, the user ID and the draw-down account number seen in the video are left out on purpose.

Update 2026-12-03: three more recordings of real filings (a business corporation filed and paid from the draw-down account, a draw-down deposit by card seen to the end, and a Certificate of Assumed Name through E-Submission to "Submission Success"); see `docs/walks/ny-bcl-irs-corp-2026-12-03.md`. Screens D1, E, F, L and M below are corrected from them, and F2 (Confirmation) is new. The same data is left out.

Base: `https://filings.dos.ny.gov/ords/r/corpanc/` (Oracle APEX; URLs carry `?session=<APEX session id>`; don't hard-code it). Formation wizard starts at `/efiling/1`, which redirects to `/efiling/2?p2_filing_type=DBC|DLLC&...`.

Legend: `*` = required. FINAL = the button that files and charges. STOP = attestation box or typed signature (the engine must have the user's own approval for these).

## Common page chrome (signed in)
- Header: "Department of State", breadcrumb "Form a Corporation or Business ▸ Division of Corporations On-Line Filing System".
- Menu: Home ▾ · Replenish DD Account · Retrieve Images · Service Company Administration ▾. Top right: User ID: <id> · Change Password · Log Out.
- Footer: Accessibility, Contact, Disclaimer, Language Access, Privacy Policy.
- Errors show as a yellow toast "1 error has occurred" plus a red line under the field.
- The browser's own autofill drop-downs appear on many fields in the video; they are Chrome, not the site.

## Screen A: Home (service company)
- "Welcome to the Department of State On-Line Filing System".
- Filing Evidence notice: status / rejection questions go to dosSCinquiries@dos.ny.gov; filing-evidence corrections and affidavits of loss to dosCorpFilingReceipt@dos.ny.gov; documents not orderable online to dos.sm.corp.NYSDeptofStateCopyUnit@dos.ny.gov.
- "On-Line Filings for Service Company Filers":
  1. Domestic Business Corporation (For Profit) and Domestic Limited Liability Company (formation, Screens B to F)
  2. Articles of Dissolution: Domestic Limited Liability Company (Screen G)
  3. Certificate of Amendment (name change only) (Screen H)
  4. Certificate of Change: By Entity (Screen I)
  5. Retrieve a Saved Transaction
- "Requests for Copy of Document(s) or Certificate of Status": Copy of Document (Screen J) · Retrieve a previously processed copy request or certificate of status (kept 3 business days) · Certificates of Status (Screen K). Red note: copies not available online go by email to the copy unit or the Customer Service Desk bin.
- Authenticate.
- E-Submission entries (Screen L): Initial Organization Filing, Amend an Existing Record, Assumed Name Filing, Assumed Name Amendment, E-Submission Dashboard. Note under them: "To resubmit an E-Submission transaction that was returned for correction, go to the E-Submission Dashboard and locate the Work Order Number."
- Maintenance notices show as a banner at the top (2026-12-03: "The E-Corp system will be down for maintenance Monday 12/7/2026 between 7:00pm and 10:00pm.").

## Screen B: Formation, filing selection
- Header "Welcome to the Department of State Online Filing System". Section "The Department of State Offers Online Filing for the Following:"
  - Certificate of Incorporation for a Domestic Business Corporation (not for professional service corporations)
  - Articles of Organization for a Domestic Limited Liability Company (not for professional service LLCs)
- Contact footer: Corporations@dos.ny.gov, 518-473-2492.

## Screen C: Proposed Entity Name
- BCL title: "Certificate of Incorporation for a Domestic Business Corporation (For Profit) - Proposed Entity Name", "CERTIFICATE OF INCORPORATION Under Section 402 of the Business Corporation Law".
- LLC title: "Articles of Organization for a Domestic Limited Liability Company - Proposed Entity Name", "Under Section 203 of the Limited Liability Company Law".
- Field: *Name (text, ? help). Link (BCL): "PLEASE READ IMPORTANT INFORMATION ABOUT CHOOSING A CORPORATION NAME…".
- Buttons: Cancel · Reset · Continue.
- Rejection seen: "The proposed entity name is unacceptable for the reason(s) listed below. Please revise…" with "Entity Indicator Evaluation: Type indicator applicable to specified entity type not found." (name without Inc./Corp. or LLC). Buttons then: Continue or Cancel.

## Screen D1: BCL main form (one long page, heading "CERTIFICATE OF INCORPORATION OF <NAME>"; `/efiling/3`, title "... - Filing" on the live filing of 2026-12-03)
| Section | Fields and options |
|---|---|
| Opening Statement (optional) | checkbox "Include following statement (not required by statute)": "I, the undersigned, a natural person of at least eighteen (18) years of age … hereby certify:" |
| Corporation Name | *Name, English Translation (read-only). The 2026-11-24 recording showed Name prefilled and read-only; on the live filing of 2026-12-03 it opened **empty and editable** and the name was typed again. The engine types the approved name when the box is empty and checks it when filled. |
| Purposes | fixed standard all-purpose clause text |
| County | *County select (every NY county) |
| Shares | *Number of Shares, *Share Value select (No Par Value or par value), Tax On Shares $ (shown 0.00 for 200 no-par shares) |
| Service of Process | *Select One radio: enter SOP information, or select a Service Company. Enter: button "The Corporation" fills SOP Name "THE CORPORATION"; *SOP Name, *Address, Address 2, *City, *State (NY default), *Postal Code. Address takes the street only: a whole one-line address pasted into it has to be split into City and Postal Code (seen live 2026-12-03). Optional checkbox for the SOP email statement: E-mail, Confirm E-mail. Select: "-- Select Service Company --" list of registered service companies; a pick autofills name and address. Red disclaimer: if you select a service company, DOS gives that company your contact details, including your email. |
| Registered Agent (optional) | checkbox "Check if applicable"; *Select One: enter RA information or select a Registered Agent Company; *RA Name, *Address, Address 2, *City, *State (NY), *Postal Code |
| Effective Date (optional) | checkbox; *Select One: upon filing / on a date; Effective Date (calendar) |
| Duration Date (optional) | checkbox; perpetual / until a date; Duration Date (calendar) |
| Liability Statement (optional) | checkbox; director-liability text (BCL 719 wording). Ticked on the live filing of 2026-12-03; it prints as the SEVENTH paragraph. |
| Preemptive Rights Statement (optional) | checkbox; BCL 622 text |
| Incorporator | buttons "Service Company Address", "SOP Address" (autofill); *First Name, Middle Initial, *Last Name, *Address, Address 2, *City, *State, *Postal Code |
| Signature | STOP. Text: "I certify that I have read the above statements, I am authorized to sign this Certificate of Incorporation, that the above statements are true and correct … my signature typed below constitutes my signature." *Signature of Incorporator (typed). Validation: "The Name of the Incorporator and the Signature of the Incorporator must be the same." |
| Filer | buttons Service Company Address / SOP Address / Incorporator Address; *Filer Name, *Address, Address 2, *City, *State, *Postal Code |
- Buttons: < Go Back · Cancel · Save for Later · Continue >. After a failed Continue the same form shows the errors. Chrome's own "Save address?" pop-up can appear on Continue; it is the browser's.

## Screen D2: LLC main form ("Articles of Organization for a Domestic Limited Liability Company")
| Section | Fields and options |
|---|---|
| Opening Statement (optional) | checkbox (don't tick if the organizer is a business entity): "THE UNDERSIGNED, being a natural person of at least eighteen (18) years of age …" |
| LLC Name | *Name (read-only), English Translation |
| Purposes (optional) | checkbox with the "any lawful act or activity" text |
| County | *County select |
| Service of Process | same as BCL; button "The LLC" fills "THE LLC"; same service-company picker and disclaimer; optional SOP email + confirm |
| Registered Agent (optional) | checkbox, same fields as BCL |
| Management Structure (optional) | checkbox; *Select One: One or more members / A class or classes of members / One or more managers / A class or classes of managers |
| Effective Date (optional) | upon filing / on a date (calendar) |
| Dissolution Date (optional) | perpetual existence / latest date to dissolve |
| Liability Statement (optional) | indemnification text |
| Organizer | buttons Service Company Address / SOP Address; *Organizer Name, *Address (two lines), *City, *State, *Postal Code |
| Signature | STOP. "I certify that I have read the above statements, I am authorized to sign these Articles of Organization, that the above statements are true and correct to the best of my knowledge and belief and that my signature typed below constitutes my signature." *Signature (typed) |
| Filer | buttons Service Company Address / SOP Address / Organizer Address; *Filer Name, *Address (two lines), *City, *State, *Postal Code |
- Buttons: < Go Back · Cancel · Save for Later · Continue >.

## Screen E: Review (both; live title "... - Preview", `/efiling/5?p5_tra_rec...`)
- Rendered document preview (BCL, live 2026-12-03: FIRST name, SECOND purposes, THIRD county, FOURTH shares, FIFTH Secretary of State as agent with the SOP address, SIXTH existence upon filing, SEVENTH director liability when ticked): all statements, the typed signature, "<NAME>, ORGANIZER" (or incorporator) with address, and a "Filed by:" block.
- Buttons: < Go Back · Print Preview · Continue >.

## Screen F: Payment Information (both; title "… - Payment Information", `/efiling/9?p9_filing_t...`)
- Optional Information: Customer Reference Number (text); FEIN of the entity being formed (text, ? help). The FEIN box was **greyed out** on both recordings (2026-11-24 and 2026-12-03); the engine skips it when disabled.
- Additional Services checkboxes: Plain Copy ($5.00), Certified Copy ($10.00), Certificate of Existence ($25.00).
- Fee Information:
  - BCL: Certificate Filing Fee $125.00 + Tax on Shares (computed; $0.00 shown for 200 no-par shares) + extras. Seen total $165.00 with all three extras.
  - Nov 26 (decision 16): the owner had confirmed the tax on shares under Tax Law s.180 (5 cents a no-par share, 1/20 of 1% of total par value, at least $10), and the fee table quoted it. **Replaced on 2026-12-03** (next line).
  - **Live filing, 2026-12-03:** 200 no-par shares, the page showed Tax on Shares $0.00 and TOTAL FEE $125.00, $130.00 with a plain copy; $130.00 was paid from the draw-down account and DOS filed the certificate (Screen F2 and the receipt email). The owner decided to go with what DOS charged: the fee table quotes Tax on Shares $0 (`config/fees.json` NY.formation.entityFees.business_corporation.taxOnShares). Par-value shares have not been filed live; if the page ever shows a tax, the fee check stops the run before File Document.
  - LLC: Certificate Filing Fee $200.00, Tax on Shares $0.00, Plain $5, Certified $10, Existence $25. Seen TOTAL FEE $240.00.
- E-mail Address: "Please provide an e-mail address to send the filing receipts and related documents": Distribution E-mail Address (read-only, from the service-company profile), Cc E-mail Address.
- Payment: *Select One: Credit Card / Drawdown Account. Drawdown select ("--Select One--" / "<company> - F##"), Account Balance shown ("$.00" when empty). Note: card payments redirect to the processor and come back.
- Payment Authorization: STOP. Checkbox "By checking this box I authorize that the total fee listed above will be charged to my credit card or drawdown account." Refund Policy: DOS does not refund fees.
- Buttons: < Go Back · **File Document (FINAL)**. No expedite choice on this page (expedite exists only in E-Submission, Screen L).

## Screen F2: Confirmation (both; seen on the live filing of 2026-12-03)
- After File Document the page greys behind a spinner (about 14 seconds), then `/efiling/22?p22_tra_r...`, title "… - Confirmation".
- Panel "Confirmation page": "Your document has been submitted for filing." / "DOS ID : <7 digits>" / "Entity Name : <name as typed>" / "File Number : <12 digits; the first six are the filing date as YYMMDD>" / "A filing acknowledgement will be emailed to you at the email address you provided. If you have any questions or if you do not receive your filing acknowledgement, please contact the Department of State at Corporations@dos.ny.gov ." Button Return Home.
- This is the engine's submission evidence: the success line, the DOS ID and the approved name (with or without the period). An error toast instead of the panel is DOS's answer and is reported as such.
- Receipt email, about 4 minutes later: from noreply@dos.ny.gov to the distribution address, subject "<DOS ID> <NAME IN CAPITALS> - …". Body: "The CERTIFICATE OF INCORPORATION has been filed by the Department of State.", a table (DOS ID, Entity Name, County, Filing Date, Statement Due) and reminders (Biennial Statement; EIN from the IRS; report it to Taxation and Finance). Attachments Filing Receipt.pdf (entity name, document type, entity type, DOS ID, file date, file number, transaction number, existence date, duration) and Plain Copy.pdf when a plain copy was bought. Statement Due is the last day of the filing month two years on (filed 12/03/2026, due 12/31/2028): the first Biennial Statement. The engine does not read this email yet.

## Screen G: Articles of Dissolution, Domestic LLC ("Certificate of Dissolution-Cancellation", Section 705 LLC Law)
1. Search: "DOS ID AND Entity Name Search": *DOS ID, *Entity Name (both must match exactly). Buttons < Go Back · Reset · Search. Error: "The entries are not an exact match and cannot be found. Please search again."
2. Form:
   - Entity Information (read-only): LLC name; former name if changed; date the articles of organization were filed.
   - Reason for Dissolution: *one of: "The vote or written consent of a majority in interest of the members" / "There are no members of the limited liability company" / "Pursuant to the dissolution date set forth in the articles of organization or operating agreement" / "The entry of a decree of judicial dissolution".
   - Attestation and Signature: STOP. *checkbox "I certify that I have read the above statements, I am authorized to sign these articles of dissolution, that the above statements are true and correct to the best of my knowledge and belief." "My typed name below constitutes my signature:" *Signature; *Capacity of Signer: Authorized person / Manager / Member.
   - Filer's Information: *Requester Name (prefilled from profile), Company if applicable, *Address (two lines), *City, *State, *Postal Code, Country (USA), *Distribution Email Address (profile), Cc Email Address.
   - Fees and Services: Domestic LLC Fee $60.00; Additional Services (if selected): Plain Copy $5.00, Certified Copy, Certificate of Status; Total Fees (seen $65.00).
   - Buttons: < Go Back · Reset · Continue >.
3. "E-DISSOLUTION PROCESSING SYSTEM" Successful Validation Request: preview image only ("may take a few minutes"), shows Entity Name, DOS ID, Transaction Number; copies retrievable at www.ecorp.dos.ny.gov with the transaction number for 3 business days. Buttons < Back · Continue >.
4. Payment: fee recap, *Drawdown Account select, Balance; Payment Authorization STOP checkbox "By checking this box I authorize the total fee listed above to be charged to my drawdown account."; Refund Policy. Buttons < Go Back · Reset · **Submit (FINAL)**.

## Screen H: Certificate of Amendment (name change only) (LLC Law s.211, BCL s.805)
1. Search: *DOS ID AND *Entity Name (exact match; same error as G).
2. Proposed Entity Name ("Certificate of Amendment (name change only) for a Domestic Limited Liability Company"): *Entity Name; buttons Check Name, RESET; result "The Entity Name is Available."; < Previous · Next >.
3. Filing Information: "…is hereby amended to read as follows: *New Name of the Company" (read-only, uppercased); Attestation and Signature STOP (same certify box, *Signature, *Capacity of Signer: Member / Manager / Authorized Person); Filer's Information (as G); Fees: Domestic LLC Fee $60.00 + Plain Copy $5 → Total $65.00. < Go Back · Reset · Continue >.
4. Preview Image: "Successful Validation Request for: <new name>", New Entity Name, Entity Name, DOS ID, Transaction Number; Display and Download section. < Back · Continue >.
5. Payment: Filing Fee $60, Plain Copy $5, Total $65; *Drawdown Account, Balance; Payment Authorization STOP; < Go Back · Reset · **Submit (FINAL)**.

## Screen I: Certificate of Change, By Entity (LLC s.211-A; BCL s.805-A; foreign LLC s.804-A)
1. Search: *DOS ID AND *Entity Name (the page says it must match DOS records; help line 518-473-2492, Mon-Fri 8:45 AM-4:30 PM).
2. Change Selection: lists the allowed changes, then "Select at least one change type" (*check all that apply): Entity County Location (Edit) · Service of Process Recipient and Mailing Address (Edit) · Service of Process Email Address (Add/Edit) · Designate Registered Agent (Add) · Registered Agent Address (Edit) · Name of Registered Agent (Edit) · Revocation of Registered Agent (Delete). Options grey out depending on whether an RA is on file. Buttons < Go Back · Reset · NEXT >.
3. Current Information and Changes (one section per ticked change):
   - Entity Information (read-only): name, former name, filing date.
   - County Change: Current County, *New County (select of every county).
   - Service of Process Name and Address Change: current SOP shown; *Name, *Mailing Address 1, Mailing Address 2, *City, *State, *Zip Code.
   - Service of Process Email Address Change: Current Email Address, *New Email Address, *Confirm Email Address.
   - Change Registered Agent Name: current shown; *Name.
   - Change Registered Agent Address: current shown; *Mailing Address1, Mailing Address2, *City, State (NY, fixed), *Zip Code.
   - Attestation and Signature STOP: certify box ("…authorized to sign these Certificate of Change…"), *Signature, *Capacity of Signer: Member / Manager / Authorized Person.
   - Filer's Information (as G).
   - Fees: Certificate of Change, Domestic LLC Fee $30.00 + Plain Copy $5 → Total $35.00. < Go Back · Reset · Continue >.
4. Preview: rendered certificate stamped "PREVIEW ONLY" ("THIRD: The change(s) effected hereby are…"). < Back · Continue >.
5. Payment (as H) → **Submit (FINAL)**.

## Screen J: Copy of Document ("Copy Request Processing System")
1. Search Entity: "DOS ID/Assumed Name ID OR Entity Name/Assumed Name Search": DOS ID, Entity Name, Assumed Name ID, Assumed Name (fill one route). < Go Back · Reset · Continue >. Red error if no entity is picked from the list.
2. Entity Filing History: Entity Information (DOS ID, name, county, date of initial filing, assumed name), table with Select checkbox, Description, Filing Date, Filing Number, Number of Pages, DOSID, Certcode (search box, Actions menu). Note: proclamations of dissolution/annulment/revocation aren't available here. Fee Description: Number of Documents Selected, Plain Copy Fee ($5.00 per document), Certified Copy Fee, Total Fee. Requester Information (prefilled; *Distribution Email, Cc Email, Confirm Email).
3. Selection confirmation: "Please review all information and click Continue to pay…".
4. Payment: Fee Information (Service Description "Copy Request", entity, DOS ID, count, fees), Drawdown Account, Payment Authorization STOP, **Submit (FINAL)**.

## Screen K: Certificates of Status ("Certificate of Status Processing System")
- Note: entities dissolved before 1/1/1985 must be requested in writing.
- Search Entity (same four fields as J); Requester information (prefilled; Distribution Email, Cc, Confirm).
- Select Certificate of Status: Short Form (current status) / Long Form (current status plus list of all documents filed). < Go Back · Reset · Continue >.
- Review page with requester details, Continue >.
- Payment: Total Fee to be charged ($25.00 seen for Short Form), *Drawdown Account, Balance, Customer Reference Number; Payment Authorization STOP ("…charged to my credit card or drawdown account"); < Go Back · Reset · **Submit (FINAL)**.

## Screen L: E-Submission (upload a ready-made PDF)
The Assumed Name Filing route below is as walked live on 2026-12-03 (a business corporation, through to Submission Success). Step 1's lists and the Initial Organization Filing route are from the 2026-11-24 recording.

1. E-Submission Filing Selection (`/ecorp/150`): *Business Category (DOMESTIC / FOREIGN / a third category whose types are Non-DOS ID, Other and the name reservations), *Entity Type, *Filing Type & Section of Law. Each list loads after the one before it.
   - Domestic entity types: Benefit Corporation, Benevolent Order, Business Corporation, Condominium, Cooperative Corporation (and Worker Cooperative), Design Professional Service Corporation, Designation of the Secretary of State, General Association, Harness Horse Race Meeting Corporation, Housing Development Fund Company (Art. XI), Joint Stock Association, Limited Liability Company, Limited Partnership, Limited-Profit Housing Company (Art. 2 PHFL & BCL / & NPCL), Not-for-Profit Corporation (plus its special kinds: board of trade, community mental health, fire, HDFC, land bank, local development, militia, public cemetery, university faculty practice), Professional Service Corporation, Professional Service LLC, Religious Corporation, and more below the fold.
   - Foreign entity types: Business Corporation, Designation of the Secretary of State, General Association, LLC, LP, Not-for-Profit Corporation, Professional Service Corporation, Professional Service LLC, Religious Corporation, NY Registered Foreign LLP.
   - Third category: Non-DOS ID, Other, Reservation of Domestic/Foreign Business Corporation, LLC, LP, Not-for-Profit Corporation.
   - Filing types seen: Domestic LLC → "Articles of Organization - Limited Liability Company Law - 203", "Certificate of Assumed Name"; Domestic Business Corporation (live) → only "CERTIFICATE OF ASSUMED NAME" on the assumed-name route; Professional Service LLC → "Articles of Organization - … - 1203", "Certificate of Consolidation"; Religious → "Certificate of Incorporation - Religious (Article 9) - 180", "Certificate of Consolidation"; Harness Horse Race → "Certificate of Incorporation - … - 302", "Certificate of Consolidation".
   - **On the assumed-name route this page comes after the entity selection** (step 2): it opens with PLEASE MAKE A SELECTION three times, then DOS fills Business Category and Entity Type from the record (DOMESTIC / DOMESTIC BUSINESS CORPORATION) and loads Filing Type with a spinner. The engine waits for DOS to fill them, checks them against the request (another kind is priced differently, so a mismatch stops the run), and picks the filing type.
   - Buttons < Go Back · Reset · Continue >.
2. For a new entity: Proposed Entity Name ("The name of the entity is:" Name). For an existing one (Assumed Name Filing; reached first, from Home): "E-Submission Amendment Entity Selection" (`/ecorp/158?p158_filing_category=ASSUMED NAME INITIAL&p150_back_page_value=158`): "Please enter your search criteria and click the "Continue" button:", one panel "DOSID or Entity Name" with *DOS ID and *Entity Name (typing in one greys the other); < Go Back · Reset · Search. Results are an APEX interactive grid (Search, Go, Actions): pencil | Entity Name (link) | DOS ID | Date of Initial DOS Filing | County | Entity Type | Entity Status | Entitytypecategory, with a "1 - 1" row count. The entity's name link goes on to Filing Selection. The engine requires exactly one row whose name matches the request and refuses an inactive, dissolved, surrendered or revoked entity.
3. Filing Information (`/ecorp/152`; breadcrumb "E-Submission Filing Selection \ Proposed Entity Name \ Filing Information"):
   - Submitter Name and Address: display text from the profile (Name, Address Line 1, Address Line 2, City, State, Postal Code), not boxes. *Email Address (prefilled), CC Email Address.
   - Customer Reference Number (optional). Document Imaging: *Upload Document (file chooser; error "File upload details not found. Please try again." if none). The Payment page shows the uploaded file's name back.
   - **Counties and Boroughs** (assumed name): "Number of Counties" and "Number of Counties Within City of New York" (text), each followed by "Fee:" that fills in once a number is typed (1 New York City county for a corporation: "Fee: $100.00"). The engine fills both from the request's counties.
   - Additional Services: *Level Of Service ("Select Processing Time" / 2 HOUR - $150.00 / SAME DAY - $75.00 / 24 HOUR - $25.00 / ROUTINE - $0.00); Plain Copy ($5.00 per document), Certified Copy ($10.00 per document), Certificate of Status Short-Form ($25.00).
   - Fee Summary: Filing Fee (Articles of Organization LLC $200.00; Certificate of Assumed Name $25.00), County Fee, Expedited Service Fee, Plain Copy Fee, Certified Copy Fee, Certificate Of Status Fee, Total Fees. Seen: $355.00 = 200 + 150 + 5; $175.00 = 25 + 150; live 2026-12-03 for a corporation's assumed name: $155.00 = 25 + 100 (one NYC county) + 25 (24 hour) + 5 (plain copy).
   - < Go Back · Reset · Continue > (spinner).
4. Payment (`/ecorp/153`): Filing Summary (Business Type, Filing Type, Entity Name, File Name, each fee, Total Fees); *Drawdown Account (preselected when the company has one), Balance; Payment Authorization STOP ("By checking this box I authorize the total fee listed above to be charged to my credit card or drawdown account."); Refund Policy; < Go Back · Reset · **Submit (FINAL)**. Live, the balance was $25 short (the deposit had left out the 24-hour fee); the person deposited the rest and had to start the E-Submission again from Home. The engine deposits the whole approved total before it starts.
5. Filing Results (`/ecorp/154`): panel "Submission Success": "The filing has been successfully submitted for processing. You will be contacted when the filing is completed. You can also check the status on the E-Submission dashboard." "Work Order Number: <15 digits: the date as YYYYMMDD and 7 more>". Buttons Go To Dashboard · Home. This is the engine's submission evidence.
6. E-Submission Dashboard (`/ecorp/90`): "E-Submission Applications"; red note: locate the Work Order Number and click the pencil icon to see the status; a refile button shows beside a transaction eligible for re-submission. *Start Date and *End Date (calendars); grid (Search, Go, Rows 15, Actions, Submit): pencil | Entity Name | Customer Reference # | Transaction Type | Work Order Number | Submission Date/Time | User ID. Not read by the engine yet.

## Screen M: Replenish DD Account (fund the draw-down account; seen to the end on 2026-12-03)
- Drawdown Deposit (`/ords/r/corpanc/ecorp/210?clear=21...`): Service Company panel: Company Name (display), *Drawdown Accounts select ("Select One" / "<company> - F##"), Account Balance (**"$.00" when empty**), *Deposit Amount (text). Payment Authorization: "By checking this box I authorize the amount listed above to be charged to my credit card." Refund Policy. Payment Redirect: "You will be redirected to our credit card payment processor ... After processing the payment is complete you will be returned to this site." < Go Back · Reset · Continue. A "Hidden Items" panel at the foot.
- Error without an account picked: toast "You need to login. Please select a drawdown account." and inline "Please select a drawdown account."
- Continue goes to the Elavon Converge hosted payment page, `api.convergepay.com/hosted-payments/`: "Back to Order Section", the DOS logo, Order Section "Amount <n> USD"; PAYMENT CARD (Visa/MC/Amex/Discover): Card Number*, Expiration Date(MMYY)* (inline "Expiration Date is invalid" while incomplete), CVV2*; the note "After you submit your payment, do not close your browser. </br>Please wait to be redirected back to the on-line filing application." (the `</br>` shows literally); **Submit Payment (FINAL for the deposit)**; Elavon Privacy Policy. After entry the card number shows masked with "Change Card".
- Submit Payment → `filings.dos.ny.gov/ords/ecorp/converge/redirect`: "Please do not close your browser until processing is complete and you are taken to the next page." (spinner) → `/ords/f?p=92201:211:<session>` "Replenishment Status": panel "Deposit Sucessful" (sic), "The deposit was successful. The new balance is listed below.", then Company Name, Drawdown Accounts and the new Account Balance; buttons Make another deposit · Home. Breadcrumb Home \ Drawdown Deposit. This page is the deposit's evidence.
- The engine replenishes this account itself before every filing, with the card saved for the account's state fees. See "Prepay step (before every NY DOS filing)" below. The live deposit is not built yet (the card vault is an open decision); dry runs fill the amount and stop before authorizing it.

## Prepay step (before every NY DOS filing)
Direction from the user (voice note, 2026-11-24): every NY DOS filing starts by funding the draw-down account with exactly what that filing will cost, and only then starts the filing. The other states (NJ, FL) take the saved card straight into their own payment form instead. The engine must work the same whatever account it runs in: Keystone's own service-company account, or an enterprise subscriber's.

Order of a run:
1. Sign in as the account's service company (Common page chrome).
2. Compute the filing's exact total (rules below) from the approved request. It must equal the total on the client's approval; if the two differ, stop before the deposit and send the filing back for re-approval.
3. Menu **Replenish DD Account** (Screen M). Pick the account's draw-down account (the one named in the account's NY portal settings; with one listed, that one). Read the Account Balance before.
4. Enter the exact total in *Deposit Amount. Tick Payment Authorization (STOP: covered only by the client's approval of this filing's fees).
5. Continue to the Elavon Converge page (`api.convergepay.com/hosted-payments/`). Check the Order Section amount equals the total to the cent; otherwise stop. Enter the saved card for this account's NY state fees (from the payment vault at run time, never stored on the worker, never in logs, screenshots or page copies: mask the card fields in the recorder). Submit Payment (FINAL for the deposit).
6. Back on DOS ("Replenishment Status", "Deposit Sucessful"), confirm the deposit: Account Balance went up by exactly the total. Record the deposit (amount, balance before and after, time, Elavon confirmation if shown) on the filing as a submit intent of its own, so a crash after Submit Payment is never followed by a second deposit. A deposit with no confirmation goes to reconciliation, like a filing.
7. Click **Home** (Screen A) and start the filing from the menu as mapped above.
8. On the filing's Payment screen pick Drawdown Account, check the balance covers the Total Fee, and that the Total Fee equals the deposited amount. Then the usual Payment Authorization and FINAL button.

Cost rules (the deposit amount):
- Base filing fee by filing type, from `config/fees.json` NY (LLC Articles $200, BCL Certificate of Incorporation $125 with Tax on Shares quoted at $0 (what DOS charged on the live filing of 2026-12-03), dissolution $60, name-change amendment $60, Certificate of Change $30, Certificate of Status $25 short form, copy requests $5 per document plain, E-Submission fees per filing type).
- Plus every additional service the request asks for, counted per document where the page says per document: Plain Copy $5.00, Certified Copy $10.00, Certificate of Existence $25.00 (formation), Certificate of Status Short-Form $25.00 (E-Submission).
- Plus the expedite level on E-Submission: 2 HOUR $150.00, SAME DAY $75.00, 24 HOUR $25.00, ROUTINE $0.00.
- Plus county fees where the form charges them (DOS-1338-f assumed name: corporations $100 per NYC county, $25 per other county).
- BCL Tax on Shares is computed by the page. The approval quotes $0, as DOS charged for 200 no-par shares on 2026-12-03 (owner's decision); a page that shows a tax stops the run before File Document, with the deposit left in the account.
- No service fee is added for paying the draw-down account; the card fee, if Elavon adds one, is shown on its page and must be part of the approved total or the run stops.

Open for the user: whether an existing balance counts toward the deposit (the direction says add the exact amount every time, so the engine does that), and which payment vault holds the card.

## Engine notes
- Service companies pay from the prefunded draw-down account. The balance reads "$.00" when empty. The account in the recording showed a $0 balance, so every Submit would fail until it is replenished; the prepay step above does that for every filing. Check the balance on the payment page before submitting.
- Every filing ends with a Payment Authorization checkbox and, before that, a certify box plus typed signature (except copies, status and E-Submission, which have only the payment box). Both need the user's explicit yes per filing.
- BCL: incorporator name must equal the typed signature.
- Amendments, changes and dissolutions start with an exact DOS ID + entity name match; get both from the DOS entity search first.
- Previews and transaction numbers are kept 3 business days; after a dropped connection, check Retrieve a Saved Transaction before refiling.

## Site reliability
- From the cloud browser, filings.dos.ny.gov and apps.dos.ny.gov returned "upstream connect error … connection termination". The Fly/Steel browsers will likely hit the same; test from the deploy network.
- In the user's Chrome, four tries on 2026-11-24 were cut by the Techloq web filter ("(104) Connection reset by peer"), on `/efiling/1`, `/efiling/2` and then the signed-in home page. The recording shows the site working end to end, so the block is most likely that filter, not DOS. Whitelist filings.dos.ny.gov in Techloq for live runs from that machine.
- The adapter needs retries with backoff and must treat a reset mid-wizard as unknown state.

## Not mapped
- Retrieve a Saved Transaction, Retrieve Images, Service Company Administration and Authenticate were not opened in the recordings. The E-Submission Dashboard was opened (2026-12-03) but no transaction's status page.
- E-Submission after Submission Success: how DOS reports a completed or returned filing (email, Dashboard status).
- Which screen of the dissolution flow holds the extra-copy checkboxes isn't clear in the video; only the fee lines show.
