import type { WordSegment } from './diff.js';

export type SyntaxLang =
  | 'ts'
  | 'py'
  | 'go'
  | 'rust'
  | 'json'
  | 'yaml'
  | 'bash'
  | 'css'
  | 'sql'
  | 'html'
  | 'md'
  | 'clike';

export type SyntaxTokenKind =
  | 'plain'
  | 'keyword'
  | 'string'
  | 'comment'
  | 'number'
  | 'type'
  | 'property';

export interface SyntaxToken {
  text: string;
  kind: SyntaxTokenKind;
}

export interface StyledCodeRun {
  text: string;
  changed: boolean;
  token: SyntaxTokenKind;
}

const MAX_HIGHLIGHT_LINE_LENGTH = 500;

const KEYWORDS: Record<Exclude<SyntaxLang, 'json' | 'yaml' | 'html' | 'md'>, ReadonlySet<string>> = {
  ts: new Set([
    'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
    'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends',
    'false', 'finally', 'for', 'from', 'function', 'if', 'implements', 'import',
    'in', 'instanceof', 'interface', 'let', 'new', 'null', 'of', 'private',
    'protected', 'public', 'readonly', 'return', 'static', 'super', 'switch',
    'this', 'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var', 'void',
    'while', 'yield', 'as', 'satisfies', 'keyof', 'declare', 'namespace',
  ]),
  py: new Set([
    'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue',
    'def', 'del', 'elif', 'else', 'except', 'False', 'finally', 'for', 'from',
    'global', 'if', 'import', 'in', 'is', 'lambda', 'None', 'nonlocal', 'not',
    'or', 'pass', 'raise', 'return', 'True', 'try', 'while', 'with', 'yield',
    'match', 'case',
  ]),
  go: new Set([
    'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else',
    'fallthrough', 'false', 'for', 'func', 'go', 'goto', 'if', 'import',
    'interface', 'map', 'nil', 'package', 'range', 'return', 'select', 'struct',
    'switch', 'true', 'type', 'var',
  ]),
  rust: new Set([
    'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn',
    'else', 'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let',
    'loop', 'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self',
    'Self', 'static', 'struct', 'super', 'trait', 'true', 'type', 'unsafe',
    'use', 'where', 'while',
  ]),
  bash: new Set([
    'if', 'then', 'elif', 'else', 'fi', 'for', 'in', 'do', 'done', 'while',
    'until', 'case', 'esac', 'function', 'return', 'exit', 'export', 'local',
    'readonly', 'unset', 'shift', 'source', 'true', 'false', 'FROM', 'RUN',
    'CMD', 'COPY', 'ADD', 'ENV', 'ARG', 'WORKDIR', 'EXPOSE', 'ENTRYPOINT',
    'LABEL', 'USER', 'VOLUME', 'HEALTHCHECK', 'AS',
  ]),
  css: new Set([
    'important', 'from', 'to', 'and', 'or', 'not', 'only', 'screen', 'media',
    'keyframes', 'import', 'layer', 'supports', 'charset', 'namespace',
  ]),
  sql: new Set([
    'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set',
    'delete', 'create', 'table', 'index', 'view', 'alter', 'drop', 'join',
    'left', 'right', 'inner', 'outer', 'full', 'cross', 'on', 'as', 'and',
    'or', 'not', 'null', 'is', 'in', 'like', 'between', 'exists', 'case',
    'when', 'then', 'else', 'end', 'group', 'by', 'having', 'order', 'asc',
    'desc', 'limit', 'offset', 'distinct', 'union', 'all', 'primary', 'key',
    'foreign', 'references', 'constraint', 'default', 'unique', 'check',
    'true', 'false', 'with', 'returning', 'begin', 'commit', 'rollback',
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
    'DELETE', 'CREATE', 'TABLE', 'INDEX', 'VIEW', 'ALTER', 'DROP', 'JOIN',
    'LEFT', 'RIGHT', 'INNER', 'OUTER', 'FULL', 'CROSS', 'ON', 'AS', 'AND',
    'OR', 'NOT', 'NULL', 'IS', 'IN', 'LIKE', 'BETWEEN', 'EXISTS', 'CASE',
    'WHEN', 'THEN', 'ELSE', 'END', 'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC',
    'DESC', 'LIMIT', 'OFFSET', 'DISTINCT', 'UNION', 'ALL', 'PRIMARY', 'KEY',
    'FOREIGN', 'REFERENCES', 'CONSTRAINT', 'DEFAULT', 'UNIQUE', 'CHECK',
    'TRUE', 'FALSE', 'WITH', 'RETURNING', 'BEGIN', 'COMMIT', 'ROLLBACK',
  ]),
  clike: new Set([
    'abstract', 'auto', 'bool', 'boolean', 'break', 'byte', 'case', 'catch',
    'char', 'class', 'const', 'constexpr', 'continue', 'default', 'delete',
    'do', 'double', 'else', 'enum', 'explicit', 'extends', 'false', 'final',
    'finally', 'float', 'for', 'func', 'goto', 'guard', 'if', 'implements',
    'import', 'in', 'inline', 'int', 'interface', 'internal', 'let', 'long',
    'namespace', 'new', 'nil', 'null', 'nullptr', 'override', 'package',
    'private', 'protected', 'public', 'return', 'short', 'sizeof', 'static',
    'struct', 'super', 'switch', 'template', 'this', 'throw', 'throws', 'true',
    'try', 'typedef', 'typename', 'using', 'val', 'var', 'virtual', 'void',
    'volatile', 'while',
  ]),
};

