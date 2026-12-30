'use strict';
// Portability guard: no test may LOAD or START something from one person's home folder (a library required from a
// developer's checkout, a browser started from it, a file read from it, an environment variable whose default is
// there). Such a test passes on that one machine and skips, or checks nothing, everywhere else (CI included). A home
// path that is only text (a fixture folder, a sample cwd, a page that must not show one, a load written in a comment or
// shown inside a string) is fine. Source only: nothing found here is executed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TextDecoder } = require('node:util');

// Keep the spelling split so this guard does not report its own examples.
const ROOTS = ['home', 'Users'];
const HOME = '[\'"`]/(?:' + ROOTS.join('|') + ')/'; // a string literal that starts in a home folder
// What loads or starts the path in its first argument: modules, files read, processes started.
const LOADERS = '(?:\\brequire(?:\\.resolve)?|\\bimport|\\breadFile(?:Sync)?|\\bcreateReadStream|\\breaddir(?:Sync)?|\\bexistsSync|\\bstat(?:Sync)?'
    + '|\\bspawn(?:Sync)?|\\bexecFile(?:Sync)?|\\bexecSync|(?<![.\\w])exec|\\bfork)\\s*\\(';
const ENV_DEFAULT = '\\bprocess\\.env(?:\\.\\w+|\\[[^\\]]+\\])\\s*(?:\\|\\||\\?\\?)\\s*';
// Before the path in a first argument: an environment variable it defaults, or path.join/resolve( it starts.
const FIRST = '\\s*(?:' + ENV_DEFAULT + ')?(?:path\\.(?:join|resolve)\\(\\s*)?';

// After one of these words a `/` starts a regular expression, not a division.
const BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const HOME_START = new RegExp('^/(?:' + ROOTS.join('|') + ')/');

/**
 * The source with only its code left: every comment is blanked, and so is the inside of every string, template and
 * regular-expression literal, except that a literal starting in a home folder keeps that start (so HOME still finds it
 * as an argument). A load written in a comment or shown inside a literal (documentation, a displayed example) is
 * therefore text, not a load. Same length, newlines kept, so a match's index is its index in the source.
 */
