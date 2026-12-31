import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matches } from '../src/event-pattern.mjs';

// Each row is one matching and one nonmatching event.
const pairs = [
  [{x:['cat']},{x:'cat'},{x:'dog'}],
  [{x:[42]},{x:42},{x:'42'}],
  [{x:[true]},{x:true},{x:false}],
  [{x:[null]},{x:null},{}],
  [{x:['a','b']},{x:'b'},{x:'c'}],
  [{x:['a']},{x:['b','a']},{x:['b','c']}],
  [{x:{y:[1]}},{x:{y:1}},{x:{y:2}}],
  [{x:{y:[1]}},{x:[{y:1},{y:2}]},{x:[{y:2}]}],
  [{x:[{prefix:'abc'}]},{x:'abcdef'},{x:'zabc'}],
  [{x:[{suffix:'xyz'}]},{x:'abcxyz'},{x:'xyzabc'}],
  [{x:[{'equals-ignore-case':'Hello'}]},{x:'hELLo'},{x:'hell'}],
  [{x:[{prefix:{'equals-ignore-case':'ABC'}}]},{x:'abc123'},{x:'zabc'}],
  [{x:[{suffix:{'equals-ignore-case':'XYZ'}}]},{x:'abcxYz'},{x:'xyzabc'}],
  [{x:[{'anything-but':'a'}]},{x:'b'},{x:'a'}],
  [{x:[{'anything-but':['a','b']}]},{x:'c'},{x:'b'}],
  [{x:[{'anything-but':{prefix:'foo'}}]},{x:'bar'},{x:'foobar'}],
  [{x:[{'anything-but':{suffix:'foo'}}]},{x:'bar'},{x:'barfoo'}],
  [{x:[{numeric:['>',10]}]},{x:11},{x:10}],
  [{x:[{numeric:['>=',10,'<',20]}]},{x:10},{x:20}],
  [{x:[{numeric:['=',10]}]},{x:10},{x:'10'}],
  [{x:[{numeric:['<=',-1]}]},{x:-1},{x:0}],
  [{x:[{exists:true}]},{x:null},{}],
  [{x:[{exists:false}]},{},{x:null}],
  [{x:[{cidr:'192.168.0.0/16'}]},{x:'192.168.42.1'},{x:'192.169.0.1'}],
  [{x:[{cidr:'2001:db8::/32'}]},{x:'2001:db8::1'},{x:'2001:db9::1'}],
  [{x:[{wildcard:'dir/*.txt'}]},{x:'dir/a.txt'},{x:'dir/a.csv'}],
  [{x:[{wildcard:'a\\*b'}]},{x:'a*b'},{x:'axxb'}],
  [{$or:[{x:[1]},{y:[2]}]},{y:2},{y:3}],
  [{x:[1],$or:[{y:[2]},{z:[3]}]},{x:1,z:3},{x:0,z:3}],
  [{x:[{prefix:'a'},{suffix:'z'}]},{x:'ab'},{x:'bc'}],
  [{x:[{exists:false}]},{y:1},{x:[]}],
  [{x:[false]},{x:[true,false]},{x:[true]}],
  [{d:{x:[{exists:false}]}},{},{d:{x:1}}],
  [{d:{x:[{exists:true}]}},{d:{x:1}},{}],
];
for (const [pattern, yes, no] of pairs) {
  test(`matches ${JSON.stringify(pattern)} against ${JSON.stringify(yes)}`, () => assert.equal(matches(pattern, yes), true));
  test(`rejects ${JSON.stringify(pattern)} against ${JSON.stringify(no)}`, () => assert.equal(matches(pattern, no), false));
}
test('malformed patterns throw even when another field does not match', () => {
  for (const p of [ {}, {x:[]}, {x:[{bogus:1}]}, {x:[{prefix:1}]}, {x:[{numeric:['~',2]}]}, {x:[{exists:'yes'}]}, {x:[{cidr:'1.2.3.4/33'}]}, {x:[{wildcard:'**'}]}, {$or:[{x:[1]}]}, {a:[1],z:[{bad:1}]} ]) assert.throws(() => matches(p,{a:2}));
});