const LITERAL_KEYWORDS = new Set(['true', 'false', 'null']);
const TYPED_LANGS = new Set<SyntaxLang>(['ts', 'go', 'rust', 'clike', 'py']);

export function detectSyntaxLang(filePath: string): SyntaxLang | null {
  const normalized = filePath.replace(/\\/g, '/');
  const slashIdx = normalized.lastIndexOf('/');
  const baseName = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : normalized;
  const lowerBase = baseName.toLowerCase();

  if (lowerBase === 'dockerfile' || lowerBase.startsWith('dockerfile.')) return 'bash';
  if (lowerBase === 'makefile' || lowerBase.endsWith('.mk')) return 'bash';

  const dotIdx = lowerBase.lastIndexOf('.');
  if (dotIdx < 0) return null;
  const ext = lowerBase.slice(dotIdx);

  switch (ext) {
    case '.ts':
    case '.tsx':
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
    case '.mts':
    case '.cts':
      return 'ts';
    case '.py':
    case '.pyi':
      return 'py';
    case '.go':
      return 'go';
    case '.rs':
      return 'rust';
    case '.json':
    case '.jsonc':
      return 'json';
    case '.yml':
    case '.yaml':
      return 'yaml';
    case '.sh':
    case '.bash':
    case '.zsh':
      return 'bash';
    case '.css':
    case '.scss':
      return 'css';
    case '.sql':
      return 'sql';
    case '.html':
    case '.htm':
    case '.xml':
    case '.svg':
      return 'html';
    case '.md':
    case '.mdx':
      return 'md';
    case '.java':
    case '.kt':
    case '.cs':
    case '.swift':
    case '.c':
    case '.cpp':
    case '.cc':
    case '.h':
    case '.hpp':
      return 'clike';
    default:
      return null;
  }
}

function isIdentStart(ch: number): boolean {
  return (
    (ch >= 65 && ch <= 90) || // A-Z
    (ch >= 97 && ch <= 122) || // a-z
    ch === 95 || // _
    ch === 36 // $
  );
}

function isIdentPart(ch: number): boolean {
  return isIdentStart(ch) || (ch >= 48 && ch <= 57); // 0-9
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57;
}

function isHexDigit(ch: number): boolean {
  return (
    isDigit(ch) ||
    (ch >= 65 && ch <= 70) || // A-F
    (ch >= 97 && ch <= 102) // a-f
  );
}

