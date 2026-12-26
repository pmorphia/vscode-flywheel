const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { before, test } = require('node:test');
const { Registry, parseRawGrammar } = require('vscode-textmate');
const { loadWASM, OnigScanner, OnigString } = require('vscode-oniguruma');

const root = path.resolve(__dirname, '..');
let grammar;
before(async () => {
  const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
  await loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength));
  const registry = new Registry({
    onigLib: Promise.resolve({
      createOnigScanner: patterns => new OnigScanner(patterns),
      createOnigString: value => new OnigString(value),
    }),
    loadGrammar: async scope => {
      assert.equal(scope, 'source.flywheel');
      const filename = path.join(root, 'syntaxes/flywheel.tmLanguage.json');
      return parseRawGrammar(fs.readFileSync(filename, 'utf8'), filename);
    },
  });
  grammar = await registry.loadGrammar('source.flywheel');
});

function tokenize(source) {
  let stack;
  const lines = source.split('\n').map(line => {
    const result = grammar.tokenizeLine(line, stack);
    assert.equal(result.stoppedEarly, false, `Tokenization stopped: ${line}`);
    stack = result.ruleStack;
    return { text: line, tokens: result.tokens };
  });
  return { lines, stack };
}

function scopesAt(result, line, text, occurrence = 0) {
  const record = result.lines[line];
  let index = -1;
  for (let i = 0; i <= occurrence; i++) index = record.text.indexOf(text, index + 1);
  assert.notEqual(index, -1, `Missing ${JSON.stringify(text)} on line ${line}`);
  const token = record.tokens.find(token => token.startIndex <= index && index < token.endIndex);
  assert.ok(token, `Missing token at ${line}:${index}`);
  return token.scopes;
}

function has(result, line, text, scope, occurrence) {
  assert.ok(scopesAt(result, line, text, occurrence).includes(scope),
    `${text}: expected ${scope}, got ${scopesAt(result, line, text, occurrence).join(' ')}`);
}

function lacks(result, line, text, scope) {
  assert.ok(!scopesAt(result, line, text).some(value => value.startsWith(scope)),
    `${text}: unexpected ${scope}, got ${scopesAt(result, line, text).join(' ')}`);
}

test('declarations, imports, built-ins, calls, and errors', () => {
  const result = tokenize([
    'import os as system # import alias',
    'public function main returns void',
    '    var name = input("Name: ")',
    '    print system.command(["git", "--version"])',
    '    try',
    '        throw ProcessError("failed")',
    '    catch ProcessError error',
    '        print error.message',
    '    end',
    'end',
    'class Person',
    '    string name',
    'end',
    'component Card = <div>{attr inner}</div>',
  ].join('\n'));
  has(result, 0, 'import', 'keyword.control.import.flywheel');
  has(result, 0, 'system', 'entity.name.namespace.flywheel');
  has(result, 0, '#', 'comment.line.number-sign.flywheel');
  has(result, 1, 'public', 'storage.modifier.flywheel');
  has(result, 1, 'main', 'entity.name.function.flywheel');
  has(result, 1, 'void', 'support.type.flywheel');
  has(result, 2, 'input', 'support.function.builtin.flywheel');
  has(result, 3, 'command', 'entity.name.function.call.flywheel');
  has(result, 6, 'ProcessError', 'support.type.flywheel');
  has(result, 10, 'Person', 'entity.name.type.class.flywheel');
  has(result, 13, 'Card', 'entity.name.type.component.flywheel');
  has(result, 13, 'attr', 'variable.language.flywheel');
  assert.equal(result.stack.depth, 1);
});

test('Java imports, and modules named like a language', () => {
  const result = tokenize([
    'import java java.lang.Math',
    'import java java.util.ArrayList as List',
    'import java',
    'import java as j',
    'var java = 1',
  ].join('\n'));
  has(result, 0, 'java', 'storage.modifier.language.flywheel');
  has(result, 0, 'java', 'entity.name.namespace.flywheel', 1);
  has(result, 0, 'Math', 'entity.name.namespace.flywheel');
  has(result, 1, 'java', 'storage.modifier.language.flywheel');
  has(result, 1, 'as', 'keyword.control.import.flywheel');
  has(result, 2, 'java', 'entity.name.namespace.flywheel');
  has(result, 3, 'java', 'entity.name.namespace.flywheel');
  has(result, 3, 'as', 'keyword.control.import.flywheel');
  lacks(result, 4, 'java', 'storage.modifier.language.flywheel');
});

test('native and string imports, named errors, assert, finally, and <json> literals', () => {
  const result = tokenize([
    'import++ vec',
    'import cxx "lib/text.cpp" as text',
    'import rust fast',
    'import "https://example.com/util.fw" as util',
    'import c',
    'try',
    '    assert n > 0 "positive"',
    '    throw "MyError" "message"',
    'catch "MyError" e',
    '    print e.name',
    'finally',
    '    print "done"',
    'end',
    'var doc = <json>{"name": "Ann", "tags": [1, 2.5e3], "ok": true, "none": null}</json>',
    'var ch = thread.channel<string>()',
    'print doc',
  ].join('\n'));
  has(result, 0, 'import', 'keyword.control.import.flywheel');
  has(result, 0, '++', 'keyword.control.import.flywheel');
  has(result, 0, 'vec', 'entity.name.namespace.flywheel');
  has(result, 1, 'cxx', 'storage.modifier.language.flywheel');
  has(result, 1, '"lib/text.cpp"', 'string.quoted.double.flywheel');
  has(result, 1, 'text', 'entity.name.namespace.flywheel', 1);
  has(result, 2, 'rust', 'storage.modifier.language.flywheel');
  has(result, 3, 'https', 'string.quoted.double.flywheel');
  has(result, 4, 'c', 'entity.name.namespace.flywheel');
  has(result, 6, 'assert', 'keyword.control.flywheel');
  has(result, 7, 'throw', 'keyword.control.flywheel');
  has(result, 8, '"MyError"', 'string.quoted.double.flywheel');
  has(result, 10, 'finally', 'keyword.control.flywheel');
  has(result, 13, 'json', 'entity.name.tag.flywheel');
  has(result, 13, '"name"', 'support.type.property-name.json.flywheel');
  has(result, 13, '"Ann"', 'string.quoted.double.json.flywheel');
  has(result, 13, '2.5e3', 'constant.numeric.json.flywheel');
  has(result, 13, 'true', 'constant.language.json.flywheel');
  has(result, 13, 'null', 'constant.language.json.flywheel');
  has(result, 13, '"Ann"', 'meta.embedded.block.json.flywheel');
  has(result, 14, 'string', 'support.type.flywheel');
  lacks(result, 14, 'string', 'meta.element');
  has(result, 15, 'print', 'support.function.builtin.flywheel');
  assert.equal(result.stack.depth, 1);
});

