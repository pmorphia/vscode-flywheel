// Starts `flywheel --lsp` for Flywheel files and connects it to VS Code's language features:
// diagnostics, hover, go to definition, references, rename, completion (with snippets, whole-line
// templates, and imports added as needed), document symbols, formatting, and optional ghost
// parentheses on calls written without them. A small JSON-RPC client keeps the extension free of runtime dependencies.
'use strict';
const { spawn } = require('node:child_process');

// Splits a byte stream into LSP messages: `Content-Length: n\r\n\r\n` + n bytes of JSON.
// Returns the parsed messages and the unconsumed remainder.
function parseMessages(buffer) {
  const messages = [];
  while (true) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd < 0) break;
    const header = buffer.subarray(0, headerEnd).toString('ascii');
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.subarray(headerEnd + 4);
      continue;
    }
    const length = Number(match[1]);
    if (buffer.length < headerEnd + 4 + length) break;
    messages.push(JSON.parse(buffer.subarray(headerEnd + 4, headerEnd + 4 + length).toString('utf8')));
    buffer = buffer.subarray(headerEnd + 4 + length);
  }
  return { messages, rest: buffer };
}

function frame(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
}

class Client {
  constructor(command, onNotification, onExit) {
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = Buffer.alloc(0);
    this.process = spawn(command, ['--lsp'], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.process.stdout.on('data', chunk => {
      const { messages, rest } = parseMessages(Buffer.concat([this.buffer, chunk]));
      this.buffer = rest;
      for (const message of messages) {
        if (message.id !== undefined && this.pending.has(message.id)) {
          const { resolve, reject } = this.pending.get(message.id);
          this.pending.delete(message.id);
          if (message.error) reject(new Error(message.error.message));
          else resolve(message.result);
        } else if (message.method) onNotification(message.method, message.params);
      }
    });
    this.process.on('error', error => onExit(error));
    this.process.on('exit', code => {
      for (const { reject } of this.pending.values()) reject(new Error('language server exited'));
      this.pending.clear();
      onExit(code === 0 || code === null ? null : new Error(`flywheel --lsp exited with code ${code}`));
    });
  }
  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process.stdin.write(frame({ jsonrpc: '2.0', id, method, params }));
    });
  }
  notify(method, params) {
    this.process.stdin.write(frame({ jsonrpc: '2.0', method, params }));
  }
}

