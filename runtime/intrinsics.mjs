import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

const fail = message => { throw Object.assign(new Error(message), { name: 'States.IntrinsicFailure' }); };
const check = (condition, message = 'invalid intrinsic arguments') => { if (!condition) fail(message); };
const arities = { Format: [1, Infinity], StringToJson: [1, 1], JsonToString: [1, 1], Array: [0, Infinity], ArrayPartition: [2, 2], ArrayContains: [2, 2], ArrayRange: [3, 3], ArrayGetItem: [2, 2], ArrayLength: [1, 1], ArrayUnique: [1, 1], Base64Encode: [1, 1], Base64Decode: [1, 1], Hash: [2, 2], JsonMerge: [3, 3], MathRandom: [2, 3], MathAdd: [2, 2], StringSplit: [2, 2], UUID: [0, 0] };
const validation = Symbol.for('terraformation.intrinsic.validation');

// Parse the supported reference-path subset, optionally as a prefix of an intrinsic argument.
export function parsePath(text, prefix = false) {
  if (typeof text !== 'string' || !text.startsWith('$')) return null;
  let pos = text.startsWith('$$') ? 2 : 1; const context = pos === 2, keys = [];
  while (pos < text.length) {
    if (text[pos] === '.' && text[pos + 1] !== '[') {
      const match = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(text.slice(pos + 1));
      if (!match) return null;
      keys.push(match[0]); pos += match[0].length + 1;
    } else if (text[pos] === '[' || (text[pos] === '.' && text[pos + 1] === '[')) {
      if (text[pos] === '.') pos++;
      pos++; let key;
      if (text[pos] === "'") {
        pos++; key = ''; let closed = false;
        while (pos < text.length) {
          const ch = text[pos++];
          if (ch === "'") { closed = true; break; }
          if (ch === '\\') { if (pos >= text.length || !"'\\".includes(text[pos])) return null; key += text[pos++]; }
          else key += ch;
        }
        if (!closed) return null;
      } else {
        const match = /^(?:0|[1-9]\d*)/.exec(text.slice(pos)); if (!match) return null;
        key = Number(match[0]); if (!Number.isSafeInteger(key)) return null; pos += match[0].length;
      }
      if (text[pos++] !== ']') return null;
      keys.push(key);
    } else break;
  }
  if (!prefix && pos !== text.length) return null;
  return { context, keys, length: pos };
}
export function pathValue(data, keys) {
  return keys.reduce((value, key) => value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? value[key] : undefined, data);
}