test('ranges, arithmetic, literals, comparisons, and generic types remain code', () => {
  const result = tokenize([
    'var numbers = 1..3',
    'var other = -2..<10',
    'var ratio = 10 // 3 + 1.25e-3',
    'if a < b and n >= 0 do',
    '    print true or false',
    'end',
    'array<map<string, tuple<element?>>>[] values = []',
    'map<string, [int, string]> pairs = {}',
    'element? found = null',
    'var before = a <b',
    'print <p>next statement</p>',
  ].join('\n'));
  has(result, 0, '..', 'keyword.operator.range.flywheel');
  has(result, 0, '3', 'constant.numeric.flywheel');
  has(result, 1, '..<', 'keyword.operator.range.flywheel');
  has(result, 1, '10', 'constant.numeric.flywheel');
  has(result, 2, '//', 'keyword.operator.arithmetic.flywheel');
  lacks(result, 2, '//', 'comment');
  has(result, 2, '1.25e-3', 'constant.numeric.flywheel');
  has(result, 3, '<', 'keyword.operator.comparison.flywheel');
  has(result, 4, 'true', 'constant.language.flywheel');
  has(result, 6, 'element', 'support.type.flywheel');
  lacks(result, 6, 'element', 'meta.element');
  has(result, 7, 'string', 'support.type.flywheel');
  has(result, 8, 'null', 'constant.language.flywheel');
  lacks(result, 9, 'b', 'meta.element');
  has(result, 10, 'next statement', 'string.unquoted.markup.flywheel');
  assert.equal(result.stack.depth, 1);
});

test('nested elements, same-name tags, fragments, self-closing tags, and attributes', () => {
  const result = tokenize([
    'import html.*',
    'var page = <>',
    '  <div class="card" data-note="a > b">',
    '    <div><br /><widgets.Title title={string(42)}>Hello # not a comment &amp; {name}</widgets.Title></div>',
    '    <p>Sibling</p>',
    '  </div>',
    '  <input disabled={true} />',
    '</>',
    'print page',
  ].join('\n'));
  has(result, 2, 'class', 'entity.other.attribute-name.flywheel');
  has(result, 2, 'a > b', 'string.quoted.double.flywheel');
  has(result, 3, 'br', 'entity.name.tag.flywheel');
  has(result, 3, 'widgets.Title', 'entity.name.tag.flywheel');
  has(result, 3, '42', 'constant.numeric.flywheel');
  has(result, 3, '# not', 'string.unquoted.markup.flywheel');
  lacks(result, 3, '# not', 'comment');
  has(result, 3, '&amp;', 'constant.character.entity.flywheel');
  has(result, 3, 'name', 'meta.embedded.expression.flywheel');
  has(result, 4, 'Sibling', 'string.unquoted.markup.flywheel');
  has(result, 6, 'disabled', 'entity.other.attribute-name.flywheel');
  has(result, 6, 'true', 'constant.language.flywheel');
  has(result, 8, 'print', 'support.function.builtin.flywheel');
  lacks(result, 8, 'page', 'meta.element');
  lacks(result, 8, 'page', 'meta.fragment');
  assert.equal(result.stack.depth, 1);
});

test('void elements need no closing tag, inline, nested, or across lines', () => {
  const result = tokenize([
    'import html.*',
    'var page = <div><img src="a.png" alt=logo><br><span>After</span></div>',
    'var field = <input type="text" disabled>',
    'var tall = <form>',
    '  <img',
    '    src={url}',
    '  >',
    '  <p>Below<hr></p>',
    '</form>',
    'var image =',
    '<meta',
    '  charset="utf-8">',
    'var brand = <brand>Not void</brand>',
    'print page',
  ].join('\n'));
  has(result, 1, 'img', 'entity.name.tag.flywheel');
  has(result, 1, 'logo', 'string.unquoted.attribute-value.flywheel');
  has(result, 1, 'br', 'entity.name.tag.flywheel');
  has(result, 1, 'After', 'string.unquoted.markup.flywheel');
  has(result, 2, 'disabled', 'entity.other.attribute-name.flywheel');
  lacks(result, 3, 'var', 'meta.element');
  has(result, 5, 'url', 'meta.embedded.expression.flywheel');
  has(result, 7, 'Below', 'string.unquoted.markup.flywheel');
  has(result, 7, 'hr', 'entity.name.tag.flywheel');
  lacks(result, 9, 'var', 'meta.element');
  has(result, 11, 'charset', 'entity.other.attribute-name.flywheel');
  has(result, 12, 'brand', 'entity.name.tag.flywheel', 1);
  has(result, 12, 'Not void', 'string.unquoted.markup.flywheel');
  has(result, 13, 'print', 'support.function.builtin.flywheel');
  lacks(result, 13, 'page', 'meta.element');
  assert.equal(result.stack.depth, 1);
});