function pushToken(tokens: SyntaxToken[], text: string, kind: SyntaxTokenKind): void {
  if (!text) return;
  const prev = tokens[tokens.length - 1];
  if (prev && prev.kind === kind) {
    prev.text += text;
  } else {
    tokens.push({ text, kind });
  }
}

function scanQuotedString(content: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < content.length) {
    const ch = content[i]!;
    if (ch === '\\' && i + 1 < content.length) {
      i += 2;
      continue;
    }
    if (ch === quote) {
      return i + 1;
    }
    i += 1;
  }
  return content.length;
}

function scanNumber(content: string, start: number): number {
  let i = start;
  if (content[i] === '0' && (content[i + 1] === 'x' || content[i + 1] === 'X')) {
    i += 2;
    while (i < content.length && (isHexDigit(content.charCodeAt(i)) || content[i] === '_')) {
      i += 1;
    }
    return i;
  }
  while (i < content.length && (isDigit(content.charCodeAt(i)) || content[i] === '_')) {
    i += 1;
  }
  if (content[i] === '.' && i + 1 < content.length && isDigit(content.charCodeAt(i + 1))) {
    i += 1;
    while (i < content.length && isDigit(content.charCodeAt(i))) {
      i += 1;
    }
  }
  if (content[i] === 'e' || content[i] === 'E') {
    let e = i + 1;
    if (content[e] === '+' || content[e] === '-') e += 1;
    if (e < content.length && isDigit(content.charCodeAt(e))) {
      i = e;
      while (i < content.length && isDigit(content.charCodeAt(i))) {
        i += 1;
      }
    }
  }
  return i;
}

function skipWhitespace(content: string, start: number): number {
  let i = start;
  while (i < content.length && (content[i] === ' ' || content[i] === '\t')) {
    i += 1;
  }
  return i;
}

function tokenizeHtmlLine(content: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;
  let inTag = false;

  while (i < content.length) {
    if (!inTag && content.startsWith('<!--', i)) {
      const end = content.indexOf('-->', i + 4);
      const stop = end >= 0 ? end + 3 : content.length;
      pushToken(tokens, content.slice(i, stop), 'comment');
      i = stop;
      continue;
    }

    const ch = content[i]!;
    if (!inTag && ch === '<') {
      inTag = true;
      let j = i + 1;
      if (content[j] === '/' || content[j] === '!' || content[j] === '?') j += 1;
      while (j < content.length && /[A-Za-z0-9_.:-]/.test(content[j]!)) j += 1;
      pushToken(tokens, content.slice(i, j), 'keyword');
      i = j;
      continue;
    }

    if (inTag) {
      if (ch === '>') {
        pushToken(tokens, '>', 'keyword');
        inTag = false;
        i += 1;
        continue;
      }
      if (ch === '/' && content[i + 1] === '>') {
        pushToken(tokens, '/>', 'keyword');
        inTag = false;
        i += 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const stop = scanQuotedString(content, i, ch);
        pushToken(tokens, content.slice(i, stop), 'string');
        i = stop;
        continue;
      }
      if (/[A-Za-z_:]/.test(ch)) {
        let j = i + 1;
        while (j < content.length && /[A-Za-z0-9_.:-]/.test(content[j]!)) j += 1;
        const afterWs = skipWhitespace(content, j);
        pushToken(
          tokens,
          content.slice(i, j),
          content[afterWs] === '=' ? 'property' : 'plain',
        );
        i = j;
        continue;
      }
    }

    pushToken(tokens, ch, 'plain');
    i += 1;
  }

  return tokens;
}

function tokenizeMarkdownLine(content: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  const trimmedStart = skipWhitespace(content, 0);
  if (content[trimmedStart] === '#') {
    pushToken(tokens, content, 'keyword');
    return tokens;
  }

  let i = 0;
  while (i < content.length) {
    if (content[i] === '`') {
      const end = content.indexOf('`', i + 1);
      if (end > i) {
        pushToken(tokens, content.slice(i, end + 1), 'string');
        i = end + 1;
        continue;
      }
    }
    if (content[i] === '*' && content[i + 1] === '*') {
      const end = content.indexOf('**', i + 2);
      if (end > i) {
        pushToken(tokens, content.slice(i, end + 2), 'type');
        i = end + 2;
        continue;
      }
    }
    pushToken(tokens, content[i]!, 'plain');
    i += 1;
  }
  return tokens;
}

