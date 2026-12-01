# NY Department of State: Division of Corporations On-Line Filing System (service company)

Status: MAPPED FROM THE USER'S SCREEN RECORDING (2026-11-24, five clips). The user drove the site signed in as the Keystone Filings service company; this map was written from the video frames. The site itself was never reachable from the cloud browser, and the user's Chrome kept being reset by its Techloq filter (see "Site reliability"). The recording shows each flow up to its final button (File Document or Submit); the map stops there. Real entity names, DOS IDs, people, addresses, emails, the user ID and the draw-down account number seen in the video are left out on purpose.

Updated 2026-12-01 from the recording of a real domestic LLC formed end to end (`docs/walks/ny-dos-2026-12-01.md`): a draw-down deposit by card through Converge, the LLC long form with its live labels, Preview, Payment Information, File Document and the Confirmation page, and the filing receipt e-mail. Where the Nov 24 notes and the recording differ, the recording wins and is marked "(Dec 1)".

Base: `https://filings.dos.ny.gov/ords/r/corpanc/` (Oracle APEX; URLs carry `?session=<APEX session id>`; don't hard-code it). Two APEX applications share one sign-in and one session id (Dec 1):
- `ecorp`: the service company's home `/ecorp/ecorphome` (the menu's Home links to `/ecorp/2`), the Drawdown Deposit page `/ecorp/210?clear=210`, and the deposit's return page `/ords/f?p=92201:211:<session>:::P211_SSL_...` (Replenishment Status).
- `efiling`: the formation wizard. Home's first row opens `/efiling/1?request=<...>`; then `/efiling/2?p2_filing_type=DBC|DLLC&...` (name), `/efiling/4?clear=4` (long form), `/efiling/6?p6_tra_record_id=<id>` (Preview), `/efiling/9?p9_filing_type=DLLC&p9_tra_record_id=<id>&clear=9` (Payment Information), `/efiling/22?p22_tra_record_id=<id>&p22_ssl_result_message=APPROVAL&clear=22` (Confirmation). The `tra_record_id` is the same number on Preview, Payment and Confirmation.
- A run starts on the ecorp home page: only its pages have "Replenish DD Account".