test('interpolation balances maps and nested strings and treats doubled braces literally', () => {
  const result = tokenize([
    'print "{{literal}} {string({"values": [1, 2]})} {input("Prompt: ")} \\u{26} \\""',
    'print <p>{{print}} {string({"key": [<b>inner</b>]})}</p>',
    'print 42 # back in code',
  ].join('\n'));
  has(result, 0, '{{', 'constant.character.escape.brace.flywheel');
  lacks(result, 0, 'literal', 'meta.embedded');
  has(result, 0, 'values', 'string.quoted.double.flywheel');
  has(result, 0, '2', 'constant.numeric.flywheel');
  has(result, 0, 'input', 'support.function.builtin.flywheel');
  has(result, 0, 'Prompt:', 'string.quoted.double.flywheel');
  has(result, 0, '\\u{26}', 'constant.character.escape.flywheel');
  has(result, 1, '{{', 'constant.character.escape.brace.flywheel');
  has(result, 1, 'inner', 'string.unquoted.markup.flywheel');
  has(result, 2, '#', 'comment.line.number-sign.flywheel');
  lacks(result, 2, '42', 'string');
  assert.equal(result.stack.depth, 1);
});

test('multiline attribute interpolation and nested markup restore the surrounding state', () => {
  const result = tokenize([
    'var page = <section',
    '    title="Hello, {name}"',
    '    hidden={count > 5 and not visible}',
    '>',
    '    {render(<><p>{string({"n": 3})}</p><hr /></>)}',
    '</section>',
    'print "done"',
  ].join('\n'));
  has(result, 1, 'title', 'entity.other.attribute-name.flywheel');
  has(result, 2, '>', 'keyword.operator.comparison.flywheel');
  has(result, 2, 'not', 'keyword.operator.logical.flywheel');
  has(result, 4, 'render', 'support.function.builtin.flywheel');
  has(result, 4, 'hr', 'entity.name.tag.flywheel');
  lacks(result, 6, 'print', 'meta.element');
  assert.equal(result.stack.depth, 1);
});

test('attribute names are never keywords, including valueless, single-quoted, and unquoted forms', () => {
  const result = tokenize([
    'var a = <h1 class="title">Hi</h1>',
    'var b = <input disabled class="x" />',
    "var c = <p class=big id='n {n}'>x</p>",
    'if a <b or c == d do',
    'end',
  ].join('\n'));
  has(result, 0, 'class', 'entity.other.attribute-name.flywheel');
  lacks(result, 0, 'class', 'storage');
  has(result, 1, 'disabled', 'entity.other.attribute-name.flywheel');
  has(result, 1, 'class', 'entity.other.attribute-name.flywheel');
  has(result, 2, 'big', 'string.unquoted.attribute-value.flywheel');
  has(result, 2, 'n {', 'string.quoted.single.flywheel');
  has(result, 2, 'n}', 'meta.embedded.expression.flywheel');
  lacks(result, 3, 'b', 'meta.element');
  assert.equal(result.stack.depth, 1);
});

test('markup uses HTML comments and never # comments', () => {
  const result = tokenize([
    'var a = <div>one <!-- note {x} --> two # not a comment</div>',
    'var b = <ul>',
    '    <!-- spans',
    '        lines -->',
    '    <li class="#{id}">{count # still code}</li>',
    '    <li>{f({"k": [1, 2]}) # x}</li>',
    '</ul>',
    'print a # trailing',
  ].join('\n'));
  has(result, 0, 'note', 'comment.block.html.flywheel');
  has(result, 0, '<!--', 'punctuation.definition.comment.begin.flywheel');
  has(result, 0, '-->', 'punctuation.definition.comment.end.flywheel');
  lacks(result, 0, 'x', 'meta.interpolation');
  has(result, 0, 'two', 'string.unquoted.markup.flywheel');
  has(result, 0, '# not', 'string.unquoted.markup.flywheel');
  lacks(result, 0, '# not', 'comment');
  has(result, 2, 'spans', 'comment.block.html.flywheel');
  has(result, 3, 'lines', 'comment.block.html.flywheel');
  lacks(result, 4, '#{', 'comment');
  lacks(result, 4, '# still', 'comment');
  has(result, 4, '}</li>', 'punctuation.section.interpolation.end.flywheel');
  lacks(result, 5, '# x', 'comment');
  has(result, 5, '}</li>', 'punctuation.section.interpolation.end.flywheel');
  has(result, 6, 'ul', 'entity.name.tag.flywheel');
  has(result, 7, '#', 'comment.line.number-sign.flywheel');
  assert.equal(result.stack.depth, 1);
});

test('style contents highlight as CSS and script contents as JavaScript', () => {
  const result = tokenize([
    'element styles = <style>',
    '    /* layout */',
    '    body, .card > p:hover {{',
    '        font-family: "Arial", sans-serif;',
    '        background: #f0f0f0 !important;',
    '        width: calc(100% - {gap}px);',
    '    }}',
    '    @media (max-width: 600px) {{ #main {{ margin: 0; }} }}',
    '</style>',
    'var js = <script>',
    '    // note',
    '    function greet(name) {{ return document.title + `hi` + {count}; }}',
    '    const class_name = 0x1F;',
    '</script>',
    'print "done"',
  ].join('\n'));
  has(result, 1, 'layout', 'comment.block.css.flywheel');
  has(result, 2, 'body', 'entity.name.tag.css.flywheel');
  has(result, 2, 'card', 'entity.other.attribute-name.class.css.flywheel');
  has(result, 2, 'hover', 'entity.other.attribute-name.pseudo-class.css.flywheel');
  has(result, 2, '{{', 'punctuation.section.property-list.begin.css.flywheel');
  has(result, 3, 'font-family', 'support.type.property-name.css.flywheel');
  has(result, 3, 'Arial', 'string.quoted.double.css.flywheel');
  has(result, 3, 'sans-serif', 'support.constant.property-value.css.flywheel');
  has(result, 4, '#f0f0f0', 'constant.other.color.rgb-value.css.flywheel');
  has(result, 4, '!important', 'keyword.other.important.css.flywheel');
  has(result, 5, 'calc', 'support.function.css.flywheel');
  has(result, 5, '100', 'constant.numeric.css.flywheel');
  has(result, 5, 'gap', 'meta.embedded.expression.flywheel');
  has(result, 5, 'px', 'keyword.other.unit.css.flywheel');
  has(result, 7, '@media', 'keyword.control.at-rule.css.flywheel');
  has(result, 7, 'max-width', 'support.type.property-name.css.flywheel');
  has(result, 7, 'main', 'entity.other.attribute-name.id.css.flywheel');
  has(result, 7, 'margin', 'support.type.property-name.css.flywheel');
  has(result, 7, '600', 'meta.embedded.block.css.flywheel');
  has(result, 8, 'style', 'entity.name.tag.flywheel');
  has(result, 10, 'note', 'comment.line.double-slash.js.flywheel');
  has(result, 11, 'function', 'storage.type.function.js.flywheel');
  has(result, 11, 'greet', 'entity.name.function.js.flywheel');
  has(result, 11, 'return', 'keyword.control.js.flywheel');
  has(result, 11, 'title', 'variable.other.property.js.flywheel');
  has(result, 11, 'hi', 'string.template.js.flywheel');
  has(result, 11, 'count', 'meta.embedded.expression.flywheel');
  has(result, 12, 'const', 'storage.type.js.flywheel');
  has(result, 12, 'class_name', 'variable.other.readwrite.js.flywheel');
  has(result, 12, '0x1F', 'constant.numeric.js.flywheel');
  lacks(result, 14, 'print', 'meta.element');
  assert.equal(result.stack.depth, 1);
});