function tokenizeYamlLine(content: string): SyntaxToken[] {
  const tokens: SyntaxToken[] = [];
  let i = 0;

  // Check for leading mapping key before scanning rest
  const wsEnd = skipWhitespace(content, 0);
  if (wsEnd > 0) {
    pushToken(tokens, content.slice(0, wsEnd), 'plain');
    i = wsEnd;
  }
  if (content[i] === '#') {
    pushToken(tokens, content.slice(i), 'comment');
    return tokens;
  }
  if (content[i] === '-' && (content[i + 1] === ' ' || content[i + 1] === undefined)) {
    pushToken(tokens, content[i]!, 'keyword');
    i += 1;
    const afterDash = skipWhitespace(content, i);
    if (afterDash > i) {
      pushToken(tokens, content.slice(i, afterDash), 'plain');
      i = afterDash;
    }
  }

  // Match unquoted YAML key: `foo-bar:`
  if (i < content.length && /[A-Za-z0-9_.-]/.test(content[i]!)) {
    let j = i;
    while (j < content.length && /[A-Za-z0-9_.-]/.test(content[j]!)) j += 1;
    if (content[j] === ':' && (content[j + 1] === ' ' || content[j + 1] === '\t' || j + 1 === content.length)) {
      pushToken(tokens, content.slice(i, j), 'property');
      pushToken(tokens, ':', 'plain');
      i = j + 1;
    }
  }

  while (i < content.length) {
    const ch = content[i]!;
    if (ch === '#' && (i === 0 || content[i - 1] === ' ' || content[i - 1] === '\t')) {
      pushToken(tokens, content.slice(i), 'comment');
      break;
    }
    if (ch === '"' || ch === "'") {
      const stop = scanQuotedString(content, i, ch);
      pushToken(tokens, content.slice(i, stop), 'string');
      i = stop;
      continue;
    }
    const code = content.charCodeAt(i);
    if (isDigit(code)) {
      const stop = scanNumber(content, i);
      pushToken(tokens, content.slice(i, stop), 'number');
      i = stop;
      continue;
    }
    if (isIdentStart(code)) {
      let j = i + 1;
      while (j < content.length && isIdentPart(content.charCodeAt(j))) j += 1;
      const word = content.slice(i, j);
      pushToken(tokens, word, LITERAL_KEYWORDS.has(word) ? 'keyword' : 'plain');
      i = j;
      continue;
    }
    pushToken(tokens, ch, 'plain');
    i += 1;
  }

  return tokens;
}

const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'typeof',
  'in',
  'of',
  'delete',
  'void',
  'yield',
  'await',
]);
const REGEX_PREV_CHARS = new Set([
  '=', '(', '[', ',', ':', ';', '!', '&', '|', '?', '{', '}', '~', '^', '+', '-', '*', '%', '<', '>',
]);

function canStartRegex(content: string, slashIdx: number, tokens: SyntaxToken[]): boolean {
  let j = slashIdx - 1;
  while (j >= 0 && (content[j] === ' ' || content[j] === '\t')) j -= 1;
  if (j < 0) return true;
  const prevChar = content[j]!;
  if (REGEX_PREV_CHARS.has(prevChar)) return true;
  if (isIdentPart(content.charCodeAt(j))) {
    let k = j;
    while (k >= 0 && isIdentPart(content.charCodeAt(k))) k -= 1;
    const prevWord = content.slice(k + 1, j + 1);
    const lastTok = tokens[tokens.length - 1];
    if (REGEX_PREV_KEYWORDS.has(prevWord) && (!lastTok || lastTok.kind !== 'string')) {
      return true;
    }
  }
  return false;
}