Legend: `*` = required. FINAL = the button that files and charges. STOP = attestation box or typed signature (the engine must have the user's own approval for these).

## Common page chrome (signed in)
- Header: "Department of State", breadcrumb "Form a Corporation or Business ▸ Division of Corporations On-Line Filing System".
- ecorp pages (home, Drawdown Deposit, Replenishment Status): yellow menu bar Home ▾ (drop-down: Copy Request, Document Authentication) · Replenish DD Account · Retrieve Images · Service Company Administration ▾. Top right: User ID: <id> · Change Password · Log Out.
- efiling pages (the formation wizard, Dec 1): the menu bar has **only Home ▾**; top right "Change Password · Logout" (no User ID). There is no Replenish DD Account link on these pages. Whether the APEX menu entries are links or `role="menuitem"` can't be told from a video; the engine accepts both.
- Footer: Accessibility, Contact, Disclaimer, Language Access, Privacy Policy.
- Errors show as a yellow toast "1 error has occurred" plus a red line under the field.
- The browser's own autofill drop-downs appear on many fields in the video; they are Chrome, not the site.

## Screen A: Home (service company)
- "Welcome to the Department of State On-Line Filing System".
- Filing Evidence notice: status / rejection questions go to dosSCinquiries@dos.ny.gov; filing-evidence corrections and affidavits of loss to dosCorpFilingReceipt@dos.ny.gov; documents not orderable online to dos.sm.corp.NYSDeptofStateCopyUnit@dos.ny.gov.
- "On-Line Filings for Service Company Filers":
  1. Domestic Business Corporation (For Profit) and Domestic Limited Liability Company (formation, Screens B to F)
  2. Articles of Dissolution - Domestic Limited Liability Company (Screen G; a dash on the live page, Dec 1)
  3. Certificate of Amendment (name change only) (Screen H)
  4. Certificate of Change - By Entity (Screen I)
  5. Retrieve a Saved Transaction
- "Requests for Copy of Document(s) or Certificate of Status": Copy of Document (Screen J) · Retrieve a previously processed copy request or certificate of status (kept 3 business days) · Certificates of Status (Screen K). Red note: copies not available online go by email to the copy unit or the Customer Service Desk bin.
- Authenticate.
- E-Submission entries (Screen L): Initial Organization Filing, Amend an Existing Record, Assumed Name Filing, Assumed Name Amendment, E-Submission Dashboard.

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

## Screen D1: BCL main form (one long page, heading "CERTIFICATE OF INCORPORATION OF <NAME>")
| Section | Fields and options |
|---|---|
| Opening Statement (optional) | checkbox "Include following statement (not required by statute)": "I, the undersigned, a natural person of at least eighteen (18) years of age … hereby certify:" |
| Corporation Name | *Name (prefilled, read-only), English Translation (read-only) |
| Purposes | fixed standard all-purpose clause text |
| County | *County select (every NY county) |
| Shares | *Number of Shares, *Share Value select (No Par Value or par value), Tax On Shares $ (shown 0.00 for 200 no-par shares) |
| Service of Process | *Select One radio: enter SOP information, or select a Service Company. Enter: button "The Corporation" fills SOP Name "THE CORPORATION"; *SOP Name, *Address, Address 2, *City, *State (NY default), *Postal Code. Optional checkbox for the SOP email statement: E-mail, Confirm E-mail. Select: "-- Select Service Company --" list of registered service companies; a pick autofills name and address. Red disclaimer: if you select a service company, DOS gives that company your contact details, including your email. |
| Registered Agent (optional) | checkbox "Check if applicable"; *Select One: enter RA information or select a Registered Agent Company; *RA Name, *Address, Address 2, *City, *State (NY), *Postal Code |
| Effective Date (optional) | checkbox; *Select One: upon filing / on a date; Effective Date (calendar) |
| Duration Date (optional) | checkbox; perpetual / until a date; Duration Date (calendar) |
| Liability Statement (optional) | checkbox; director-liability text (BCL 719 wording) |
| Preemptive Rights Statement (optional) | checkbox; BCL 622 text |
| Incorporator | buttons "Service Company Address", "SOP Address" (autofill); *First Name, Middle Initial, *Last Name, *Address, Address 2, *City, *State, *Postal Code |
| Signature | STOP. Text: "I certify that I have read the above statements, I am authorized to sign this Certificate of Incorporation, that the above statements are true and correct … my signature typed below constitutes my signature." *Signature of Incorporator (typed). Validation: "The Name of the Incorporator and the Signature of the Incorporator must be the same." |
| Filer | buttons Service Company Address / SOP Address / Incorporator Address; *Filer Name, *Address, Address 2, *City, *State, *Postal Code |
- Buttons: < Go Back · Cancel · Save for Later · Continue >. After a failed Continue the title gains "- Filing" and the same form shows the errors.

## Screen D2: LLC main form ("Articles of Organization for a Domestic Limited Liability Company - Filing", `/efiling/4`)
As recorded on Dec 1. Region titles carry "(optional)" where shown. Every optional clause is a row "Check if Applicable:" whose box reads **"Include following statement (not required by statute)"**; the clause's own fields stay greyed out (inactive) until it is ticked. Unfocused inputs are drawn grey in this theme, so grey alone does not mean disabled. A centre heading repeats "ARTICLES OF ORGANIZATION / OF / <name> / Under Section 203 …".
| Section | Fields and options |
|---|---|
| Opening Statement (optional) | box "Include following statement (not required by statute - do not check if the organizer is a business entity)": "THE UNDERSIGNED, being a natural person of at least eighteen (18) years of age …" |
| Limited Liability Company Name | "The name of the limited liability company is:" *Name: **empty and editable on load** (Dec 1; the Nov 24 notes said read-only), English Translation |
| Purposes (optional) | clause box; the "any lawful act or activity" text |
| County | *County select, "-- Select One --", every county in UPPER CASE |
| Service of Process (Enter Service of Process Information or Select from list of Service of Process Companies) | *Select One: (•) "enter Service of Process information OR" (preselected) / ( ) "select a Service Company". Button "The LLC" fills "THE LLC". *Service of Process Name, *Address and a **second line with no label**, *City, *State (NY), *Postal Code. Clause box for the e-mail statement ("… process against the corporation has been served electronically …", "corporation" even on the LLC form): E-mail, Confirm E-mail. Service-company picker and disclaimer as BCL. |
| Registered Agent (…) (optional) | clause box; *Select One enter / select a Registered Agent Company; *Registered Agent Name, *Address (two lines), *City, *State (NY), *Postal Code |
| Management Structure (optional) | clause box; *Select One: One or more members (preselected) / A class or classes of members / One or more managers / A class or classes of managers |
| Effective Date (optional) | clause box; *Select One: "upon filing of these Articles of Organization with the Department of State" (preselected) / "on" + an unlabelled date box with a calendar |
| Dissolution Date (optional) | clause box; perpetual existence (preselected) / latest date to dissolve (date box) |
| Liability Statement (optional) | clause box; the indemnification text |
| Organizer | buttons Service Company Address / SOP Address (copies the SOP address, not the name); *Organizer Name; Address (two lines, the second unlabelled), City, State, Postal Code are **not** starred |
| Signature | STOP. "I certify that I have read the above statements, I am authorized to sign these Articles of Organization, that the above statements are true and correct to the best of my knowledge and belief and that my signature typed below constitutes my signature." *Signature (typed) |
| Filer | buttons Service Company Address (fills both address lines, city in upper case, state and ZIP, not the name) / SOP Address / Organizer Address; *Filer Name, *Address, a second line marked with a lone "*", *City, *State, *Postal Code |
- Buttons: < Go Back · Cancel · Save for Later · Continue > (about 3 s to Preview on Dec 1).

## Screen E: Preview (both; title "… - Preview", `/efiling/6?p6_tra_record_id=<id>`)
- Rendered document: "FIRST: The name of the limited liability company is: <NAME>", "SECOND: The county … is <COUNTY>.", "THIRD: The Secretary of State is designated as agent …" with the SOP name and address, the clauses ticked (FOURTH: effective date, FIFTH: indemnification on Dec 1), the certification, the typed signature, "<NAME>, ORGANIZER" (or incorporator) with address, and a "Filed by:" block.
- Buttons: < Go Back · Print Preview · Continue > (a blank page for about 4 s, then Payment Information).

## Screen F: Payment Information (both; title "… - Payment Information", `/efiling/9`)
- Optional Information: Customer Reference Number (text); "Federal Employee Identification Number of Entity Being Formed (FEIN):" (text, ? help). The FEIN box is left empty: a formation's EIN is applied for after the state accepts it (decision 9, `docs/plan-review.md`).
- Additional Services checkboxes: "Plain Copy ($ 5.00)", "Certified Copy ($ 10.00)", "Certificate of Existence ($ 25.00)" (a space after "$"); none ticked on load; the fee rows update in place.
- Fee Information (Dec 1, LLC): every row always shown, "label : amount": Certificate Filing Fee : $200.00, Tax on Shares : $0.00, Plain Copy Fee : $5.00 (or $0.00), Certified Copy Fee : $0.00, Certificate of Existence Fee : $0.00, TOTAL FEE : $205.00.
- Fee Information:
  - BCL: Certificate Filing Fee $125.00 + Tax on Shares (computed; $0.00 shown for 200 no-par shares) + extras. Seen total $165.00 with all three extras.
  - Correction (Nov 26, decision 16): the owner confirmed on the live checkout that New York charges the tax on shares under Tax Law s.180 (5 cents a no-par share, 1/20 of 1% of total par value, at least $10). The $0.00 above is not the amount charged; the fee table quotes s.180.
  - LLC: Certificate Filing Fee $200.00, Tax on Shares $0.00, Plain $5, Certified $10, Existence $25. Seen TOTAL FEE $240.00.
- E-mail Address: "Please provide an e-mail address to send the filing receipts and related documents": Distribution E-mail Address (read-only, from the service-company profile), Cc E-mail Address.
- Payment: *Select One: Credit Card / Drawdown Account, **Drawdown Account preselected** (Dec 1). Under it the account select **with no label of its own** ("--Select One --" / "<COMPANY> - F<nn>"). "Account Balance" is blank until an account is picked, then shows in its own cell (e.g. "$205.00"; DOS writes zero as "$.00"). "Payment Redirect": "Credit Card payments will be redirected to our credit card payment processor to process your payment. After processing the payment is complete you will be returned to this site."
- E-mail Address: "Distribution E-mail Address :" is plain text from the service-company profile (not an input); Cc E-mail Address is a text box.
- Payment Authorization: STOP. "Please check the box below to authorize payment:" Checkbox "By checking this box I authorize that the total fee listed above will be charged to my credit card or drawdown account." Refund Policy: DOS does not refund fees.
- Buttons: < Go Back · **File Document (FINAL)**. No expedite choice on this page (expedite exists only in E-Submission, Screen L).
- After File Document (Dec 1): the page greys out with a spinner and both buttons disabled for about 14 s (no pop-up, no card step), then the Confirmation page.

## Screen F2: Confirmation (title "… - Confirmation", `/efiling/22?…&p22_ssl_result_message=APPROVAL…`)
- Region "Confirmation page": "Your document has been submitted for filing." / "DOS ID : <7-digit DOS ID>" / "Entity Name : <the name as typed on the form>" / "File Number : <12 digits, the first six the date as YYMMDD>" / "A filing acknowledgement will be emailed to you at the email address you provided. If you have any questions or if you do not receive your filing acknowledgement, please contact the Department of State at Corporations@dos.ny.gov ."
- Button "Return Home". No download and no receipt on the page.

## Filing receipt e-mail (Dec 1)
- About 40 s after the Confirmation page, to the Distribution E-mail Address (and the Cc address if one was given), from a dos.ny.gov no-reply sender. Subject `<DOS ID> <ENTITY NAME IN CAPITALS>`.
- Body: "… The ARTICLES OF ORGANIZATION has been filed by the Department of State." Boxed fields DOS ID, Entity Name, County, Filing Date (MM/DD/YYYY), Statement Due (MM/DD/YYYY, the biennial statement, end of the month two years on). Notes on keeping the receipt, the biennial statement, the EIN and reporting it to NY Tax.
- Attachments: "Filing Receipt.pdf" and, when ordered, "Plain Copy.pdf". The PDFs come only this way. This e-mail is the state's acceptance of the formation (decision 9).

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
1. E-Submission Filing Selection: *Business Category (DOMESTIC / FOREIGN / a third category whose types are Non-DOS ID, Other and the name reservations), *Entity Type, *Filing Type & Section of Law. Each list loads after the one before it.
   - Domestic entity types: Benefit Corporation, Benevolent Order, Business Corporation, Condominium, Cooperative Corporation (and Worker Cooperative), Design Professional Service Corporation, Designation of the Secretary of State, General Association, Harness Horse Race Meeting Corporation, Housing Development Fund Company (Art. XI), Joint Stock Association, Limited Liability Company, Limited Partnership, Limited-Profit Housing Company (Art. 2 PHFL & BCL / & NPCL), Not-for-Profit Corporation (plus its special kinds: board of trade, community mental health, fire, HDFC, land bank, local development, militia, public cemetery, university faculty practice), Professional Service Corporation, Professional Service LLC, Religious Corporation, and more below the fold.
   - Foreign entity types: Business Corporation, Designation of the Secretary of State, General Association, LLC, LP, Not-for-Profit Corporation, Professional Service Corporation, Professional Service LLC, Religious Corporation, NY Registered Foreign LLP.
   - Third category: Non-DOS ID, Other, Reservation of Domestic/Foreign Business Corporation, LLC, LP, Not-for-Profit Corporation.
   - Filing types seen: Domestic LLC → "Articles of Organization - Limited Liability Company Law - 203", "Certificate of Assumed Name"; Professional Service LLC → "Articles of Organization - … - 1203", "Certificate of Consolidation"; Religious → "Certificate of Incorporation - Religious (Article 9) - 180", "Certificate of Consolidation"; Harness Horse Race → "Certificate of Incorporation - … - 302", "Certificate of Consolidation".
   - Buttons < Go Back · Reset · Continue >.
2. For a new entity: Proposed Entity Name ("The name of the entity is:" Name). For an existing one: "E-Submission Amendment Entity Selection" (*DOS ID or *Entity Name, Search).
3. Filing Information: Submitter Name and Address (from profile; *Email Address, CC Email Address); Customer Reference Number (optional); Document Imaging: *Upload Document (file chooser; error "File upload details not found. Please try again." if none); Additional Services: *Level Of Service: 2 HOUR $150.00 / SAME DAY $75.00 / 24 HOUR $25.00 / ROUTINE $0.00; Additional Services: Plain Copy ($5.00 per document), Certified Copy ($10.00 per document), Certificate of Status Short-Form ($25.00).
   - Fee Summary: Filing Fee (Articles of Organization LLC $200.00; Certificate of Assumed Name for an LLC $25.00), Expedited Service Fee, Plain/Certified/Status fees, Total Fees (seen $355.00 = 200 + 150 + 5; $175.00 = 25 + 150).
   - < Go Back · Reset · Continue >.
4. Payment: recap (Business Type, Filing Type, Entity Name, File Name, each fee, Total); *Drawdown Account, Balance; Payment Authorization STOP; < Go Back · Reset · **Submit (FINAL)**.

## Screen M: Replenish DD Account (fund the draw-down account)
- Drawdown Deposit (ecorp `/ecorp/210?clear=210`, heading "Drawdown Deposit"): panel Service Company: "Company Name:" (display), "* Drawdown Accounts:" select ("Select One" / "<COMPANY> - F<nn>"), "Account Balance:" (blank until an account is picked, then e.g. "$.00"), "* Deposit Amount:" (greyed out until an account is picked; the person typed "205"). Panel Payment Authorization: "Please check the box below to authorize payment:" and a **required** box "By checking this box I authorize the amount listed above to be charged to my credit card."; Refund Policy. Panel Payment Redirect: "You will be redirected to our credit card payment processor …". Buttons < Go Back · Reset · Continue. An empty panel "Hidden Items" below.
- Error without an account picked: toast "You need to login. Please select a drawdown account." and inline "Please select a drawdown account."
- Continue (about 4 s): APEX posts the page, then Converge hosted payments (Elavon, `api.convergepay.com/hosted-payments/`), a single-page app in two steps:
  1. `#!/payment-method`: "Cancel Payment", "Order Section" with "Amount <N.NN> USD", the note "After you submit your payment, do not close your browser. </br>Please wait to be redirected back to the on-line filing application." (the tag shows as text), **Checkout**.
  2. `#!/payment-form`: "< Back to Order Section", Payment Card (Visa / Mastercard / Amex / Discover), Card Number *, Expiration Date(MMYY) * (shown as MM/YY), CVV2 *; **Submit Payment** stays disabled until all three are valid ("CVV2 is required" when it is cleared). No fee is added.
- After Submit Payment (about 3 s): `#!/payment-response` (blank), DOS `/ords/ecorp/converge/redirect` ("Please do not close your browser until processing is complete and you are taken to the next page.", spinner), then **Replenishment Status** (`f?p=92201:211:…`): panel headed **"Deposit Sucessful"** (sic), "The deposit was successful. The new balance is listed below.", and the Service Company panel with the new Account Balance. Its address carries the processor's answer as `P211_SSL_RESULT_MESSAGE`, `P211_SSL_APPROVAL_CODE`, `P211_SSL_AMOUNT`, `P211_SSL_CARD_NUMBER`, `P211_SSL_TXN_ID` …: never record that address as is.
- The engine replenishes this account itself before every filing, with the card saved for the account's state fees. See "Prepay step (before every NY DOS filing)" below.

## Prepay step (before every NY DOS filing)
Direction from the user (voice note, 2026-11-24): every NY DOS filing starts by funding the draw-down account with exactly what that filing will cost, and only then starts the filing. The other states (NJ, FL) take the saved card straight into their own payment form instead. The engine must work the same whatever account it runs in: Keystone's own service-company account, or an enterprise subscriber's.

Order of a run:
1. Sign in as the account's service company (Common page chrome).
2. Compute the filing's exact total (rules below) from the approved request. It must equal the total on the client's approval; if the two differ, stop before the deposit and send the filing back for re-approval.
3. Menu **Replenish DD Account** (Screen M). Pick the account's draw-down account (the one named in the account's NY portal settings; with one listed, that one). Read the Account Balance before.
4. Enter the exact total in *Deposit Amount. Tick Payment Authorization (STOP: covered only by the client's approval of this filing's fees).
5. Continue to Converge. Check the Order Section amount equals the total to the cent; otherwise stop. Checkout, then enter the saved card for this account's NY state fees (from the payment vault at run time, never stored on the worker, never in logs, screenshots or page copies: mask the card fields in the recorder). Submit Payment (FINAL for the deposit).
6. Back on DOS (Replenishment Status), confirm the deposit: the text "deposit was successful" (the panel heading is misspelled "Sucessful", so don't match on it) and an Account Balance that went up by exactly the total. Record the deposit (amount, balance before and after, time, the approval code and transaction id from the return address, never its card number) on the filing as a submit intent of its own, so a crash after Submit Payment is never followed by a second deposit. A deposit with no confirmation goes to reconciliation, like a filing.
7. Click **Home** (Screen A) and start the filing from the menu as mapped above.
8. On the filing's Payment screen pick Drawdown Account, check the balance covers the Total Fee, and that the Total Fee equals the deposited amount. Then the usual Payment Authorization and FINAL button.

Cost rules (the deposit amount):
- Base filing fee by filing type, from `config/fees.json` NY (LLC Articles $200, BCL Certificate of Incorporation $125 plus Tax on Shares as the page computes it, dissolution $60, name-change amendment $60, Certificate of Change $30, Certificate of Status $25 short form, copy requests $5 per document plain, E-Submission fees per filing type).
- Plus every additional service the request asks for, counted per document where the page says per document: Plain Copy $5.00, Certified Copy $10.00, Certificate of Existence $25.00 (formation), Certificate of Status Short-Form $25.00 (E-Submission).
- Plus the expedite level on E-Submission: 2 HOUR $150.00, SAME DAY $75.00, 24 HOUR $25.00, ROUTINE $0.00.
- Plus county fees where the form charges them (DOS-1338-f assumed name: corporations $100 per NYC county, $25 per other county).
- BCL Tax on Shares is computed by the page; the engine can't know it before the form is filled. Until that is mapped, a BCL filing quotes the tax from the share answers at approval and stops if the page shows a different amount.
- No service fee is added for paying the draw-down account; the card fee, if Elavon adds one, is shown on its page and must be part of the approved total or the run stops.

Open for the user: whether an existing balance counts toward the deposit (the direction says add the exact amount every time, so the engine does that), and which payment vault holds the card.

## Engine notes
- Service companies pay from the prefunded draw-down account. The account in the Nov 24 recording showed a $0 balance; on Dec 1 the person deposited exactly the filing's total ($205.00 from "$.00") and Payment Information then showed a balance equal to the TOTAL FEE, as the prepay step intends. Check the balance on the payment page, after picking the account, before submitting.
- EIN timing (decision 9, Dec 1): a formation is filed with the state first and its EIN applied for after the state accepts it, in every state. For NY, acceptance is the DOS filing receipt e-mail, recorded as the filing's outcome; the FEIN box on Payment Information stays empty. The deposit still comes first in a NY run.
- Every filing ends with a Payment Authorization checkbox and, before that, a certify box plus typed signature (except copies, status and E-Submission, which have only the payment box). Both need the user's explicit yes per filing.
- BCL: incorporator name must equal the typed signature.
- Amendments, changes and dissolutions start with an exact DOS ID + entity name match; get both from the DOS entity search first.
- Previews and transaction numbers are kept 3 business days; after a dropped connection, check Retrieve a Saved Transaction before refiling.

## Site reliability
- From the cloud browser, filings.dos.ny.gov and apps.dos.ny.gov returned "upstream connect error … connection termination". The Fly/Steel browsers will likely hit the same; test from the deploy network.
- In the user's Chrome, four tries on 2026-11-24 were cut by the Techloq web filter ("(104) Connection reset by peer"), on `/efiling/1`, `/efiling/2` and then the signed-in home page. The recording shows the site working end to end, so the block is most likely that filter, not DOS. Whitelist filings.dos.ny.gov in Techloq for live runs from that machine.
- The adapter needs retries with backoff and must treat a reset mid-wizard as unknown state.

## Not mapped
- Retrieve a Saved Transaction, Retrieve Images, Service Company Administration, Authenticate, and the E-Submission Dashboard were not opened in the recording.
- Where Home leads from the efiling pages, and what their Home ▾ drop-down holds (Dec 1 shows only that Replenish DD Account is not among the top entries).
- The business corporation's long form and payment page since Nov 24 (its name box was read-only then; the LLC's is empty now).
- An error after File Document, and the Effective Date box's date format (no date was typed on Dec 1). Whether DOS enforces the "*" on the Filer's second address line.
- Which screen of the dissolution flow holds the extra-copy checkboxes isn't clear in the video; only the fee lines show.