test('style and script use CSS/JavaScript comments and never # comments', () => {
  const result = tokenize([
    'var s = <style>',
    '    # not a comment',
    '    p {{ color: red; # nope /* yes */ }}',
    '</style>',
    'var j = <script>',
    '    # nope',
    '    let a = 1; // yes # x',
    '    /* block',
    '       spans */ a = b / c; #priv',
    '</script>',
    'print s # trailing',
  ].join('\n'));
  lacks(result, 1, '# not', 'comment');
  lacks(result, 1, 'comment', 'comment');
  lacks(result, 2, '# nope', 'comment');
  lacks(result, 2, 'nope', 'comment');
  has(result, 2, 'yes', 'comment.block.css.flywheel');
  has(result, 2, '}}', 'punctuation.section.property-list.end.css.flywheel');
  lacks(result, 5, 'nope', 'comment');
  has(result, 6, 'yes', 'comment.line.double-slash.js.flywheel');
  has(result, 7, 'block', 'comment.block.js.flywheel');
  has(result, 8, 'spans', 'comment.block.js.flywheel');
  lacks(result, 8, 'priv', 'comment');
  has(result, 10, '#', 'comment.line.number-sign.flywheel');
  assert.equal(result.stack.depth, 1);
});

test('braces beside whitespace are literal, so JavaScript and CSS blocks keep their comments', () => {
  const result = tokenize([
    'var j = <script>',
    '    function greet(name) {',
    '        // inside',
    '        if (name) { return {count}; } /* block */',
    '    }',
    '    // after',
    '</script>',
    'var s = <style>',
    '    p { color: {c}; /* note */ }',
    '</style>',
    'print "{ name } {name}" # done',
    'var t = <p>a { b } {c}</p>',
  ].join('\n'));
  has(result, 1, '{', 'punctuation.section.block.js.flywheel');
  has(result, 2, 'inside', 'comment.line.double-slash.js.flywheel');
  has(result, 3, 'count', 'meta.embedded.expression.flywheel');
  has(result, 3, '} /*', 'punctuation.section.block.js.flywheel');
  has(result, 3, 'block', 'comment.block.js.flywheel');
  has(result, 4, '}', 'punctuation.section.block.js.flywheel');
  has(result, 5, 'after', 'comment.line.double-slash.js.flywheel');
  has(result, 8, '{', 'punctuation.section.property-list.begin.css.flywheel');
  has(result, 8, 'c}', 'meta.embedded.expression.flywheel');
  has(result, 8, 'note', 'comment.block.css.flywheel');
  has(result, 8, '}', 'punctuation.section.property-list.end.css.flywheel', 1);
  lacks(result, 10, ' name }', 'meta.interpolation');
  has(result, 10, 'name}', 'meta.embedded.expression.flywheel');
  has(result, 10, '#', 'comment.line.number-sign.flywheel');
  lacks(result, 11, ' b ', 'meta.interpolation');
  has(result, 11, 'c}', 'meta.embedded.expression.flywheel');
  assert.equal(result.stack.depth, 1);
});

test('manifest links only existing extension resources and associates both suffixes', () => {
  const manifest = require('../package.json');
  assert.deepEqual(manifest.contributes.languages[0].extensions, ['.fw', '.fly']);
  assert.equal(manifest.contributes.grammars[0].scopeName, 'source.flywheel');
  for (const language of manifest.contributes.languages) {
    assert.ok(fs.existsSync(path.join(root, language.configuration)));
  }
  for (const resource of [...manifest.contributes.grammars, ...manifest.contributes.snippets]) {
    assert.ok(fs.existsSync(path.join(root, resource.path)));
  }
});

test('editor configuration uses Flywheel comments and word-oriented block indentation', () => {
  const config = require('../language-configuration.json');
  assert.equal(config.comments.lineComment, '#');
  const increase = new RegExp(config.indentationRules.increaseIndentPattern.pattern, config.indentationRules.increaseIndentPattern.flags);
  const decrease = new RegExp(config.indentationRules.decreaseIndentPattern.pattern, config.indentationRules.decreaseIndentPattern.flags);
  for (const line of ['function main returns void', 'private function f(int n) returns int',
    'class Person', 'if ready do', 'else if other do', 'else do', 'for x in 1..3 do',
    'while true do', 'when winning do', 'try', 'catch ProcessError error', 'finally']) {
    assert.ok(increase.test(line), `Should indent after: ${line}`);
  }
  for (const line of ['print "do"', '# if true do', 'var x = 3', 'end', 'else run f()']) {
    assert.ok(!increase.test(line), `Should not indent after: ${line}`);
  }
  for (const line of ['end', 'else do', 'catch Error error', 'finally']) {
    assert.ok(decrease.test(line), `Should dedent: ${line}`);
  }
  for (const line of ['print "end"', '# end', 'var end_value = 3']) {
    assert.ok(!decrease.test(line), `Should not dedent: ${line}`);
  }
});