function scanRegexLiteral(content: string, start: number): number | null {
  let i = start + 1;
  let inCharClass = false;
  while (i < content.length) {
    const ch = content[i]!;
    if (ch === '\\') {
      if (i + 1 >= content.length) return null;
      i += 2;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      i += 1;
      continue;
    }
    if (ch === ']') {
      inCharClass = false;
      i += 1;
      continue;
    }
    if (ch === '/' && !inCharClass) {
      let end = i + 1;
      while (end < content.length && /[dgimsuvy]/.test(content[end]!)) {
        end += 1;
      }
      return end;
    }
    i += 1;
  }
  return null;
}

function scanRustCharLiteral(content: string, start: number): number | null {
  const next = content[start + 1];
  if (!next) return null;
  if (next === '\\') {
    const end = content.indexOf("'", start + 2);
    if (end > start + 2 && end - start <= 12) {
      return end + 1;
    }
    return null;
  }
  if (content[start + 2] === "'") {
    return start + 3;
  }
  return null;
}

export function tokenizeCodeLine(
  content: string,
  lang: SyntaxLang | null,
): SyntaxToken[] {
  if (!lang || !content || content.length > MAX_HIGHLIGHT_LINE_LENGTH) {
    return content ? [{ text: content, kind: 'plain' }] : [];
  }

  if (lang === 'html') return tokenizeHtmlLine(content);
  if (lang === 'md') return tokenizeMarkdownLine(content);
  if (lang === 'yaml') return tokenizeYamlLine(content);

  const tokens: SyntaxToken[] = [];
  const hasSlashComments =
    lang === 'ts' ||
    lang === 'go' ||
    lang === 'rust' ||
    lang === 'clike' ||
    lang === 'css' ||
    lang === 'json';
  const hasHashComments = lang === 'py' || lang === 'bash';
  const hasDashComments = lang === 'sql';
  const hasBackticks = lang === 'ts' || lang === 'go' || lang === 'bash';
  const kwSet = lang === 'json' ? LITERAL_KEYWORDS : KEYWORDS[lang];
  const checkTypes = TYPED_LANGS.has(lang);

  // JSDoc / block-comment continuation lines (e.g. ` * @param x` or ` */`)
  if (hasSlashComments && lang !== 'json' && /^\s*\*(?:\s|\/|$)/.test(content)) {
    return [{ text: content, kind: 'comment' }];
  }

  let i = 0;
  while (i < content.length) {
    const ch = content[i]!;
    const next = content[i + 1];

    // Line comments
    if (hasSlashComments && ch === '/' && next === '/') {
      pushToken(tokens, content.slice(i), 'comment');
      break;
    }
    if (hasHashComments && ch === '#') {
      pushToken(tokens, content.slice(i), 'comment');
      break;
    }
    if (hasDashComments && ch === '-' && next === '-') {
      pushToken(tokens, content.slice(i), 'comment');
      break;
    }

    // Block comments (single-line slice)
    if (hasSlashComments && ch === '/' && next === '*') {
      const end = content.indexOf('*/', i + 2);
      const stop = end >= 0 ? end + 2 : content.length;
      pushToken(tokens, content.slice(i, stop), 'comment');
      i = stop;
      continue;
    }

    // JS/TS single-line regex literals (e.g. `/^https?:\/\//i` or `/["']/g`)
    if (lang === 'ts' && ch === '/' && next !== '/' && next !== '*' && canStartRegex(content, i, tokens)) {
      const regexEnd = scanRegexLiteral(content, i);
      if (regexEnd !== null) {
        pushToken(tokens, content.slice(i, regexEnd), 'string');
        i = regexEnd;
        continue;
      }
    }

    // Rust lifetimes vs char literals
    if (lang === 'rust' && ch === "'") {
      const charEnd = scanRustCharLiteral(content, i);
      if (charEnd !== null) {
        pushToken(tokens, content.slice(i, charEnd), 'string');
        i = charEnd;
        continue;
      }
      if (i + 1 < content.length && isIdentStart(content.charCodeAt(i + 1))) {
        let j = i + 2;
        while (j < content.length && isIdentPart(content.charCodeAt(j))) j += 1;
        pushToken(tokens, content.slice(i, j), 'type');
        i = j;
        continue;
      }
    }

    // Strings
    if (ch === '"' || ch === "'" || (hasBackticks && ch === '`')) {
      const stop = scanQuotedString(content, i, ch);
      const raw = content.slice(i, stop);
      if (lang === 'json' && ch === '"') {
        const afterWs = skipWhitespace(content, stop);
        pushToken(tokens, raw, content[afterWs] === ':' ? 'property' : 'string');
      } else {
        pushToken(tokens, raw, 'string');
      }
      i = stop;
      continue;
    }

    // CSS property or at-rule
    if (lang === 'css' && ch === '@' && i + 1 < content.length && isIdentStart(content.charCodeAt(i + 1))) {
      let j = i + 2;
      while (j < content.length && (isIdentPart(content.charCodeAt(j)) || content[j] === '-')) j += 1;
      pushToken(tokens, content.slice(i, j), 'keyword');
      i = j;
      continue;
    }

    const code = content.charCodeAt(i);

    // Numbers
    if (isDigit(code)) {
      const prev = i > 0 ? content.charCodeAt(i - 1) : 0;
      if (!isIdentPart(prev)) {
        const stop = scanNumber(content, i);
        pushToken(tokens, content.slice(i, stop), 'number');
        i = stop;
        continue;
      }
    }

    // Identifiers / keywords / types / CSS properties
    if (isIdentStart(code)) {
      let j = i + 1;
      while (
        j < content.length &&
        (isIdentPart(content.charCodeAt(j)) || (lang === 'css' && content[j] === '-'))
      ) {
        j += 1;
      }
      const word = content.slice(i, j);
      if (lang === 'css' && content[skipWhitespace(content, j)] === ':') {
        pushToken(tokens, word, 'property');
      } else if (kwSet.has(word)) {
        pushToken(tokens, word, 'keyword');
      } else if (
        checkTypes &&
        word.length > 1 &&
        code >= 65 &&
        code <= 90 &&
        /[a-z]/.test(word)
      ) {
        pushToken(tokens, word, 'type');
      } else {
        pushToken(tokens, word, 'plain');
      }
      i = j;
      continue;
    }

    pushToken(tokens, ch, 'plain');
    i += 1;
  }

  return tokens;
}