// The mapper uses the same parser, without evaluating paths or calling functions.
export function intrinsic(text, input, context = {}) {
  let pos = 0;
  const space = () => { while (/\s/.test(text[pos] ?? '') && pos < text.length) pos++; };
  const take = token => { space(); if (text.startsWith(token, pos)) { pos += token.length; return true; } return false; };
  const string = () => {
    check(text[pos++] === "'", 'expected string'); let value = '';
    while (pos < text.length) {
      const ch = text[pos++]; if (ch === "'") return value;
      if (ch === '\\') { check(pos < text.length, 'open escape'); const next = text[pos++]; check("'{}\\".includes(next), 'invalid escape'); value += next === '{' || next === '}' ? `\\${next}` : next; }
      else value += ch;
    }
    return fail('unterminated string');
  };
  const expression = depth => {
    space();
    if (text.startsWith('States.', pos)) {
      check(depth < 10, 'intrinsic nesting exceeds 10'); pos += 7;
      const name = /^[A-Za-z0-9]+/.exec(text.slice(pos))?.[0]; check(name && Object.hasOwn(arities, name), 'unknown intrinsic'); pos += name.length;
      check(take('('), 'expected ('); const args = [];
      if (!take(')')) { do { args.push(expression(depth + 1)); } while (take(',')); check(take(')'), 'expected )'); }
      check(args.length >= arities[name][0] && args.length <= arities[name][1], `invalid argument count for ${name}`);
      return { name, args };
    }
    if (text[pos] === "'") return { value: string() };
    if (text[pos] === '$') {
      const path = parsePath(text.slice(pos), true); check(path, 'unsupported path'); pos += path.length;
      return { keys: path.keys, isContext: path.context };
    }
    const literal = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(text.slice(pos))?.[0];
    check(literal !== undefined, 'expected argument'); pos += literal.length; const value = JSON.parse(literal); check(typeof value !== 'number' || Number.isFinite(value), 'invalid number'); return { value };
  };
  try {
    check(typeof text === 'string', 'intrinsic must be a string'); const tree = expression(0); space(); check(pos === text.length && tree.name, 'invalid intrinsic expression');
    if (context[validation]) return true;
    const evaluate = (node, preserveBraces = false) => {
      if (node.keys) { const value = pathValue(node.isContext ? context : input, node.keys); check(value !== undefined, 'path not found'); return value; }
      if (!node.name) return typeof node.value === 'string' && !preserveBraces ? node.value.replace(/\\([{}])/g, '$1') : node.value;
      const name = node.name, a = node.args.map((arg, i) => evaluate(arg, name === 'Format' && i === 0));
      const array = x => { check(Array.isArray(x)); return x; };
      const payloadArray = x => { array(x); check(Buffer.byteLength(JSON.stringify(x)) <= 256 * 1024, 'array exceeds 256 KiB'); return x; };
      const str = x => { check(typeof x === 'string'); return x; };
      const num = x => { check(typeof x === 'number' && Number.isFinite(x)); return Math.round(x); };
      const object = x => { check(x !== null && typeof x === 'object' && !Array.isArray(x)); return x; };
      const limited = x => { str(x); check([...x].length <= 10000, 'string exceeds 10000 characters'); return x; };
      switch (name) {
        case 'Format': { const template = str(a[0]); let i = 1, result = ''; for (let j = 0; j < template.length; j++) { if (template[j] === '\\' && '{}'.includes(template[j + 1])) result += template[++j]; else if (template.slice(j, j + 2) === '{}') { check(i < a.length && (a[i] === null || typeof a[i] !== 'object')); result += String(a[i++]); j++; } else { check(!'{}'.includes(template[j]), 'unescaped brace'); result += template[j]; } } check(i === a.length); return result; }
        case 'StringToJson': return JSON.parse(str(a[0]));
        case 'JsonToString': return JSON.stringify(a[0]);
        case 'Array': return a;
        case 'ArrayPartition': { const arr = payloadArray(a[0]), size = num(a[1]); check(size > 0); const out = []; for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size)); return out; }
        case 'ArrayContains': return payloadArray(a[0]).some(x => isDeepStrictEqual(x, a[1]));
        case 'ArrayRange': { const [start, end, step] = a.map(num); check(step !== 0); const count = Math.max(0, Math.floor((end - start) / step) + 1); check(Number.isSafeInteger(count) && count <= 1000); return Array.from({ length: count }, (_, i) => start + i * step); }
        case 'ArrayGetItem': { const arr = array(a[0]), index = a[1]; check(Number.isInteger(index) && index >= 0 && index < arr.length); return arr[index]; }
        case 'ArrayLength': return array(a[0]).length;
        case 'ArrayUnique': return array(a[0]).filter((x, i, arr) => arr.findIndex(y => isDeepStrictEqual(x, y)) === i);
        case 'Base64Encode': return Buffer.from(limited(a[0]), 'utf8').toString('base64');
        case 'Base64Decode': { const data = limited(a[0]); check(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data), 'invalid base64'); return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(data, 'base64')); }
        case 'Hash': { const data = typeof a[0] === 'string' ? a[0] : JSON.stringify(a[0]); limited(data); check(['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512'].includes(a[1])); return createHash(a[1].replace('-', '').toLowerCase()).update(data).digest('hex'); }
        case 'JsonMerge': check(a[2] === false); return { ...object(a[0]), ...object(a[1]) };
        case 'MathRandom': { const start = num(a[0]), end = num(a[1]); check(Number.isSafeInteger(start) && Number.isSafeInteger(end) && start < end); let random = Math.random(); if (a.length === 3) { let seed = num(a[2]) | 0; seed = Math.imul(seed ^ seed >>> 16, 0x45d9f3b); seed = Math.imul(seed ^ seed >>> 16, 0x45d9f3b); random = ((seed ^ seed >>> 16) >>> 0) / 4294967296; } return start + Math.floor(random * (end - start)); }
        case 'MathAdd': { const [x, y] = a.map(num); check(x >= -2147483648 && x <= 2147483647 && y >= -2147483648 && y <= 2147483647); return x + y; }
        case 'StringSplit': { const [s, delimiters] = a.map(str); check(delimiters.length > 0); const chars = new Set(delimiters); const parts = []; let part = ''; for (const c of s) { if (chars.has(c)) { if (part) parts.push(part); part = ''; } else part += c; } if (part) parts.push(part); return parts; }
        case 'UUID': return randomUUID();
      }
    };
    return evaluate(tree);
  } catch (error) { if (error.name === 'States.IntrinsicFailure') throw error; return fail(error.message); }
}