// Flywheel's examples: a flywheel checkout beside this one (../flywheel), or this extension's old
// place inside it (..); FLYWHEEL_DIR names another.
const examplesDir = [process.env.FLYWHEEL_DIR, path.join(root, '../flywheel'), path.join(root, '..')]
  .filter(Boolean).map(dir => path.join(dir, 'examples')).find(dir => fs.existsSync(dir));

test('all repository examples tokenize without leaking a string or markup context', { skip: !examplesDir && 'no Flywheel checkout beside this one' }, () => {
  function examples(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const filename = path.join(directory, entry.name);
      return entry.isDirectory() ? examples(filename) : /\.(fw|fly)$/.test(entry.name) ? [filename] : [];
    });
  }
  const filenames = examples(examplesDir);
  assert.ok(filenames.length > 0);
  for (const filename of filenames) {
    const result = tokenize(fs.readFileSync(filename, 'utf8'));
    assert.equal(result.stack.depth, 1, `Unclosed highlighting context in ${filename}`);
  }
});

test('which filters highlight as an operator keyword', () => {
  const result = tokenize([
    'var adults = people which .age >= 18',
    'print numbers which > 10',
  ].join('\n'));
  has(result, 0, 'which', 'keyword.operator.logical.flywheel');
  has(result, 0, '>=', 'keyword.operator.comparison.flywheel');
  has(result, 1, 'which', 'keyword.operator.logical.flywheel');
});

test('error types and throw with highlight their names and message keyword', () => {
  const result = tokenize([
    'error BadInput',
    'public error HttpFailure(int status)',
    'throw HttpFailure(503) with "upstream down"',
    'throw "EmptyKey" with "no key" # with in a comment',
    'catch Error error',
    'var with = 3',
  ].join('\n'));
  has(result, 0, 'error', 'storage.type.error.flywheel');
  has(result, 0, 'BadInput', 'entity.name.type.error.flywheel');
  has(result, 1, 'public', 'storage.modifier.flywheel');
  has(result, 1, 'error', 'storage.type.error.flywheel');
  has(result, 1, 'HttpFailure', 'entity.name.type.error.flywheel');
  has(result, 2, 'throw', 'keyword.control.flywheel');
  has(result, 2, 'with', 'keyword.control.flywheel');
  has(result, 2, '"upstream down"', 'string.quoted.double.flywheel');
  has(result, 3, 'with', 'keyword.control.flywheel');
  has(result, 3, 'with', 'comment.line.number-sign.flywheel', 1);
  lacks(result, 4, 'error', 'storage.type.error');
  lacks(result, 5, 'with', 'keyword.control');
});

test('reactive, computed, when, and negated aliases', () => {
  const result = tokenize([
    'reactive int score = 0',
    'computed bool winning = score >= 10',
    'when winning do',
    '    print "winning with {score}"',
    'end',
    'reactive bool playerAlive/playerDead = true',
    'var half = total / 2',
    'var when = reactive',
  ].join('\n'));
  has(result, 0, 'reactive', 'storage.modifier.reactive.flywheel');
  has(result, 0, 'int', 'support.type.flywheel');
  has(result, 1, 'computed', 'storage.modifier.reactive.flywheel');
  has(result, 2, 'when', 'keyword.control.flywheel');
  has(result, 2, 'do', 'keyword.control.flywheel');
  has(result, 5, 'reactive', 'storage.modifier.reactive.flywheel');
  has(result, 5, 'bool', 'support.type.flywheel');
  has(result, 5, '/', 'punctuation.separator.alias.flywheel');
  has(result, 5, 'playerDead', 'variable.other.readwrite.alias.flywheel');
  has(result, 6, '/', 'keyword.operator.arithmetic.flywheel');
  lacks(result, 7, 'when', 'keyword');
  lacks(result, 7, 'reactive', 'storage');
});

test('run bodies', () => {
  const result = tokenize([
    'if x > 5 run greet("big")',
    'else if x > 2 run print "medium"',
    'else run greet("small")',
    'for i in items run print i',
    'while busy run step()',
    'when score > 3 run celebrate()',
    'run()',
    'os.run "ls"',
    'var run = 1',
  ].join('\n'));
  has(result, 0, 'run', 'keyword.control.flywheel');
  has(result, 1, 'run', 'keyword.control.flywheel');
  has(result, 2, 'run', 'keyword.control.flywheel');
  has(result, 3, 'run', 'keyword.control.flywheel');
  has(result, 4, 'run', 'keyword.control.flywheel');
  has(result, 5, 'when', 'keyword.control.flywheel');
  has(result, 5, 'run', 'keyword.control.flywheel');
  lacks(result, 6, 'run', 'keyword');
  lacks(result, 7, 'run', 'keyword');
  lacks(result, 8, 'run', 'keyword');
});

test('extends as a soft keyword', () => {
  const result = tokenize([
    'class Dog extends Animal',
    'interface Named extends Shape',
    'extends()',
    'x.extends = 2',
    'var extends = 1',
  ].join('\n'));
  has(result, 0, 'extends', 'storage.modifier.extends.flywheel');
  has(result, 0, 'Dog', 'entity.name.type.class.flywheel');
  has(result, 1, 'extends', 'storage.modifier.extends.flywheel');
  lacks(result, 2, 'extends', 'storage');
  lacks(result, 3, 'extends', 'storage');
  lacks(result, 4, 'extends', 'storage');
});