/**
 * Merges intraline word-diff segments with full-line syntax tokens so edited
 * substrings keep both their syntax color and intraline highlight background.
 */
export function mergeWordDiffAndSyntax(
  content: string,
  words: WordSegment[] | undefined,
  lang: SyntaxLang | null,
): StyledCodeRun[] {
  if (!content) return [];
  const tokens = tokenizeCodeLine(content, lang);
  const wordList: WordSegment[] =
    words && words.length > 0 ? words : [{ text: content, changed: false }];

  const runs: StyledCodeRun[] = [];
  let tIdx = 0;
  let tOff = 0;
  let wIdx = 0;
  let wOff = 0;

  while (tIdx < tokens.length && wIdx < wordList.length) {
    const tok = tokens[tIdx]!;
    const seg = wordList[wIdx]!;
    const tRem = tok.text.length - tOff;
    const wRem = seg.text.length - wOff;
    const take = Math.min(tRem, wRem);

    if (take > 0) {
      const slice = tok.text.slice(tOff, tOff + take);
      const prev = runs[runs.length - 1];
      if (prev && prev.changed === seg.changed && prev.token === tok.kind) {
        prev.text += slice;
      } else {
        runs.push({ text: slice, changed: seg.changed, token: tok.kind });
      }
    }

    tOff += take;
    wOff += take;
    if (tOff >= tok.text.length) {
      tIdx += 1;
      tOff = 0;
    }
    if (wOff >= seg.text.length) {
      wIdx += 1;
      wOff = 0;
    }
  }

  return runs;
}