function codeOnly(source) {
    const n = source.length;
    const blank = (s) => s.replace(/[^\n]/g, ' ');
    const inside = (body, first) => {
        const start = first ? HOME_START.exec(body) : null;
        return start ? start[0] + blank(body.slice(start[0].length)) : blank(body);
    };
    let out = '';
    // Code from i to the end, or (inner) to the `}` that closes a template's ${; answers where it stopped.
    function code(i, inner) {
        let depth = 0;
        let tok = ''; // the last token: an identifier or keyword, one punctuation character, or 'lit'
        let inWord = false;
        while (i < n) {
            const c = source[i];
            const d = source[i + 1];
            if (inner && c === '}' && depth === 0) return i;
            if ((c === '/' && d === '/') || (i === 0 && c === '#' && d === '!')) {
                const end = source.indexOf('\n', i);
                const j = end < 0 ? n : end;
                out += blank(source.slice(i, j)); i = j; continue;
            }
            if (c === '/' && d === '*') {
                const end = source.indexOf('*/', i + 2);
                const j = end < 0 ? n : end + 2;
                out += blank(source.slice(i, j)); i = j; continue;
            }
            if (c === '\'' || c === '"') {
                let j = i + 1;
                while (j < n && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
                j = Math.min(j, n);
                const closed = source[j] === c;
                out += c + inside(source.slice(i + 1, j), true) + (closed ? c : '');
                i = closed ? j + 1 : j; tok = 'lit'; inWord = false; continue;
            }
            if (c === '`') { out += c; i = template(i + 1); tok = 'lit'; inWord = false; continue; }
            if (c === '/' && (tok === '' || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(tok) || BEFORE_REGEX.has(tok))) {
                let j = i + 1;
                let inClass = false;
                while (j < n && source[j] !== '\n' && (inClass || source[j] !== '/')) {
                    if (source[j] === '\\') j++;
                    else if (source[j] === '[') inClass = true;
                    else if (source[j] === ']') inClass = false;
                    j++;
                }
                if (j < n && source[j] === '/') { // a literal ends on its own line; no end there means a division
                    out += '/' + blank(source.slice(i + 1, j)) + '/'; i = j + 1; tok = 'lit'; inWord = false; continue;
                }
            }
            if (c === '{') depth++;
            else if (c === '}') depth--;
            out += c; i++;
            if (/[\w$]/.test(c)) { tok = inWord ? tok + c : c; inWord = true; } else { inWord = false; if (!/\s/.test(c)) tok = c; }
        }
        return i;
    }
    // A template literal from just after its opening backtick; its ${…} parts are code.
    function template(i) {
        let first = true;
        let j = i;
        while (j < n) {
            if (source[j] === '\\') { j += 2; continue; }
            if (source[j] === '`') { out += inside(source.slice(i, j), first) + '`'; return j + 1; }
            if (source[j] === '$' && source[j + 1] === '{') {
                out += inside(source.slice(i, j), first) + '${';
                j = code(j + 2, true);
                if (j < n) { out += '}'; j++; }
                i = j; first = false; continue;
            }
            j++;
        }
        out += inside(source.slice(i, n), first);
        return n;
    }
    code(0, false);
    return out;
}

/** Every line of a source that loads or starts something from a home folder, as [line, what], one entry a line. */
function homeLoads(text) {
    const source = codeOnly(text);
    const found = new Map();
    const at = (index, what) => { const line = source.slice(0, index).split('\n').length; if (!found.has(line)) found.set(line, what); };
    const scan = (re, what) => { for (const m of source.matchAll(re)) at(m.index, what); };
    // The first argument is what is loaded or started (later ones are its data: a --cwd for the program is only text).
    scan(new RegExp(LOADERS + FIRST + HOME, 'g'), 'loaded or started');
    scan(new RegExp('\\bfrom\\s+' + HOME, 'g'), 'imported');
    scan(new RegExp('\\bexecutablePath\\s*:\\s*' + HOME, 'g'), 'started');
    scan(new RegExp(ENV_DEFAULT + HOME, 'g'), 'an environment default');
    // A name given a home path, later loaded or started by that name.
    for (const m of source.matchAll(new RegExp('\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*' + HOME, 'g'))) {
        const name = m[1].replace(/\$/g, '\\$');
        const use = new RegExp('(?:' + LOADERS + FIRST + '|\\bexecutablePath\\s*:\\s*)' + name + '\\b');
        if (use.test(source.slice(m.index + m[0].length))) at(m.index, 'named, then loaded or started');
    }
    return [...found].sort((a, b) => a[0] - b[0]);
}

// The rule on examples, each one line: what must be caught, and the text that must not be.
const home = (root) => ['', root, 'dev', 'work', 'Other', 'node_modules', 'lib'].join('/');
const caught = [
    `let lib; try { lib = require('lib'); } catch { lib = require(process.env.LIB_MODULE || '${home('home')}'); }`,
    `const lib = require('${home('Users')}');`,
    `import lib from '${home('home')}';`,
    `const lib = await import('${home('home')}/index.js');`,
    `const page = fs.readFileSync('${home('home')}/page.html', 'utf8');`,
    `child_process.spawn('${home('home')}/chrome', ['--headless']);`,
    `const out = execFileSync("${home('home')}/bin/tool");`,
    `const browser = await chromium.launch({ executablePath: '${home('Users')}/Chrome' });`,
    `const CHROME = process.env.CHROME_BIN || '${home('home')}/chrome';`,
    `const CHROME = process.env['CHROME_BIN'] ?? \`${home('home')}/chrome\`;`,
    `const LIB = '${home('home')}'; const lib = require(LIB);`,
    `const page = fs.readFileSync(path.join('${home('home')}', 'page.html'), 'utf8');`,
];
const textOnly = [
    `post('/api/v1/conductor', { folder: '${home('home')}', machine: NODE });`,
    `assert.strictEqual(env.HOME, '${home('home')}');`,
    `assert.ok(!r.text.includes('/${ROOTS[0]}/'), 'no local filesystem path on the page');`,
    `const OLD = '${home('home')}'; assert.strictEqual(moved(OLD), NEW);`,
    `const ls = await next.exec(['sh', '-c', 'ls -A /workspace ${home('home')} /tmp']);`,
    `const lib = require('./helpers/boot'); const cwd = '${home('home')}';`,
    `const cwd = '${home('home')}'; execFileSync(process.execPath, [file, '--cwd', cwd], { cwd: tmp });`,
    `execFileSync(process.execPath, [file, '--cwd', '${home('home')}']);`,
    `/^(.*)$/.exec('${home('home')}');`,
    // Documentation: a load written in a comment.
    `// Load it as require('${home('home')}') on your own machine.`,
    `/** For example: const lib = require('${home('Users')}'); */`,
    `#!/usr/bin/env node require('${home('home')}')`,
    // A displayed example: a load shown inside a string, a template, a regular expression.
    `const help = "Example: const lib = require('${home('home')}');";`,
    `res.send(\`<pre>import lib from '${home('home')}';</pre>\`);`,
    `const doc = \`Try it: node -e "require('${home('home')}')"\`;`,
    // A portable load is no finding either.
    `const h = require('openvibe-shared/browser-harness'); // never require('${home('home')}')`,
];
// A real load beside text that only shows one is still found, once, on its own line.
assert.deepEqual(homeLoads(`// require('${home('home')}') is how it was\nconst lib = require('${home('home')}');`), [[2, 'loaded or started']], 'a load after a comment showing one');
assert.deepEqual(homeLoads(`const help = "require('${home('home')}')"; const lib = require('${home('Users')}');`), [[1, 'loaded or started']], 'a load beside an example string');
assert.deepEqual(homeLoads(`const lib = require(\`${home('home')}/\${name}\`);`), [[1, 'loaded or started']], 'a template literal is still a path');
assert.deepEqual(homeLoads(`const t = \`\${require('${home('home')}')}\`;`), [[1, 'loaded or started']], 'code inside a template is code');
assert.deepEqual(homeLoads(`const half = a / 2; const lib = require('${home('home')}'); const b = c / d;`), [[1, 'loaded or started']], 'a division is not a regular expression');
assert.deepEqual(homeLoads(`const s = '//'; const lib = require('${home('home')}');`), [[1, 'loaded or started']], 'a // inside a string is no comment');
assert.deepEqual(homeLoads(`const q = /['"\\x60]/; const lib = require('${home('home')}');`), [[1, 'loaded or started']], 'quotes in a regular expression open no string');
assert.deepEqual(homeLoads(`const lib = require('openvibe-shared/browser-harness');`), [], 'a portable load');
for (const line of caught) assert.equal(homeLoads(line).length, 1, 'caught: ' + line);
for (const line of textOnly) assert.deepEqual(homeLoads(line), [], 'only text: ' + line);
assert.deepEqual(homeLoads(`const x = 1;\nconst lib = require(\n    '${home('home')}',\n);`).map(([n]) => n), [2], 'a call over lines is found on its first line');

const root = __dirname;
const violations = [];
let scanned = 0;
let nonText = 0;
let symlinks = 0;
const decoder = new TextDecoder('utf-8', { fatal: true });
function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) { symlinks++; continue; } // never follow a path outside the test tree
        if (entry.isDirectory()) { walk(full); continue; }
        if (!entry.isFile() || !/\.(?:c|m)?js$/.test(entry.name)) continue;
        const bytes = fs.readFileSync(full);
        let source;
        try {
            if (bytes.includes(0)) { nonText++; continue; }
            source = decoder.decode(bytes);
        } catch { nonText++; continue; }
        scanned++;
        for (const [line, what] of homeLoads(source)) violations.push('test/' + path.relative(root, full).split(path.sep).join('/') + ':' + line + ' ' + what);
    }
}
walk(root);
console.log('home-path guard: ' + scanned + ' scripts, ' + nonText + ' non-text, ' + symlinks + ' symlinks; ' + violations.length + ' loads from a home folder');
assert.ok(!violations.length, 'a test loads or starts something from a home folder (use a package, CHROME_BIN or openvibe-shared/browser-harness):\n' + violations.join('\n'));
