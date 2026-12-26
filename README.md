# Flywheel for Visual Studio Code

Syntax highlighting, editing support, and language server features for Flywheel `.fw` and `.fly` files. Highlighting and snippets need nothing else installed; the language features start `flywheel --lsp` from the Flywheel compiler.

## Language server

When a Flywheel file opens, the extension starts `flywheel --lsp` and provides:

- diagnostics from the compiler's semantic check (the first error per check),
- hover with the declaration and its `#` documentation comment,
- go to definition and find references, across local modules,
- rename of variables, parameters, functions, classes, fields, and methods,
- completion that follows the context: locals, globals, and parameters with their documentation; members after `module.` and after a variable of a known type (`name.` on a string, an array, a class instance, `desktop.window`, ...); modules, local files, and folders after `import`; file paths inside path strings; tags after `<` (including `<html.h1>` after a plain `import html`) and the closing tag after `</`; library modules not imported yet (choosing one adds the `import` line); nothing inside comments,
- whole-line templates: type `__page__`, `__window__`, `__server__`, `__main__`, `__class__`, `__test__`, `__cli__`, `__try__`, `__for__`, or `__match__` and press Tab. `__page__` writes an `<html>` page and adds `import html.*`; `__window__` writes a desktop window (`var window = desktop.window()`, `window.load <> ... </>`, `window.run`) and adds `import desktop` when the file lacks it,
- optional ghost parentheses: with `flywheel.ghostParentheses` on, `print 123` shows as `print(123)`, the parentheses dark grey and not part of the text,
- the document outline (symbols), and
- whole-document formatting (`flywheel --format`).

| Setting | Default | Meaning |
|---|---|---|
| `flywheel.path` | `flywheel` | the compiler executable that serves `flywheel --lsp` |
| `flywheel.languageServer.enabled` | `true` | set to `false` for highlighting and snippets only |
| `flywheel.ghostParentheses` | `false` | show dark grey parentheses on calls written without them |

If the compiler cannot be started, the extension shows one warning and keeps highlighting, snippets, and the `__page__`, `__window__`, `__main__`, and `__class__` templates. Diagnostics wait until typing pauses, and completion answers from an index kept between requests, so suggestions appear without delay. The client is a small JSON-RPC implementation in `extension.js`, so the packaged extension has no runtime dependencies.

## Install locally

From this directory, build the extension package:

```sh
npm ci
npm test
npm run package
code --install-extension ./flywheel-language.vsix
```

Alternatively, choose **Extensions → … → Install from VSIX…** in VS Code and select `fw-vscode/flywheel-language.vsix`. Reopen an existing Flywheel file if necessary, or use **Change Language Mode → Flywheel**.

Node.js 22 or later is needed only to run the development and packaging tools. The installed extension contains just the language configuration, TextMate grammar, and snippets; development dependencies are excluded.

## Highlighting

