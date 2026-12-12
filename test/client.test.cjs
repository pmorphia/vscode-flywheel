const assert = require('node:assert/strict');
const { test } = require('node:test');
const { parseMessages, frame } = require('../extension.js');

test('frames and splits language server messages', () => {
  const a = frame({ jsonrpc: '2.0', id: 1, result: { text: 'é' } });
  const b = frame({ jsonrpc: '2.0', method: 'x', params: {} });
  const joined = Buffer.concat([a, b]);
  // Split mid-message: the first message parses, the rest waits for more bytes.
  const partial = parseMessages(joined.subarray(0, a.length + 5));
  assert.equal(partial.messages.length, 1);
  assert.equal(partial.messages[0].result.text, 'é');
  const all = parseMessages(Buffer.concat([partial.rest, joined.subarray(a.length + 5)]));
  assert.deepEqual(all.messages, [{ jsonrpc: '2.0', method: 'x', params: {} }]);
  assert.equal(all.rest.length, 0);
});

// A stand-in for the parts of the vscode module that completionItem uses.
const fakeVscode = {
  CompletionItem: class { constructor(label, kind) { this.label = label; this.kind = kind; } },
  MarkdownString: class { constructor(value) { this.value = value; } },
  SnippetString: class { constructor(value) { this.value = value; } },
  TextEdit: { insert: (position, text) => ({ position, text }) },
};
const fakeRange = r => ({ start: r.start, end: r.end });

test('maps snippet completions with an added import', () => {
  const { completionItem } = require('../extension.js');
  const item = completionItem(fakeVscode, {
    label: '__window__', kind: 15, detail: 'a desktop window', sortText: '0__window__',
    documentation: { kind: 'markdown', value: 'Opens a window.' },
    insertTextFormat: 2,
    textEdit: { range: { start: { line: 3, character: 0 }, end: { line: 3, character: 10 } }, newText: 'var window = desktop.window()\n$0' },
    additionalTextEdits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: 'import desktop\n' }],
    command: { title: '', command: 'editor.action.triggerSuggest' },
  }, fakeRange);
  assert.equal(item.kind, 14);
  assert.ok(item.insertText instanceof fakeVscode.SnippetString);
  assert.equal(item.insertText.value, 'var window = desktop.window()\n$0');
  assert.deepEqual(item.range, { start: { line: 3, character: 0 }, end: { line: 3, character: 10 } });
  assert.equal(item.additionalTextEdits[0].text, 'import desktop\n');
  assert.equal(item.documentation.value, 'Opens a window.');
  assert.equal(item.sortText, '0__window__');
  assert.equal(item.command.command, 'editor.action.triggerSuggest');
});

test('maps plain completions as plain text', () => {
  const { completionItem } = require('../extension.js');
  const item = completionItem(fakeVscode, { label: 'length', kind: 2, detail: 'int', insertText: 'length' }, fakeRange);
  assert.equal(item.insertText, 'length');
  assert.equal(item.range, undefined);
});

test('the offline templates cover pages and windows', () => {
  const { TEMPLATES } = require('../extension.js');
  const page = TEMPLATES.find(t => t.label === '__page__'), window = TEMPLATES.find(t => t.label === '__window__');
  assert.equal(page.module, 'html.*');
  assert.match(page.body, /^<html>\n\t<head>/);
  assert.equal(window.module, 'desktop');
  assert.equal(window.body, 'var window = desktop.window()\nwindow.load <>\n\t$0\n</>\nwindow.run');
});