function activate(context) {
  const vscode = require('vscode');
  const config = vscode.workspace.getConfiguration('flywheel');
  if (!config.get('languageServer.enabled', true)) return;
  const selector = [{ language: 'flywheel' }];
  const diagnostics = vscode.languages.createDiagnosticCollection('flywheel');
  context.subscriptions.push(diagnostics);
  let alive = true;
  const client = new Client(
    config.get('path', 'flywheel'),
    (method, params) => {
      if (method !== 'textDocument/publishDiagnostics') return;
      diagnostics.set(
        vscode.Uri.parse(params.uri),
        params.diagnostics.map(d => {
          const item = new vscode.Diagnostic(range(d.range), d.message, vscode.DiagnosticSeverity.Error);
          item.source = 'flywheel';
          return item;
        }),
      );
    },
    error => {
      alive = false;
      if (error)
        vscode.window.showWarningMessage(
          `Flywheel language server unavailable (${error.message}). Set "flywheel.path" to the flywheel compiler.`,
        );
    },
  );
  const position = p => new vscode.Position(p.line, p.character);
  const range = r => new vscode.Range(position(r.start), position(r.end));
  const location = l => new vscode.Location(vscode.Uri.parse(l.uri), range(l.range));
  const at = (document, p) => ({ textDocument: { uri: document.uri.toString() }, position: { line: p.line, character: p.character } });
  const ask = (method, params) => (alive ? client.request(method, params).catch(() => null) : Promise.resolve(null));
  const flywheel = document => document.languageId === 'flywheel';

  const ready = client.request('initialize', { processId: process.pid, rootUri: null, capabilities: {} }).then(() => {
    client.notify('initialized', {});
    for (const document of vscode.workspace.textDocuments) open(document);
  }).catch(() => {});
  function open(document) {
    if (!flywheel(document) || !alive) return;
    client.notify('textDocument/didOpen', {
      textDocument: { uri: document.uri.toString(), languageId: 'flywheel', version: document.version, text: document.getText() },
    });
  }
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(document => ready.then(() => open(document))),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (!flywheel(event.document) || !alive) return;
      ready.then(() =>
        client.notify('textDocument/didChange', {
          textDocument: { uri: event.document.uri.toString(), version: event.document.version },
          contentChanges: [{ text: event.document.getText() }],
        }),
      );
    }),
    vscode.workspace.onDidCloseTextDocument(document => {
      if (!flywheel(document) || !alive) return;
      diagnostics.delete(document.uri);
      client.notify('textDocument/didClose', { textDocument: { uri: document.uri.toString() } });
    }),
    vscode.languages.registerHoverProvider(selector, {
      provideHover: async (document, p) => {
        const result = await ask('textDocument/hover', at(document, p));
        return result ? new vscode.Hover(new vscode.MarkdownString(result.contents.value)) : null;
      },
    }),
    vscode.languages.registerDefinitionProvider(selector, {
      provideDefinition: async (document, p) => {
        const result = await ask('textDocument/definition', at(document, p));
        return result ? location(result) : null;
      },
    }),
    vscode.languages.registerReferenceProvider(selector, {
      provideReferences: async (document, p) => ((await ask('textDocument/references', at(document, p))) || []).map(location),
    }),
    vscode.languages.registerRenameProvider(selector, {
      provideRenameEdits: async (document, p, newName) => {
        const result = await client.request('textDocument/rename', { ...at(document, p), newName });
        const edit = new vscode.WorkspaceEdit();
        for (const [uri, edits] of Object.entries(result.changes || {}))
          for (const e of edits) edit.replace(vscode.Uri.parse(uri), range(e.range), e.newText);
        return edit;
      },
    }),
    vscode.languages.registerCompletionItemProvider(
      selector,
      {
        provideCompletionItems: async (document, p) => {
          const result = await ask('textDocument/completion', at(document, p));
          if (!result) return templates(vscode, document, p);
          return result.items.map(item => completionItem(vscode, item, range));
        },
      },
      '.',
      '/',
      '<',
      '"',
    ),
    vscode.languages.registerDocumentSymbolProvider(selector, {
      provideDocumentSymbols: async document => {
        const result = await ask('textDocument/documentSymbol', { textDocument: { uri: document.uri.toString() } });
        return (result || []).map(
          s => new vscode.SymbolInformation(s.name, s.kind - 1, s.containerName || '', location(s.location)),
        );
      },
    }),
    vscode.languages.registerDocumentFormattingEditProvider(selector, {
      provideDocumentFormattingEdits: async document => {
        const result = await ask('textDocument/formatting', {
          textDocument: { uri: document.uri.toString() },
          options: { tabSize: 4, insertSpaces: true },
        });
        return (result || []).map(e => vscode.TextEdit.replace(range(e.range), e.newText));
      },
    }),
    ...ghostParentheses(vscode, ask, flywheel),
    {
      dispose: () => {
        if (!alive) return;
        client.request('shutdown', null).finally(() => client.notify('exit', null));
      },
    },
  );
}

// A VS Code completion item from an LSP one: text edits, snippets, an import added elsewhere in
// the file (additionalTextEdits), documentation, ordering, and re-opening the list (command).
function completionItem(vscode, item, range) {
  const completion = new vscode.CompletionItem(item.label, (item.kind || 1) - 1);
  completion.detail = item.detail;
  if (item.documentation)
    completion.documentation = typeof item.documentation === 'string' ? item.documentation : new vscode.MarkdownString(item.documentation.value);
  if (item.sortText) completion.sortText = item.sortText;
  if (item.filterText) completion.filterText = item.filterText;
  const text = item.textEdit ? item.textEdit.newText : item.insertText;
  if (text !== undefined) completion.insertText = item.insertTextFormat === 2 ? new vscode.SnippetString(text) : text;
  if (item.textEdit) completion.range = range(item.textEdit.range);
  if (item.additionalTextEdits)
    completion.additionalTextEdits = item.additionalTextEdits.map(e => vscode.TextEdit.insert(range(e.range).start, e.newText));
  if (item.command) completion.command = item.command;
  return completion;
}