test('void components', () => {
  const result = tokenize([
    'void component Icon = <i class={attr name} />',
    'public void component Rule = <hr>',
    'function show() returns void',
    'var star = <Icon name="star">',
    'print <p>Rated <Icon name="a"> of 5</p>',
    'print <ul>{<Icon name="b">}</ul>',
    'render(<Icon name="c">)',
    'print <Card user={u}>',
    '    <p>child</p>',
    '</Card>',
    'print star',
  ].join('\n'));
  has(result, 0, 'void', 'storage.modifier.void.flywheel');
  has(result, 0, 'component', 'storage.type.component.flywheel');
  has(result, 0, 'Icon', 'entity.name.type.component.flywheel');
  has(result, 1, 'void', 'storage.modifier.void.flywheel');
  has(result, 1, 'Rule', 'entity.name.type.component.flywheel');
  has(result, 2, 'void', 'support.type.flywheel');
  lacks(result, 2, 'void', 'storage.modifier');
  // An open component tag ends with its expression or its enclosing element.
  has(result, 4, 'of 5', 'string.unquoted.markup.flywheel');
  has(result, 4, '</', 'punctuation.definition.tag.begin.flywheel');
  lacks(result, 5, '}', 'string');
  has(result, 5, 'ul', 'entity.name.tag.flywheel', 1);
  lacks(result, 6, ')', 'meta.element');
  has(result, 8, 'p', 'entity.name.tag.flywheel');
  has(result, 9, 'Card', 'entity.name.tag.flywheel');
  lacks(result, 10, 'print', 'meta.element');
  lacks(result, 3, 'var', 'meta.element');
  assert.equal(result.stack.depth, 1);
});

test('unit declarations, quantity types, quantity literals, and conversions', () => {
  const result = tokenize([
    'unitns time',
    'unit time.ms = 1/1000',
    'unitconv 1metric_length.m / 1time.s = 1metric_speed.mps',
    'int[metric_length] length = 100m',
    'float[time] t = 0.32km + 15time.s + 5eV',
    'var big = 1e5 + 2E-3 + 1e5km',
    'print type(t), unit(t), unitns(t), distance in cm',
    'int[] plain = [1, 2]',
  ].join('\n'));
  has(result, 0, 'unitns', 'storage.type.unit.flywheel');
  has(result, 0, 'time', 'entity.name.namespace.unit.flywheel');
  has(result, 1, 'unit', 'storage.type.unit.flywheel');
  has(result, 1, 'time', 'entity.name.namespace.unit.flywheel');
  has(result, 1, 'ms', 'entity.name.unit.flywheel');
  has(result, 1, '1000', 'constant.numeric.flywheel');
  has(result, 2, 'unitconv', 'storage.type.unit.flywheel');
  has(result, 2, 'metric_length', 'entity.name.namespace.unit.flywheel');
  has(result, 2, 'mps', 'keyword.other.unit.flywheel');
  has(result, 3, 'metric_length', 'entity.name.namespace.unit.flywheel');
  has(result, 3, '100', 'constant.numeric.flywheel');
  has(result, 3, 'm', 'keyword.other.unit.flywheel', 1);
  has(result, 4, '0.32', 'constant.numeric.flywheel');
  has(result, 4, 'km', 'keyword.other.unit.flywheel');
  has(result, 4, 'time', 'entity.name.namespace.unit.flywheel', 1);
  has(result, 4, 'eV', 'keyword.other.unit.flywheel');
  has(result, 5, '1e5', 'constant.numeric.flywheel');
  has(result, 5, '2E-3', 'constant.numeric.flywheel');
  has(result, 5, 'km', 'keyword.other.unit.flywheel');
  has(result, 6, 'type', 'support.function.builtin.flywheel');
  has(result, 6, 'unit', 'support.function.builtin.flywheel');
  has(result, 6, 'unitns', 'support.function.builtin.flywheel');
  has(result, 6, 'in', 'keyword.control.flywheel', 1);
  lacks(result, 7, 'int', 'entity');
});

test('quantity types take any numeric type and a module-qualified namespace', () => {
  const result = tokenize([
    'i32[time] small = 90s',
    'u8[weight] w = 3kg',
    'float[metric.length] trip = 12.5km',
    'import metric',
  ].join('\n'));
  has(result, 0, 'i32', 'support.type.flywheel');
  has(result, 0, 'time', 'entity.name.namespace.unit.flywheel');
  has(result, 1, 'u8', 'support.type.flywheel');
  has(result, 1, 'weight', 'entity.name.namespace.unit.flywheel');
  has(result, 2, 'metric', 'entity.name.namespace.flywheel');
  has(result, 2, 'length', 'entity.name.namespace.unit.flywheel');
  has(result, 2, 'km', 'keyword.other.unit.flywheel');
});

test('unless, match statements and expressions, defer and defer when', () => {
  const result = tokenize([
    'unless ready do',
    'else unless done run f()',
    'string s = match x',
    '    case 1, 2 => "low"',
    '    case int n if n > 9 => "{n}"',
    '    else => "other"',
    'end',
    'print match x case 1 => 2 else => 3 end',
    'defer when score > 10 do',
    'defer f.close()',
    'var double = function(int x) => x * 2',
    'xs //= 2',
  ].join('\n'));
  has(result, 0, 'unless', 'keyword.control.flywheel');
  has(result, 1, 'unless', 'keyword.control.flywheel');
  has(result, 1, 'run', 'keyword.control.flywheel');
  has(result, 2, 'match', 'keyword.control.flywheel');
  has(result, 3, 'case', 'keyword.control.flywheel');
  has(result, 3, '=>', 'keyword.operator.arrow.flywheel');
  has(result, 4, 'if', 'keyword.control.flywheel');
  has(result, 5, 'else', 'keyword.control.flywheel');
  has(result, 5, '=>', 'keyword.operator.arrow.flywheel');
  has(result, 7, 'match', 'keyword.control.flywheel');
  has(result, 7, 'case', 'keyword.control.flywheel');
  has(result, 7, '=>', 'keyword.operator.arrow.flywheel', 1);
  has(result, 7, 'end', 'keyword.control.flywheel');
  has(result, 8, 'defer', 'keyword.control.flywheel');
  has(result, 8, 'when', 'keyword.control.flywheel');
  has(result, 9, 'defer', 'keyword.control.flywheel');
  has(result, 10, '=>', 'keyword.operator.arrow.flywheel');
  has(result, 11, '//=', 'keyword.operator.assignment.flywheel');
});