- Declarations (functions, classes, components, `enum`, `interface`, `struct`, `elements` families), visibility modifiers and `readonly`, `extends`/`implements`, decorators (`register class Store`, `logged("db") memoize function fib`), imports (including string, path, and URL imports, `import++`, and `import c`/`cxx`/`rust`/`zig`/`java` native imports), control flow (`unless`, `match`/`case`, `try`/`catch`/`finally`, `defer`, `throw ... with`, `assert`), `is` and `as`, built-in functions (including `input`, `type`, `unit`, and `unitns`), types, typed errors, and declared error types (`error HttpFailure(int status)`).
- Strings with escapes, doubled literal braces, and nested expression interpolation.
- Numbers, inclusive/exclusive ranges, arithmetic, comparisons, and logical operators. `#` is a comment; `//` is integer division.
- Match expressions: `case pattern => value` and `else => value`, on their own lines or on one (`print match x case 1 => "one" else => "other" end`); `=>` is an operator, as in lambdas.
- Reactive declarations (`reactive`, `computed`), `when condition do ... end` (also `defer when`, checked between statements), and negated bool aliases (`bool enabled/disabled = true`). These are soft keywords, so `when` and `reactive` used as names stay identifiers.
- One-call `run` bodies: `if x run f()`, `unless x run f()`, `else if y run g()`, `else run h()`, `for i in xs run f(i)`, `while ok run step()`, `when done run report()`. `run` is a soft keyword; `run()`, `os.run`, and `var run` stay identifiers.
- Blocks in braces (`if x { f() } else { g() }`, `class A { ... }`), indented like `do` ... `end`, and keywords in any case (`If`, `END`; Flywheel 2.40). A capitalized spelling used as a name (`Match m = ...`, `Key.End`) stays a name.
- Units: `unitns name`, `unit`, and `unitconv` declarations, quantity types of any numeric type (`int[time]`, `u8[weight]`, `float[metric.length]`), and quantity literals with bare or qualified units (`100m`, `0.32km`, `15time.s`, `5eV`; `1e5` stays a number).
- Nested markup, fragments, self-closing tags, HTML void elements (`<img>`, `<br>`, `<input>`, ... without `/>` or a closing tag), component/module tag names, void components (`void component Icon = ...`, used as `<Icon name="star">` without a closing tag), attributes (double-, single-quoted, unquoted, `{expression}`, and valueless), entities, and embedded expressions. HTML comments (`<!-- -->`) are highlighted; `#` is never a comment inside markup, including its `{expression}`s. Attribute names such as `class` are not keywords.
- CSS inside `<style>` (selectors, rule blocks, properties, values, units, colors, functions, at-rules, comments) and JavaScript inside `<script>` (keywords, strings, template literals, numbers, comments, calls, properties, operators). Both stay markup text: as in the compiler, a `{` followed by whitespace, a `}` beside whitespace, and `{{`/`}}` are literal braces, while `{expression}` still interpolates. `#` is not a comment there. Comment toggling in these regions uses CSS/JavaScript comments.
- Nested generic types such as `map<string, tuple<element?>>`, and type arguments written directly after a name (`thread.task<int>`, `json.decode<User>`), without treating them as markup.
- JSON inside `<json>...</json>` literals (keys, strings, numbers, `true`/`false`/`null`).

The language configuration supplies comment toggling, bracket/quote pairing, block indentation, and `# region` / `# endregion` folding markers. Angle brackets are intentionally not paired automatically because they also represent comparisons and generic arguments.

Snippets include `fn`, `fn0`, `if`, `ifelse`, `unless`, `match`, `matchexpr`, `for`, `while`, `try`, `trythen`, `throw`, `throwwith`, `error`, `assert`, `when`, `deferwhen`, `reactive`, `computed`, `boolalias`, `unitns`, `json`, `importnative`, `class`, `component`, `void component`, and `fragment`. `fn0` uses Flywheel's parentheses-free zero-argument declaration syntax.

## Development

Open **this directory** as a VS Code workspace and press **F5** to launch an Extension Development Host. Open a `.fw` or `.fly` file there. Use **Developer: Inspect Editor Tokens and Scopes** to inspect highlighting. Colors come from the active editor theme.

```sh
npm test
npm run package
```

Tests check the language server message framing and run the actual TextMate grammar through VS Code's Oniguruma tokenizer, covering nested markup/interpolation, self-closing and void nodes, generic/comparison boundaries, ranges, comments, and editor configuration. The packaging command creates `flywheel-language.vsix` in this directory.

TextMate highlighting is lexical, not a semantic parser. Custom parentheses-free calls and nominal types cannot always be distinguished from variable references. For an opening tag whose attributes begin on the next line, the grammar recognizes expression-start positions, standalone markup, `return`, and `print`; ambiguous incomplete expressions may need the remainder of the tag before highlighting settles. Automatic closing-tag insertion is not supplied by this extension.