// Whole-line templates, used when the language server is not running: `__page__` and
// `__window__` expand to a page and a desktop window, adding the import they need.
const TEMPLATES = [
  { label: '__page__', detail: 'an HTML page', module: 'html.*',
    body: '<html>\n\t<head>\n\t\t<title>${1:Title}</title>\n\t</head>\n\t<body>\n\t\t$0\n\t</body>\n</html>' },
  { label: '__window__', detail: 'a desktop window', module: 'desktop',
    body: 'var window = desktop.window()\nwindow.load <>\n\t$0\n</>\nwindow.run' },
  { label: '__main__', detail: 'a main function', body: 'function main\n\t$0\nend\n\nmain' },
  { label: '__class__', detail: 'a class', body: 'class ${1:name}\n\t${2:string} ${3:field}\n\n\tconstructor($2 $3)\n\t\tthis.$3 = $3\n\tend\nend' },
];
function templates(vscode, document, p) {
  const line = document.lineAt(p.line).text.slice(0, p.character);
  const match = /^(\s*)(_{1,2}\w*)$/.exec(line);
  if (!match) return [];
  const text = document.getText();
  return TEMPLATES.map(t => {
    const item = new vscode.CompletionItem(t.label, vscode.CompletionItemKind.Snippet);
    item.detail = t.detail;
    item.insertText = new vscode.SnippetString(t.body.replace(/\n/g, '\n' + match[1]));
    item.range = new vscode.Range(p.line, match[1].length, p.line, p.character);
    const root = t.module && t.module.split('.')[0];
    if (root && !new RegExp('^\\s*import\\s+' + root + '\\b', 'm').test(text)) {
      const lines = text.split('\n');
      let after = 0;
      lines.forEach((l, i) => { if (/^\s*import\b/.test(l)) after = i + 1; });
      item.additionalTextEdits = [vscode.TextEdit.insert(new vscode.Position(after, 0), `import ${t.module}\n` + (after ? '' : '\n'))];
    }
    return item;
  });
}

// `flywheel.ghostParentheses`: calls written without parentheses (`print 123`) show dark grey
// parentheses (`print(123)`) that are not part of the text. The language server finds the calls
// (flywheel/bareCalls); the space after the callee is narrowed to nothing and `(` drawn in it.
function ghostParentheses(vscode, ask, flywheel) {
  const grey = '#6b6b6b';
  const open = vscode.window.createTextEditorDecorationType({ letterSpacing: '-1ch', before: { contentText: '(', color: grey } });
  const close = vscode.window.createTextEditorDecorationType({ after: { contentText: ')', color: grey } });
  const enabled = () => vscode.workspace.getConfiguration('flywheel').get('ghostParentheses', false);
  const timers = new Map();
  async function paint(editor) {
    if (!editor || !flywheel(editor.document)) return;
    if (!enabled()) { editor.setDecorations(open, []); editor.setDecorations(close, []); return; }
    const version = editor.document.version;
    const calls = await ask('flywheel/bareCalls', { textDocument: { uri: editor.document.uri.toString() } });
    if (!calls || editor.document.version !== version) return;
    const pos = p => new vscode.Position(p.line, p.character);
    const shown = calls.filter(c => c.argument.line === c.callee.line);
    editor.setDecorations(open, shown.map(c => new vscode.Range(pos(c.callee), pos(c.argument))));
    editor.setDecorations(close, shown.map(c => new vscode.Range(pos(c.end), pos(c.end))));
  }
  const later = (editor, delay) => {
    const key = editor.document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => { timers.delete(key); paint(editor); }, delay));
  };
  const all = delay => vscode.window.visibleTextEditors.forEach(e => later(e, delay));
  all(300);
  return [
    open, close,
    vscode.window.onDidChangeVisibleTextEditors(() => all(50)),
    vscode.workspace.onDidChangeTextDocument(event => {
      for (const editor of vscode.window.visibleTextEditors) if (editor.document === event.document) later(editor, 350);
    }),
    vscode.workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration('flywheel.ghostParentheses')) all(0); }),
  ];
}

function deactivate() {}

module.exports = { activate, deactivate, parseMessages, frame, completionItem, TEMPLATES };