test('enum, interface, struct, element family declarations, implements, readonly, is and as', () => {
  const result = tokenize([
    'enum Color',
    'interface Named extends Shape',
    'struct Point',
    'elements kv',
    'class Dog extends Animal implements Named',
    '    readonly int legs = 4',
    'if b is Dog do',
    'var d = b as Dog?',
    'var struct = 1',
  ].join('\n'));
  has(result, 0, 'enum', 'storage.type.flywheel');
  has(result, 0, 'Color', 'entity.name.type.flywheel');
  has(result, 1, 'interface', 'storage.type.flywheel');
  has(result, 1, 'Named', 'entity.name.type.flywheel');
  has(result, 2, 'struct', 'storage.type.struct.flywheel');
  has(result, 2, 'Point', 'entity.name.type.struct.flywheel');
  has(result, 3, 'elements', 'storage.type.elements.flywheel');
  has(result, 4, 'implements', 'storage.modifier.implements.flywheel');
  has(result, 5, 'readonly', 'storage.modifier.flywheel');
  has(result, 6, 'is', 'keyword.operator.type.flywheel');
  has(result, 7, 'as', 'keyword.operator.type.flywheel');
  lacks(result, 8, 'struct', 'storage');
});

test('decorators before class and function declarations', () => {
  const result = tokenize([
    'register class Store',
    'logged("db") memoize function fib(int n) returns int',
    'public register class Cache extends Store',
    'app.route("/") function home',
    'var f = function(int x) => x',
    'register(Store)',
  ].join('\n'));
  has(result, 0, 'register', 'entity.name.function.decorator.flywheel');
  has(result, 0, 'class', 'storage.type.class.flywheel');
  has(result, 0, 'Store', 'entity.name.type.class.flywheel');
  has(result, 1, 'logged', 'entity.name.function.decorator.flywheel');
  has(result, 1, 'memoize', 'entity.name.function.decorator.flywheel');
  has(result, 1, 'fib', 'entity.name.function.flywheel');
  has(result, 2, 'public', 'storage.modifier.flywheel');
  has(result, 2, 'register', 'entity.name.function.decorator.flywheel');
  has(result, 3, 'app.route', 'entity.name.function.decorator.flywheel');
  lacks(result, 4, 'f', 'entity.name.function.decorator');
  lacks(result, 5, 'register', 'entity.name.function.decorator');
});

test('constrained type parameters are not markup', () => {
  const result = tokenize([
    'function largest<T is comparable>(T[] items) returns T',
    'class Box<T extends Shape>',
    'print largest<int>([1, 2])',
    'print <p>hi</p>',
  ].join('\n'));
  has(result, 0, '<', 'punctuation.definition.typeparameters.begin.flywheel');
  has(result, 0, 'is', 'keyword.operator.type.flywheel');
  has(result, 0, 'comparable', 'entity.name.type.flywheel');
  has(result, 0, '(', 'punctuation.section.group.begin.flywheel');
  has(result, 0, 'returns', 'storage.type.flywheel');
  lacks(result, 0, 'items', 'meta.element');
  has(result, 1, 'extends', 'storage.modifier.extends.flywheel');
  has(result, 1, 'Shape', 'entity.name.type.flywheel');
  has(result, 2, 'int', 'support.type.flywheel', 1);
  has(result, 3, '<p', 'punctuation.definition.tag.begin.flywheel');
});

test('otherwise is the null fallback operator', () => {
  const result = tokenize('print port otherwise 8080');
  has(result, 0, 'otherwise', 'keyword.operator.logical.flywheel');
});

test('built-in vectors: types and void markup, by name or in order', () => {
  const result = tokenize([
    'vector2 spot = vector2(1, 2.5)',
    'var a = <vector3 1 2.5 -3>',
    'var b = <vector2 x=1.5 y={n}>',
    'var c = <div><vector4 1 2><span>After</span></div>',
    'print <vector2 0 0>:<vector2 {n} 1>, slice(0, 2)',
    'var d = <vector2>',
    'var e = 1',
  ].join('\n'));
  has(result, 0, 'vector2', 'support.type.flywheel');
  has(result, 0, 'vector2', 'support.type.flywheel', 1);
  has(result, 1, 'vector3', 'entity.name.tag.flywheel');
  has(result, 1, '2.5', 'constant.numeric.flywheel');
  has(result, 1, '-3', 'constant.numeric.flywheel');
  has(result, 1, '>', 'punctuation.definition.tag.end.flywheel');
  has(result, 2, 'x', 'entity.other.attribute-name.flywheel');
  has(result, 2, 'n', 'meta.embedded.expression.flywheel');
  has(result, 3, 'vector4', 'entity.name.tag.flywheel');
  has(result, 3, 'span', 'entity.name.tag.flywheel');
  has(result, 3, 'After', 'string.unquoted.markup.flywheel');
  has(result, 4, 'vector2', 'entity.name.tag.flywheel', 1);
  has(result, 4, 'slice', 'support.type.flywheel');
  has(result, 5, 'vector2', 'entity.name.tag.flywheel');
  lacks(result, 6, 'var', 'meta.element');
  lacks(result, 6, '1', 'meta.element');
});

test('vector ranges: `..` before a vector is not `..<`', () => {
  const result = tokenize([
    'var r = <vector2 0 0>..<vector2 2 1>',
    'for i in 0..<4 do',
    'function operator ..(Cell other) returns Cell[]',
  ].join('\n'));
  has(result, 0, '..', 'keyword.operator.range.flywheel');
  lacks(result, 0, '..<', 'keyword.operator.range.flywheel..<');
  has(result, 0, 'vector2', 'entity.name.tag.flywheel', 1);
  has(result, 0, '1', 'constant.numeric.flywheel');
  has(result, 0, '>', 'punctuation.definition.tag.end.flywheel', 1);
  has(result, 1, '..<', 'keyword.operator.range.flywheel');
  has(result, 2, '..', 'keyword.operator.range.flywheel');
});

