import { isIP } from 'node:net';

const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const scalar = x => x === null || ['string', 'number', 'boolean'].includes(typeof x) && (typeof x !== 'number' || Number.isFinite(x));
const fail = message => { throw new Error(`Invalid event pattern: ${message}`); };
function ipNumber(ip) {
  const version = isIP(ip);
  if (!version) return null;
  if (version === 4) return ip.split('.').reduce((a, b) => (a << 8n) | BigInt(b), 0n);
  let s = ip.toLowerCase();
  if (s.includes('.')) {
    const i = s.lastIndexOf(':');
    const v = ipNumber(s.slice(i + 1));
    s = s.slice(0, i + 1) + (v >> 16n).toString(16) + ':' + (v & 65535n).toString(16);
  }
  const [left, right] = s.split('::');
  const a = left ? left.split(':') : [], b = right ? right.split(':') : [];
  const parts = right === undefined ? a : [...a, ...Array(8 - a.length - b.length).fill('0'), ...b];
  return parts.reduce((n, p) => (n << 16n) | BigInt(`0x${p}`), 0n);
}
export function compilePattern(pattern) {
  if (!object(pattern) || !Object.keys(pattern).length) fail('expected nonempty object');
  const checks = Object.entries(pattern).map(([key, spec]) => {
    if (key === '$or') {
      if (!Array.isArray(spec) || spec.length < 2) fail('$or requires at least two patterns');
      const choices = spec.map(compilePattern);
      return event => choices.some(f => f(event));
    }
    if (key.startsWith('$')) fail(`unknown operator ${key}`);
    if (Array.isArray(spec)) {
      if (!spec.length) fail(`empty alternatives for ${key}`);
      const alternatives = spec.map(compileValue);
      return event => {
        const present = object(event) && Object.hasOwn(event, key);
        const v = present ? event[key] : undefined;
        return alternatives.some(f => f(v, present));
      };
    }
    if (!object(spec)) fail(`field ${key} must be an array or object`);
    const child = compilePattern(spec);
    return event => {
      const value = object(event) && Object.hasOwn(event, key) ? event[key] : undefined; // without the object, a field in it does not exist either
      return Array.isArray(value) ? value.some(child) : child(value);
    };
  });
  return event => checks.every(f => f(event));
}
function compileValue(spec) {
  if (scalar(spec)) return (v, present) => present && (Array.isArray(v) ? v.some(x => x === spec) : v === spec);
  if (!object(spec) || Object.keys(spec).length !== 1) fail('operator must have one key');
  const [op, arg] = Object.entries(spec)[0];
  if (op === 'exists') {
    if (typeof arg !== 'boolean') fail('exists requires boolean');
    return (_v, present) => present === arg;
  }
  let test;
  const stringArg = () => { if (typeof arg !== 'string') fail(`${op} requires string`); };
  switch (op) {
    case 'prefix': case 'suffix': case 'equals-ignore-case': {
      let value = arg, insensitive = false;
      if ((op === 'prefix' || op === 'suffix') && object(arg) && Object.keys(arg).length === 1 && typeof arg['equals-ignore-case'] === 'string') { value = arg['equals-ignore-case']; insensitive = true; }
      else stringArg();
      test = v => {
        if (typeof v !== 'string') return false;
        if (insensitive || op === 'equals-ignore-case') { v = v.toLowerCase(); value = value.toLowerCase(); }
        return op === 'prefix' ? v.startsWith(value) : op === 'suffix' ? v.endsWith(value) : v === value;
      }; break;
    }
    case 'anything-but': {
      let inner;
      if (Array.isArray(arg)) { if (!arg.length || !arg.every(scalar)) fail('anything-but requires values'); inner = v => arg.some(x => x === v); }
      else if (scalar(arg)) inner = v => v === arg;
      else if (object(arg) && Object.keys(arg).length === 1 && ['prefix','suffix','equals-ignore-case','wildcard'].includes(Object.keys(arg)[0])) { const f = compileValue(arg); inner = v => f(v, true); }
      else fail('invalid anything-but');
      test = v => scalar(v) && !inner(v); break;
    }
    case 'numeric': {
      if (!Array.isArray(arg) || ![2,4].includes(arg.length)) fail('invalid numeric comparison');
      const ops = { '=': (a,b) => a === b, '>': (a,b) => a > b, '>=': (a,b) => a >= b, '<': (a,b) => a < b, '<=': (a,b) => a <= b };
      for (let i = 0; i < arg.length; i += 2) if (!Object.hasOwn(ops,arg[i]) || typeof arg[i+1] !== 'number' || !Number.isFinite(arg[i+1])) fail('invalid numeric comparison');
      test = v => typeof v === 'number' && ops[arg[0]](v,arg[1]) && (arg.length === 2 || ops[arg[2]](v,arg[3])); break;
    }
    case 'cidr': {
      stringArg(); const match = /^([^/]+)\/(\d+)$/.exec(arg);
      const version = match && isIP(match[1]), bits = version === 4 ? 32 : 128, width = match && Number(match[2]);
      if (!version || width > bits) fail('invalid cidr');
      const shift = BigInt(bits - width), network = ipNumber(match[1]) >> shift;
      test = v => typeof v === 'string' && isIP(v) === version && (ipNumber(v) >> shift) === network; break;
    }
    case 'wildcard': {
      stringArg(); let source = '^';
      for (let i = 0; i < arg.length; i++) {
        const c = arg[i];
        if (c === '*') { if (arg[i-1] === '*') fail('consecutive wildcards'); source += '.*'; }
        else if (c === '\\') { const next = arg[++i]; if (next !== '*' && next !== '\\') fail('invalid wildcard escape'); source += next === '*' ? '\\*' : '\\\\'; }
        else source += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }
      const re = new RegExp(source + '$', 's'); test = v => typeof v === 'string' && re.test(v); break;
    }
    default: fail(`unknown operator ${op}`);
  }
  return (v, present) => present && (Array.isArray(v) ? v.some(test) : test(v));
}
export function matches(pattern, event) { return compilePattern(pattern)(event); }
