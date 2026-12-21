// Run with: node --test
// Loads the Apps Script file with fake Google services. All invoices are made up.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'fetchAndSaveWorkspaceInvoices.gs'), 'utf8');

function load(services = {}, props = {}) {
  const store = { ...props };
  const context = vm.createContext({
    Logger: { log() {} },
    Utilities: { sleep() {} },
    MimeType: { GOOGLE_DOCS: 'application/vnd.google-apps.document' },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => store[k] ?? null,
        setProperty: (k, v) => { store[k] = v; },
        setProperties: (o) => Object.assign(store, o),
        deleteProperty: (k) => { delete store[k]; }
      })
    },
    ...services
  });
  vm.runInContext(source, context);
  return { app: context, store };
}

const { app } = load();

test('amounts', () => {
  const cases = [
    ['Subtotal: $90.00\nTax: $10.00\nTotal: $100.00', 100],
    ['Sub-total $90.00\nSub total $90.00\nTotal $100.00', 100],
    ['Amount Due: $42.50', 42.5],
    ['Total due $1,234.56', 1234.56],
    ['Receipt from Example $20.00 Amount paid $20.00', 20],
    ['Total $20.00\nAmount due $0.00', 20],
    ['Total: \u20ac1.234,56', 1234.56],
    ['Total 1234,56 \u20ac', 1234.56],
    ['Total: $1,234', 1234],
    ['Total: 100 EUR', 100],
    ['Total: USD 72.00', 72],
    ['Total in USD\n$72.00', 72],
    ['Total: \u00a512,000', 12000],
    ['Total - $20.00', 20],
    ['Total: -$20.00', -20],
    ['Total tax $5.00\nGrand Total $55.00', 55],
    ['Total: 3 items', 0],
    // Labels first, values after, as PDF text often comes out. The last value is the total.
    ['Subtotal in USD Tax (10%) Total in USD $90.00 $9.00 $99.00', 99],
    ['Example Suite Total in USD Summary for Jan 1 - Jan 31 Subtotal in USD Tax (0%) Total in USD\n' +
      'Example LLC 1 Main St Springfield, ZZ 00000 Tax ID: 00-0000000 $72.00 $72.00 $0.00 $72.00 Page 1 of 2', 72],
    ['Subtotal Tax Total\nNeed help? https://help.example/bills\n\u20ac50,00 \u20ac10,00 \u20ac60,00', 60],
    ['Subtotal Tax Total 50,00 \u20ac 10,00 \u20ac 60,00 \u20ac', 60],
    ['Subtotal Tax Total $90.00 $9.00 $99.00 Amount due $0.00', 99],
    ['Subtotal Tax Total -$90.00 -$9.00 -$99.00', -99],
    ['No money here', 0],
    ['', 0]
  ];
  for (const [text, want] of cases) assert.strictEqual(app.extractAmountFromText_(text), want, text);
});

test('invoice numbers', () => {
  const cases = [
    ['Invoice number: 4567891234', '4567891234'],
    ['Invoice number is in the PDF.', ''],
    ['Invoice date: March 3', ''],
    ['Your invoice INV-001 is ready', 'INV-001'],
    ['Invoice #A-77', 'A-77'],
    ['Invoice No. 2026-01', '2026-01'],
    ['Receipt #1234-5678', '1234-5678'],
    ['Invoice 10045 from Example Co', '10045'],
    ['Renewal receipt for order #5550001111.', '5550001111'],
    ["Here's your confirmation for order number 5550002222. Review your receipt", '5550002222'],
    ['Confirmation Number: 12345678', '12345678'],
    ['Example Shop Order Confirmation', ''],
    ['Invoice number: 9001 for order #5550003333', '9001'],
    [null, '']
  ];
  for (const [text, want] of cases) assert.strictEqual(app.extractInvoiceNumber_(text), want, String(text));
});

test('service is only read from a labelled line', () => {
  assert.strictEqual(app.extractService_('Service: Hosting plan\nTotal: $5.00'), 'Hosting plan');
  assert.strictEqual(app.extractService_('This is a service announcement to update you'), 'N/A');
  assert.strictEqual(app.extractService_('the products and/or services listed below'), 'N/A');
});

test('a forwarded email is recorded under the original sender', () => {
  const fwd = '---------- Forwarded message ---------\nFrom: Example Shop <receipts@shop.example>\nDate: Tue\nSubject: Receipt\n';
  assert.strictEqual(app.vendorOf_('Me <me@example.com>', 'Fwd: Your Example Shop receipt #1111-2222', fwd), 'receipts@shop.example');
  assert.strictEqual(app.vendorOf_('Me <me@example.com>', 'FW: Receipt', '-----Original Message-----\nFrom: billing@shop.example\n'), 'billing@shop.example');
  const wrapped = '---------- Forwarded message ----------\nFrom: *shop.example <http://shop.example>* <\nReceipts+acct_1@pay.example>\nDate: Tue\nTo: <me@example.com>\n';
  assert.strictEqual(app.vendorOf_('Me <me@example.com>', 'Fwd: Receipt', wrapped), 'receipts+acct_1@pay.example');
  assert.strictEqual(app.vendorOf_('Me <me@example.com>', 'Fwd: Receipt', '---------- Forwarded message ---------\nFrom: Example Shop\nDate: Tue\nTo: me@example.com'), 'me@example.com', 'no address in From');
  assert.strictEqual(app.vendorOf_('Me <me@example.com>', 'Fwd: Receipt', 'no header here'), 'me@example.com');
  assert.strictEqual(app.vendorOf_('Shop <billing@shop.example>', 'Receipt', fwd), 'billing@shop.example', 'not a forward');
});