test('`.=`, `**`, `**=`, `++` and `--`', () => {
  const result = tokenize('x .= normalized()\nn++\nm--\np **= 2\nq = p ** 2');
  assert.deepEqual(scopesAt(result, 0, '.=').slice(-1), ['keyword.operator.assignment.flywheel']);
  has(result, 0, 'normalized', 'entity.name.function.call.flywheel');
  has(result, 1, '++', 'keyword.operator.increment.flywheel');
  has(result, 2, '--', 'keyword.operator.increment.flywheel');
  has(result, 3, '**=', 'keyword.operator.assignment.flywheel');
  has(result, 4, '**', 'keyword.operator.arithmetic.flywheel');
  const pow = result.lines[4].tokens.find(token => result.lines[4].text.slice(token.startIndex, token.endIndex) === '**');
  assert.ok(pow, '** is one token');
});

test('built-in names', () => {
  const result = tokenize('print __file__, __dir__, __line__, __args__, __version__, __flywheel__, __impl__, __os__, __arch__');
  for (const name of ['__file__', '__dir__', '__line__', '__args__', '__version__', '__flywheel__', '__impl__', '__os__', '__arch__'])
    has(result, 0, name, 'support.variable.builtin.flywheel');
});

test('blocks in braces, on one line or several', () => {
  const result = tokenize([
    'enum Color { Red, Green }',
    'class Foo extends Base { function bar returns int { return 123 } }',
    'struct P { int x; int y }',
    'if x == 5 { throw Bad("a") } else { print x }',
    'try { f() } catch Error e { g() } finally { h() }',
    'class Counter {',
    '    constructor(int n) { this.n = n }',
    '}',
    'when a > 1 { f() }',
    'var m = 1',
  ].join('\n'));
  has(result, 0, 'Color', 'entity.name.type.flywheel');
  has(result, 1, 'Foo', 'entity.name.type.class.flywheel');
  has(result, 1, 'extends', 'storage.modifier.extends.flywheel');
  has(result, 1, 'bar', 'entity.name.function.flywheel');
  has(result, 1, 'returns', 'storage.type.flywheel');
  has(result, 1, 'return', 'keyword.control.flywheel', 1);
  has(result, 2, 'P', 'entity.name.type.struct.flywheel');
  has(result, 3, '{', 'punctuation.section.group.begin.flywheel');
  has(result, 3, 'throw', 'keyword.control.flywheel');
  has(result, 3, '}', 'punctuation.section.group.end.flywheel');
  has(result, 3, 'else', 'keyword.control.flywheel');
  lacks(result, 3, 'else', 'meta.group.braces');
  has(result, 4, 'catch', 'keyword.control.flywheel');
  has(result, 4, 'finally', 'keyword.control.flywheel');
  has(result, 6, 'constructor', 'storage.type.function.flywheel');
  has(result, 8, 'when', 'keyword.control.flywheel');
  lacks(result, 9, 'var', 'meta.group.braces');
});

test('keywords in any case, and names spelled like them', () => {
  const result = tokenize([
    'If x == 5 dO',
    'ELSE',
    'ENd',
    'Public Class Foo Extends Bar',
    'Function f(int a) Returns int',
    'print x And Not True Or NULL',
    'Import os As system',
    'class Match',
    'Match m = Match(1)',
    'const int END = 4',
    'print Key.End, END',
    'function g(Match m) returns Match',
    'run',
    'For i In xs Run f(i)',
    'This.x = 1',
  ].join('\n'));
  has(result, 0, 'If', 'keyword.control.flywheel');
  has(result, 0, 'dO', 'keyword.control.flywheel');
  has(result, 1, 'ELSE', 'keyword.control.flywheel');
  has(result, 2, 'ENd', 'keyword.control.flywheel');
  has(result, 3, 'Public', 'storage.modifier.flywheel');
  has(result, 3, 'Class', 'storage.type.class.flywheel');
  has(result, 3, 'Extends', 'storage.modifier.extends.flywheel');
  has(result, 4, 'f', 'entity.name.function.flywheel', 0);
  has(result, 4, 'Returns', 'storage.type.flywheel');
  has(result, 5, 'And', 'keyword.operator.logical.flywheel');
  has(result, 5, 'Not', 'keyword.operator.logical.flywheel');
  has(result, 5, 'True', 'constant.language.flywheel');
  has(result, 5, 'NULL', 'constant.language.flywheel');
  has(result, 6, 'Import', 'keyword.control.import.flywheel');
  has(result, 6, 'As', 'keyword.control.import.flywheel');
  has(result, 7, 'Match', 'entity.name.type.class.flywheel');
  lacks(result, 8, 'Match', 'keyword');
  lacks(result, 9, 'END', 'keyword');
  lacks(result, 10, 'End', 'keyword');
  lacks(result, 11, 'Match', 'keyword');
  has(result, 12, 'run', 'keyword.control.flywheel');
  for (const word of ['For', 'In', 'Run']) has(result, 13, word, 'keyword.control.flywheel');
  has(result, 14, 'This', 'variable.language.flywheel');
});

test('indentation: what opens and closes a block', () => {
  const { indentationRules } = JSON.parse(fs.readFileSync(path.join(root, 'language-configuration.json'), 'utf8'));
  const rule = ({ pattern, flags }) => new RegExp(pattern, flags);
  const opens = rule(indentationRules.increaseIndentPattern), closes = rule(indentationRules.decreaseIndentPattern);
  for (const line of ['if x do', 'If x dO  # note', 'if x {', '} else {', 'else', 'ELSE do', 'do', 'class A', 'class A {', 'Function f()', 'match x', 'var r = match x',
    'constructor(int n)', 'enum Color', 'try', 'catch Error e', 'case 1 {', 'defer', 'var m = {', 'private function g returns int'])
    assert.ok(opens.test(line), line);
  for (const line of ['if x { print x }', 'class A { int x }', 'if x run f()', 'function f { print 1 } # note', 'end', '}', 'print x', 'Match m = f()', 'var m = {1: 2}', 'match x case 1 => 2 end', 'done = 1'])
    assert.ok(!opens.test(line), line);
  for (const line of ['end', 'ENd', '}', '} else {', 'Else do', ')']) assert.ok(closes.test(line), line);
  for (const line of ['ending = 1', 'print x']) assert.ok(!closes.test(line), line);
});
