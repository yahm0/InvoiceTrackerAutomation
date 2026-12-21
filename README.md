# Invoice Tracker Automation

[![Test](https://github.com/yahm0/InvoiceTrackerAutomation/actions/workflows/test.yml/badge.svg)](https://github.com/yahm0/InvoiceTrackerAutomation/actions/workflows/test.yml)

A Google Apps Script that reads invoice emails in Gmail, pulls out the invoice number, amount and currency, saves the attachments to Drive, and adds one row per invoice to a Google Sheet. It runs on a schedule inside your own Google account, with no server.

## How it works

```mermaid
flowchart LR
    G["Gmail<br/>labelled emails"] --> D{"Already<br/>recorded?"}
    D -->|yes| X["Skip"]
    D -->|no| P["Read subject, body<br/>and PDF text"]
    P --> F["Save attachments<br/>to Drive"]
    F --> S["Add rows<br/>to the Sheet"]
    S --> N["Email a summary"]
```

Example rows (made-up data, from the test suite):

| Invoice Number | Vendor | Amount | Where the number was found |
|---|---|---|---|
| 1001 | billing@host.example | 100.00 | Subject. The $90.00 subtotal is ignored |
| 1001 | billing@design.example | 55.00 | Subject. Same number, different vendor, so it is kept |
| 777 | billing@cloud.example | 72.00 | PDF attachment |
| NEEDS REVIEW | billing@portal.example | 0 | Nowhere, so it is flagged instead of dropped |

## Design notes

- **Nothing is dropped silently.** An email with no invoice number is recorded as `NEEDS REVIEW`.
- **Duplicates** are matched on Gmail message ID, and on vendor plus invoice number.
- **Amounts** are taken from the most trusted label first (amount due, then amount paid, grand total, total). Subtotals are ignored. `1,234.56` and `1.234,56` are both read correctly.
- **PDF tables** that list their labels before their values (`Subtotal Tax Total ... $90.00 $9.00 $99.00`) are read as a table, so the total is the last value, not the first.
- **Receipts without an invoice number** are recorded under their order or confirmation number.
- **Forwarded emails** are recorded under the original sender, not the person who forwarded them.
- **Email is untrusted input.** Every text cell is written as plain text, so an email containing `=IMPORTXML(...)` cannot run a formula in your sheet.
- **Time limit.** Apps Script stops a run at 6 minutes. The script saves its place at 5.5 minutes and continues on the next run.
- **Temporary errors** are retried with increasing waits.

## Setup

1. Create a project at [script.google.com](https://script.google.com). Replace `Code.gs` with `fetchAndSaveWorkspaceInvoices.gs`.
2. In Project Settings, turn on "Show appsscript.json manifest file in editor". Replace its contents with `appsscript.json` from this repo.
3. Run `setup` and approve access. It creates the spreadsheet, the Drive folder and an `Invoices` Gmail label, and prints the sheet's link in the log.
4. In Gmail, create a filter that applies the `Invoices` label to your invoice emails.
5. Run `fetchAndSaveWorkspaceInvoices` and check the rows.
6. Run `installTrigger` to repeat it every 6 hours. `removeTrigger` stops it.

## Settings

Set these in Project Settings > Script Properties. `setup` fills in the first three.

| Property | Default | Meaning |
|---|---|---|
| `SPREADSHEET_ID` | created by `setup` | Sheet that receives the rows |
| `FOLDER_ID` | created by `setup` | Drive folder for attachments |
| `RECIPIENT_EMAIL` | your address | Where summaries and errors go |
| `SHEET_NAME` | `Invoice Tracker` | Tab name |
| `LABEL_NAME` | `Invoices` | Gmail label to read |
| `SENDER_EMAILS` | empty (any sender) | Comma-separated allow-list |
| `NOTIFY_ON_SUCCESS` | `true` | Email a summary when new invoices are added |
| `DEBUG` | `false` | Extra logging |
| `ENABLE_VISION_OCR` | `false` | Use Cloud Vision when Drive can't read a scanned PDF |
| `CLOUD_PROJECT_NUMBER` | none | Needed for Vision OCR, with the Vision API and billing enabled |

## Tests

```bash
node --test
```

The tests load the script with fake Gmail, Drive and Sheets services, so they need no Google account and no packages (Node 20 or later).

## Troubleshooting

| Problem | What to do |
|---|---|
| "Configuration incomplete" | Run `setup` |
| Amount is 0 | The email uses a label the script doesn't know. Add it to `AMOUNT_PATTERNS` and add a case to the tests |
| Row says `NEEDS REVIEW` | Fill in the number by hand. The email won't be processed again |
| Start over | Delete the rows below the header and run it again |

Only emails from the last year are read. Run details are in the `Logs` tab.

## License

[MIT](LICENSE)