test('currency', () => {
  assert.strictEqual(app.detectCurrency_('Total in EUR 5,00'), 'EUR');
  assert.strictEqual(app.detectCurrency_('Total in the end: \u00a35.00'), 'GBP');
  assert.strictEqual(app.detectCurrency_('Total: $5.00'), 'USD');
});

test('cells cannot run formulas, change type or exceed the Sheets limit', () => {
  assert.strictEqual(app.safeCell_('=IMPORTXML("http://x","//a")')[0], "'");
  assert.strictEqual(app.safeCell_('00123'), "'00123");
  assert.strictEqual(app.safeCell_(12.5), 12.5);
  assert.ok(app.safeCell_('x'.repeat(60000)).length < 50000);
});

// ---- Full run against fake Gmail, Drive and Sheets ----

function attachment(name, text) {
  const blob = { name, text, setName(n) { this.name = n; return this; } };
  return { getName: () => name, getContentType: () => 'application/pdf', copyBlob: () => ({ ...blob }) };
}

function message(id, from, subject, body, attachments = []) {
  return {
    getId: () => id, getFrom: () => from, getSubject: () => subject, getPlainBody: () => body,
    getDate: () => new Date(), getAttachments: () => attachments
  };
}

function world(messages) {
  const sheets = {};
  const files = {};
  const docs = {};
  const mail = [];
  const makeSheet = () => {
    const rows = [];
    return {
      rows,
      appendRow: (r) => rows.push(r),
      setFrozenRows() {},
      getLastRow: () => rows.length,
      getRange: (r, c, n) => ({
        getValues: () => rows.slice(r - 1, r - 1 + n).map((row) => [row[c - 1]]),
        // Sheets drops the apostrophe that forces plain text
        setValues: (v) => v.forEach((row) => rows.push(row.map((x) => (typeof x === 'string' ? x.replace(/^'/, '') : x))))
      })
    };
  };
  const spreadsheet = {
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = makeSheet())
  };
  const folder = {
    getId: () => 'folder',
    getFilesByName: (n) => ({ hasNext: () => n in files, next: () => ({ getUrl: () => files[n] }) }),
    createFile: (b) => { files[b.name] = 'https://drive.example/' + b.name; return { getUrl: () => files[b.name] }; }
  };
  const label = { getThreads: (start) => (start ? [] : messages.map((m) => ({ getMessages: () => [m] }))) };
  const services = {
    GmailApp: { getUserLabelByName: () => label },
    SpreadsheetApp: { openById: () => spreadsheet },
    DriveApp: { getFolderById: () => folder, getFileById: (id) => ({ setTrashed() { delete docs[id]; } }) },
    Drive: { Files: { create: (meta, b) => { assert.ok(meta.name); docs[b.name + b.text] = b.text; return { id: b.name + b.text }; } } },
    DocumentApp: { openById: (id) => ({ getBody: () => ({ getText: () => docs[id] }) }) },
    MailApp: { sendEmail: (m) => mail.push(m) }
  };
  const { app: a } = load(services, { SPREADSHEET_ID: 's', FOLDER_ID: 'f', RECIPIENT_EMAIL: 'me@example.com' });
  return { run: () => a.fetchAndSaveWorkspaceInvoices(), rows: () => sheets['Invoice Tracker'].rows.slice(1), files, docs, mail };
}

test('full run records each invoice once', () => {
  const w = world([
    message('m1', 'Host <Billing@Host.example>', 'Invoice #1001', 'Subtotal: $90.00\nTotal: $100.00', [attachment('invoice.pdf', 'host')]),
    message('m2', 'billing@design.example', 'Invoice #1001', 'Total: $55.00', [attachment('invoice.pdf', 'design')]),
    message('m3', 'billing@cloud.example', 'Your invoice is ready', 'Invoice number is in the PDF.', [attachment('c.pdf', 'Invoice number: 777\nTotal in USD\n$72.00')]),
    message('m4', 'billing@host.example', 'Reminder: Invoice #1001', 'Total: $100.00'),
    message('m5', 'billing@portal.example', 'New bill available', 'Log in to view it.'),
    message('m6', 'billing@suite.example', 'Your invoice is available', 'Your monthly invoice is attached.',
      [attachment('s.pdf', 'Invoice number: 888 Total in USD Summary Subtotal in USD Tax (0%) Total in USD Example LLC $84.00 $84.00 $0.00 $84.00')]),
    message('m7', 'Me <me@example.com>', 'Fwd: Your Example Shop receipt #1111-2222',
      '---------- Forwarded message ---------\nFrom: Example Shop <receipts@shop.example>\n\nYou paid $49.99'),
    message('m8', 'orders@domains.example', 'Renewal receipt for order #5550001111.', 'Subtotal: $80.98\nTax: $0.00\nTotal: $80.98')
  ]);
  w.run();

  assert.deepStrictEqual(w.rows().map((r) => [r[10], r[0], r[4]]), [
    ['billing@host.example', '1001', 100],
    ['billing@design.example', '1001', 55],
    ['billing@cloud.example', '777', 72],
    ['billing@portal.example', 'NEEDS REVIEW', 0],
    ['billing@suite.example', '888', 84],
    ['receipts@shop.example', '1111-2222', 49.99],
    ['orders@domains.example', '5550001111', 80.98]
  ]);
  assert.strictEqual(Object.keys(w.files).length, 4, 'same-named attachments stay separate');
  assert.strictEqual(Object.keys(w.docs).length, 0, 'temporary Docs are trashed');
  assert.match(w.mail[0].subject, /Success/);

  w.run();
  assert.strictEqual(w.rows().length, 7, 'second run adds nothing');
  assert.strictEqual(w.mail.length, 1, 'and sends no email');
});
