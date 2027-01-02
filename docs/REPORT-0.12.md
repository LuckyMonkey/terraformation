# Terraformation 0.12: corner shop shelf summary

The corner-shop fixture adds ShelfSummary, an express machine that maps over shelves. An ItemSelector supplies each value and index to a Parallel state. Its two Pass branches format a label and add one to the index using States.Format and States.MathAdd; a ResultSelector combines the branch outputs and another wraps the Map output. The local integration test starts this fixture through the signed Step Functions endpoint and checks the ordered result and an empty list. The fixture uses no Lambda tasks.

The generated corner-shop REPORT.md, machines.json and stacks.json change for the new mapped ShelfSummary resource. No previously existing machine changes mapping status. NightlyReport remains not mapped because Store uses the DynamoDB service integration. The phase 1 and phase 2 goldens are unchanged.

The runner checks JSON data against 256 KiB, defaults to 1,000 transitions, caps history at 25,000 state entries and allows 32 levels of nested graphs. Inline Map runs at most 40 items concurrently, including when MaxConcurrency is zero or above 40. Parallel starts a worker for each branch; there is no separate Parallel branch concurrency cap. A failing branch cancels sibling transitions and requests, but an already running Lambda may continue. Intrinsic nesting is limited to ten calls. Task and machine timeouts are enforced; HeartbeatSeconds does not start a heartbeat timer for synchronous Lambda tasks.

Only the reference-path subset is supported, including array indexes and quoted names; filters, wildcards and slices are not mapped. Distributed Map, JSONata, activities, callbacks and service integrations other than Lambda are not mapped. The local endpoint and history have the limitations described in [REPORT-0.11](REPORT-0.11.md).

## Verification

The full suite was run on Node 22.23.2 with `node --test`. The exact output follows.

```text
TAP version 13
# Subtest: compares captured asset contents even when the asset name stays the same
ok 1 - compares captured asset contents even when the asset name stays the same
  ---
  duration_ms: 287.507607
  type: 'test'
  ...
# Subtest: reports categories, changes and settings keys in order without values
ok 2 - reports categories, changes and settings keys in order without values
  ---
  duration_ms: 26.596405
  type: 'test'
  ...
# Subtest: object key order does not change any comparison
ok 3 - object key order does not change any comparison
  ---
  duration_ms: 0.762882
  type: 'test'
  ...
# Subtest: matches {"x":["cat"]} against {"x":"cat"}
ok 4 - matches {"x":["cat"]} against {"x":"cat"}
  ---
  duration_ms: 29.00286
  type: 'test'
  ...
# Subtest: rejects {"x":["cat"]} against {"x":"dog"}
ok 5 - rejects {"x":["cat"]} against {"x":"dog"}
  ---
  duration_ms: 3.356537
  type: 'test'
  ...
# Subtest: matches {"x":[42]} against {"x":42}
ok 6 - matches {"x":[42]} against {"x":42}
  ---
  duration_ms: 0.326131
  type: 'test'
  ...
# Subtest: rejects {"x":[42]} against {"x":"42"}
ok 7 - rejects {"x":[42]} against {"x":"42"}
  ---
  duration_ms: 0.364362
  type: 'test'
  ...
# Subtest: matches {"x":[true]} against {"x":true}
ok 8 - matches {"x":[true]} against {"x":true}
  ---
  duration_ms: 0.731089
  type: 'test'
  ...
# Subtest: rejects {"x":[true]} against {"x":false}
ok 9 - rejects {"x":[true]} against {"x":false}
  ---
  duration_ms: 0.315033
  type: 'test'
  ...
# Subtest: matches {"x":[null]} against {"x":null}
ok 10 - matches {"x":[null]} against {"x":null}
  ---
  duration_ms: 2.229445
  type: 'test'
  ...
# Subtest: rejects {"x":[null]} against {}
ok 11 - rejects {"x":[null]} against {}
  ---
  duration_ms: 0.367224
  type: 'test'
  ...
# Subtest: matches {"x":["a","b"]} against {"x":"b"}
ok 12 - matches {"x":["a","b"]} against {"x":"b"}
  ---
  duration_ms: 1.197777
  type: 'test'
  ...
# Subtest: rejects {"x":["a","b"]} against {"x":"c"}
ok 13 - rejects {"x":["a","b"]} against {"x":"c"}
  ---
  duration_ms: 1.146932
  type: 'test'
  ...
# Subtest: matches {"x":["a"]} against {"x":["b","a"]}
ok 14 - matches {"x":["a"]} against {"x":["b","a"]}
  ---
  duration_ms: 0.545389
  type: 'test'
  ...
# Subtest: rejects {"x":["a"]} against {"x":["b","c"]}
ok 15 - rejects {"x":["a"]} against {"x":["b","c"]}
  ---
  duration_ms: 0.281582
  type: 'test'
  ...
# Subtest: matches {"x":{"y":[1]}} against {"x":{"y":1}}
ok 16 - matches {"x":{"y":[1]}} against {"x":{"y":1}}
  ---
  duration_ms: 0.36318
  type: 'test'
  ...
# Subtest: rejects {"x":{"y":[1]}} against {"x":{"y":2}}
ok 17 - rejects {"x":{"y":[1]}} against {"x":{"y":2}}
  ---
  duration_ms: 0.277744
  type: 'test'
  ...
# Subtest: matches {"x":{"y":[1]}} against {"x":[{"y":1},{"y":2}]}
ok 18 - matches {"x":{"y":[1]}} against {"x":[{"y":1},{"y":2}]}
  ---
  duration_ms: 0.917788
  type: 'test'
  ...
# Subtest: rejects {"x":{"y":[1]}} against {"x":[{"y":2}]}
ok 19 - rejects {"x":{"y":[1]}} against {"x":[{"y":2}]}
  ---
  duration_ms: 0.329766
  type: 'test'
  ...
# Subtest: matches {"x":[{"prefix":"abc"}]} against {"x":"abcdef"}
ok 20 - matches {"x":[{"prefix":"abc"}]} against {"x":"abcdef"}
  ---
  duration_ms: 0.515034
  type: 'test'
  ...
# Subtest: rejects {"x":[{"prefix":"abc"}]} against {"x":"zabc"}
ok 21 - rejects {"x":[{"prefix":"abc"}]} against {"x":"zabc"}
  ---
  duration_ms: 0.252111
  type: 'test'
  ...
# Subtest: matches {"x":[{"suffix":"xyz"}]} against {"x":"abcxyz"}
ok 22 - matches {"x":[{"suffix":"xyz"}]} against {"x":"abcxyz"}
  ---
  duration_ms: 0.241348
  type: 'test'
  ...
# Subtest: rejects {"x":[{"suffix":"xyz"}]} against {"x":"xyzabc"}
ok 23 - rejects {"x":[{"suffix":"xyz"}]} against {"x":"xyzabc"}
  ---
  duration_ms: 0.225203
  type: 'test'
  ...
# Subtest: matches {"x":[{"equals-ignore-case":"Hello"}]} against {"x":"hELLo"}
ok 24 - matches {"x":[{"equals-ignore-case":"Hello"}]} against {"x":"hELLo"}
  ---
  duration_ms: 0.217792
  type: 'test'
  ...
# Subtest: rejects {"x":[{"equals-ignore-case":"Hello"}]} against {"x":"hell"}
ok 25 - rejects {"x":[{"equals-ignore-case":"Hello"}]} against {"x":"hell"}
  ---
  duration_ms: 0.223558
  type: 'test'
  ...
# Subtest: matches {"x":[{"prefix":{"equals-ignore-case":"ABC"}}]} against {"x":"abc123"}
ok 26 - matches {"x":[{"prefix":{"equals-ignore-case":"ABC"}}]} against {"x":"abc123"}
  ---
  duration_ms: 0.210628
  type: 'test'
  ...
# Subtest: rejects {"x":[{"prefix":{"equals-ignore-case":"ABC"}}]} against {"x":"zabc"}
ok 27 - rejects {"x":[{"prefix":{"equals-ignore-case":"ABC"}}]} against {"x":"zabc"}
  ---
  duration_ms: 0.580672
  type: 'test'
  ...
# Subtest: matches {"x":[{"suffix":{"equals-ignore-case":"XYZ"}}]} against {"x":"abcxYz"}
ok 28 - matches {"x":[{"suffix":{"equals-ignore-case":"XYZ"}}]} against {"x":"abcxYz"}
  ---
  duration_ms: 5.592174
  type: 'test'
  ...
# Subtest: rejects {"x":[{"suffix":{"equals-ignore-case":"XYZ"}}]} against {"x":"xyzabc"}
ok 29 - rejects {"x":[{"suffix":{"equals-ignore-case":"XYZ"}}]} against {"x":"xyzabc"}
  ---
  duration_ms: 0.302565
  type: 'test'
  ...
# Subtest: matches {"x":[{"anything-but":"a"}]} against {"x":"b"}
ok 30 - matches {"x":[{"anything-but":"a"}]} against {"x":"b"}
  ---
  duration_ms: 0.389972
  type: 'test'
  ...
# Subtest: rejects {"x":[{"anything-but":"a"}]} against {"x":"a"}
ok 31 - rejects {"x":[{"anything-but":"a"}]} against {"x":"a"}
  ---
  duration_ms: 0.232192
  type: 'test'
  ...
# Subtest: matches {"x":[{"anything-but":["a","b"]}]} against {"x":"c"}
ok 32 - matches {"x":[{"anything-but":["a","b"]}]} against {"x":"c"}
  ---
  duration_ms: 0.447264
  type: 'test'
  ...
# Subtest: rejects {"x":[{"anything-but":["a","b"]}]} against {"x":"b"}
ok 33 - rejects {"x":[{"anything-but":["a","b"]}]} against {"x":"b"}
  ---
  duration_ms: 0.246039
  type: 'test'
  ...
# Subtest: matches {"x":[{"anything-but":{"prefix":"foo"}}]} against {"x":"bar"}
ok 34 - matches {"x":[{"anything-but":{"prefix":"foo"}}]} against {"x":"bar"}
  ---
  duration_ms: 0.297885
  type: 'test'
  ...
# Subtest: rejects {"x":[{"anything-but":{"prefix":"foo"}}]} against {"x":"foobar"}
ok 35 - rejects {"x":[{"anything-but":{"prefix":"foo"}}]} against {"x":"foobar"}
  ---
  duration_ms: 0.223507
  type: 'test'
  ...
# Subtest: matches {"x":[{"anything-but":{"suffix":"foo"}}]} against {"x":"bar"}
ok 36 - matches {"x":[{"anything-but":{"suffix":"foo"}}]} against {"x":"bar"}
  ---
  duration_ms: 0.224372
  type: 'test'
  ...
# Subtest: rejects {"x":[{"anything-but":{"suffix":"foo"}}]} against {"x":"barfoo"}
ok 37 - rejects {"x":[{"anything-but":{"suffix":"foo"}}]} against {"x":"barfoo"}
  ---
  duration_ms: 0.215333
  type: 'test'
  ...
# Subtest: matches {"x":[{"numeric":[">",10]}]} against {"x":11}
ok 38 - matches {"x":[{"numeric":[">",10]}]} against {"x":11}
  ---
  duration_ms: 10.323203
  type: 'test'
  ...
# Subtest: rejects {"x":[{"numeric":[">",10]}]} against {"x":10}
ok 39 - rejects {"x":[{"numeric":[">",10]}]} against {"x":10}
  ---
  duration_ms: 0.310471
  type: 'test'
  ...
# Subtest: matches {"x":[{"numeric":[">=",10,"<",20]}]} against {"x":10}
ok 40 - matches {"x":[{"numeric":[">=",10,"<",20]}]} against {"x":10}
  ---
  duration_ms: 0.335698
  type: 'test'
  ...
# Subtest: rejects {"x":[{"numeric":[">=",10,"<",20]}]} against {"x":20}
ok 41 - rejects {"x":[{"numeric":[">=",10,"<",20]}]} against {"x":20}
  ---
  duration_ms: 0.251202
  type: 'test'
  ...
# Subtest: matches {"x":[{"numeric":["=",10]}]} against {"x":10}
ok 42 - matches {"x":[{"numeric":["=",10]}]} against {"x":10}
  ---
  duration_ms: 0.301141
  type: 'test'
  ...
# Subtest: rejects {"x":[{"numeric":["=",10]}]} against {"x":"10"}
ok 43 - rejects {"x":[{"numeric":["=",10]}]} against {"x":"10"}
  ---
  duration_ms: 0.233236
  type: 'test'
  ...
# Subtest: matches {"x":[{"numeric":["<=",-1]}]} against {"x":-1}
ok 44 - matches {"x":[{"numeric":["<=",-1]}]} against {"x":-1}
  ---
  duration_ms: 0.744289
  type: 'test'
  ...
# Subtest: rejects {"x":[{"numeric":["<=",-1]}]} against {"x":0}
ok 45 - rejects {"x":[{"numeric":["<=",-1]}]} against {"x":0}
  ---
  duration_ms: 4.541317
  type: 'test'
  ...
# Subtest: matches {"x":[{"exists":true}]} against {"x":null}
ok 46 - matches {"x":[{"exists":true}]} against {"x":null}
  ---
  duration_ms: 0.443552
  type: 'test'
  ...
# Subtest: rejects {"x":[{"exists":true}]} against {}
ok 47 - rejects {"x":[{"exists":true}]} against {}
  ---
  duration_ms: 0.284262
  type: 'test'
  ...
# Subtest: matches {"x":[{"exists":false}]} against {}
ok 48 - matches {"x":[{"exists":false}]} against {}
  ---
  duration_ms: 0.337857
  type: 'test'
  ...
# Subtest: rejects {"x":[{"exists":false}]} against {"x":null}
ok 49 - rejects {"x":[{"exists":false}]} against {"x":null}
  ---
  duration_ms: 0.360544
  type: 'test'
  ...
# Subtest: matches {"x":[{"cidr":"192.168.0.0/16"}]} against {"x":"192.168.42.1"}
ok 50 - matches {"x":[{"cidr":"192.168.0.0/16"}]} against {"x":"192.168.42.1"}
  ---
  duration_ms: 1.548373
  type: 'test'
  ...
# Subtest: rejects {"x":[{"cidr":"192.168.0.0/16"}]} against {"x":"192.169.0.1"}
ok 51 - rejects {"x":[{"cidr":"192.168.0.0/16"}]} against {"x":"192.169.0.1"}
  ---
  duration_ms: 0.401885
  type: 'test'
  ...
# Subtest: matches {"x":[{"cidr":"2001:db8::/32"}]} against {"x":"2001:db8::1"}
ok 52 - matches {"x":[{"cidr":"2001:db8::/32"}]} against {"x":"2001:db8::1"}
  ---
  duration_ms: 14.37113
  type: 'test'
  ...
# Subtest: rejects {"x":[{"cidr":"2001:db8::/32"}]} against {"x":"2001:db9::1"}
ok 53 - rejects {"x":[{"cidr":"2001:db8::/32"}]} against {"x":"2001:db9::1"}
  ---
  duration_ms: 0.408253
  type: 'test'
  ...
# Subtest: matches {"x":[{"wildcard":"dir/*.txt"}]} against {"x":"dir/a.txt"}
ok 54 - matches {"x":[{"wildcard":"dir/*.txt"}]} against {"x":"dir/a.txt"}
  ---
  duration_ms: 0.614441
  type: 'test'
  ...
# Subtest: rejects {"x":[{"wildcard":"dir/*.txt"}]} against {"x":"dir/a.csv"}
ok 55 - rejects {"x":[{"wildcard":"dir/*.txt"}]} against {"x":"dir/a.csv"}
  ---
  duration_ms: 0.28521
  type: 'test'
  ...
# Subtest: matches {"x":[{"wildcard":"a\\\\*b"}]} against {"x":"a*b"}
ok 56 - matches {"x":[{"wildcard":"a\\\\*b"}]} against {"x":"a*b"}
  ---
  duration_ms: 0.249727
  type: 'test'
  ...
# Subtest: rejects {"x":[{"wildcard":"a\\\\*b"}]} against {"x":"axxb"}
ok 57 - rejects {"x":[{"wildcard":"a\\\\*b"}]} against {"x":"axxb"}
  ---
  duration_ms: 0.24879
  type: 'test'
  ...
# Subtest: matches {"$or":[{"x":[1]},{"y":[2]}]} against {"y":2}
ok 58 - matches {"$or":[{"x":[1]},{"y":[2]}]} against {"y":2}
  ---
  duration_ms: 0.281927
  type: 'test'
  ...
# Subtest: rejects {"$or":[{"x":[1]},{"y":[2]}]} against {"y":3}
ok 59 - rejects {"$or":[{"x":[1]},{"y":[2]}]} against {"y":3}
  ---
  duration_ms: 0.182284
  type: 'test'
  ...
# Subtest: matches {"x":[1],"$or":[{"y":[2]},{"z":[3]}]} against {"x":1,"z":3}
ok 60 - matches {"x":[1],"$or":[{"y":[2]},{"z":[3]}]} against {"x":1,"z":3}
  ---
  duration_ms: 0.179828
  type: 'test'
  ...
# Subtest: rejects {"x":[1],"$or":[{"y":[2]},{"z":[3]}]} against {"x":0,"z":3}
ok 61 - rejects {"x":[1],"$or":[{"y":[2]},{"z":[3]}]} against {"x":0,"z":3}
  ---
  duration_ms: 0.178014
  type: 'test'
  ...
# Subtest: matches {"x":[{"prefix":"a"},{"suffix":"z"}]} against {"x":"ab"}
ok 62 - matches {"x":[{"prefix":"a"},{"suffix":"z"}]} against {"x":"ab"}
  ---
  duration_ms: 0.174471
  type: 'test'
  ...
# Subtest: rejects {"x":[{"prefix":"a"},{"suffix":"z"}]} against {"x":"bc"}
ok 63 - rejects {"x":[{"prefix":"a"},{"suffix":"z"}]} against {"x":"bc"}
  ---
  duration_ms: 0.169938
  type: 'test'
  ...
# Subtest: matches {"x":[{"exists":false}]} against {"y":1}
ok 64 - matches {"x":[{"exists":false}]} against {"y":1}
  ---
  duration_ms: 0.175277
  type: 'test'
  ...
# Subtest: rejects {"x":[{"exists":false}]} against {"x":[]}
ok 65 - rejects {"x":[{"exists":false}]} against {"x":[]}
  ---
  duration_ms: 0.168199
  type: 'test'
  ...
# Subtest: matches {"x":[false]} against {"x":[true,false]}
ok 66 - matches {"x":[false]} against {"x":[true,false]}
  ---
  duration_ms: 0.16598
  type: 'test'
  ...
# Subtest: rejects {"x":[false]} against {"x":[true]}
ok 67 - rejects {"x":[false]} against {"x":[true]}
  ---
  duration_ms: 0.16649
  type: 'test'
  ...
# Subtest: matches {"d":{"x":[{"exists":false}]}} against {}
ok 68 - matches {"d":{"x":[{"exists":false}]}} against {}
  ---
  duration_ms: 0.759171
  type: 'test'
  ...
# Subtest: rejects {"d":{"x":[{"exists":false}]}} against {"d":{"x":1}}
ok 69 - rejects {"d":{"x":[{"exists":false}]}} against {"d":{"x":1}}
  ---
  duration_ms: 0.219354
  type: 'test'
  ...
# Subtest: matches {"d":{"x":[{"exists":true}]}} against {"d":{"x":1}}
ok 70 - matches {"d":{"x":[{"exists":true}]}} against {"d":{"x":1}}
  ---
  duration_ms: 0.230947
  type: 'test'
  ...
# Subtest: rejects {"d":{"x":[{"exists":true}]}} against {}
ok 71 - rejects {"d":{"x":[{"exists":true}]}} against {}
  ---
  duration_ms: 0.232329
  type: 'test'
  ...
# Subtest: malformed patterns throw even when another field does not match
ok 72 - malformed patterns throw even when another field does not match
  ---
  duration_ms: 1.24193
  type: 'test'
  ...
# Subtest: an address that is not a URL is refused, and the gateway lives on
ok 73 - an address that is not a URL is refused, and the gateway lives on
  ---
  duration_ms: 121.299133
  type: 'test'
  ...
# Subtest: a message cannot choose $connect or $disconnect
ok 74 - a message cannot choose $connect or $disconnect
  ---
  duration_ms: 83.082302
  type: 'test'
  ...
# Subtest: functions get the API's own host name, and who signed in, with every event
ok 75 - functions get the API's own host name, and who signed in, with every event
  ---
  duration_ms: 73.603286
  type: 'test'
  ...
# Subtest: a policy with a part we do not understand is a refusal
ok 76 - a policy with a part we do not understand is a refusal
  ---
  duration_ms: 72.950511
  type: 'test'
  ...
# Subtest: endless empty fragments end the connection
ok 77 - endless empty fragments end the connection
  ---
  duration_ms: 126.27654
  type: 'test'
  ...
# Subtest: a client that ignores the close frame is cut off
ok 78 - a client that ignores the close frame is cut off
  ---
  duration_ms: 533.302748
  type: 'test'
  ...
# Subtest: a client that leaves while $connect runs still gets its $disconnect
ok 79 - a client that leaves while $connect runs still gets its $disconnect
  ---
  duration_ms: 168.354896
  type: 'test'
  ...
# Subtest: States.Format('Your name is {}, year {}', $.name, 2020)
ok 80 - States.Format('Your name is {}, year {}', $.name, 2020)
  ---
  duration_ms: 24.534545
  type: 'test'
  ...
# Subtest: States.Format('Hello {}', 'world')
ok 81 - States.Format('Hello {}', 'world')
  ---
  duration_ms: 0.692667
  type: 'test'
  ...
# Subtest: States.Format('constant')
ok 82 - States.Format('constant')
  ---
  duration_ms: 0.471909
  type: 'test'
  ...
# Subtest: States.StringToJson($.escaped)
ok 83 - States.StringToJson($.escaped)
  ---
  duration_ms: 1.857871
  type: 'test'
  ...
# Subtest: States.StringToJson('null')
ok 84 - States.StringToJson('null')
  ---
  duration_ms: 0.683889
  type: 'test'
  ...
# Subtest: States.StringToJson('42')
ok 85 - States.StringToJson('42')
  ---
  duration_ms: 0.428065
  type: 'test'
  ...
# Subtest: States.JsonToString($.someJson)
ok 86 - States.JsonToString($.someJson)
  ---
  duration_ms: 8.811769
  type: 'test'
  ...
# Subtest: States.JsonToString($.inputArray)
ok 87 - States.JsonToString($.inputArray)
  ---
  duration_ms: 0.501731
  type: 'test'
  ...
# Subtest: States.JsonToString($.name)
ok 88 - States.JsonToString($.name)
  ---
  duration_ms: 1.287647
  type: 'test'
  ...
# Subtest: States.Array('Foo', 2020, $.someJson, null)
ok 89 - States.Array('Foo', 2020, $.someJson, null)
  ---
  duration_ms: 5.760435
  type: 'test'
  ...
# Subtest: States.Array()
ok 90 - States.Array()
  ---
  duration_ms: 0.58762
  type: 'test'
  ...
# Subtest: States.Array($.index)
ok 91 - States.Array($.index)
  ---
  duration_ms: 0.432217
  type: 'test'
  ...
# Subtest: States.ArrayPartition($.inputArray, 4)
ok 92 - States.ArrayPartition($.inputArray, 4)
  ---
  duration_ms: 0.81358
  type: 'test'
  ...
# Subtest: States.ArrayPartition(States.Array(), 2)
ok 93 - States.ArrayPartition(States.Array(), 2)
  ---
  duration_ms: 0.325639
  type: 'test'
  ...
# Subtest: States.ArrayPartition(States.Array(1, 2, 3), 2)
ok 94 - States.ArrayPartition(States.Array(1, 2, 3), 2)
  ---
  duration_ms: 3.365277
  type: 'test'
  ...
# Subtest: States.ArrayContains($.inputArray, $.lookingFor)
ok 95 - States.ArrayContains($.inputArray, $.lookingFor)
  ---
  duration_ms: 0.492202
  type: 'test'
  ...
# Subtest: States.ArrayContains($.inputArray, 10)
ok 96 - States.ArrayContains($.inputArray, 10)
  ---
  duration_ms: 0.351237
  type: 'test'
  ...
# Subtest: States.ArrayContains(States.Array('a', 'b'), 'a')
ok 97 - States.ArrayContains(States.Array('a', 'b'), 'a')
  ---
  duration_ms: 0.380078
  type: 'test'
  ...
# Subtest: States.ArrayRange(1, 9, 2)
ok 98 - States.ArrayRange(1, 9, 2)
  ---
  duration_ms: 0.49909
  type: 'test'
  ...
# Subtest: States.ArrayRange(3, 1, -1)
ok 99 - States.ArrayRange(3, 1, -1)
  ---
  duration_ms: 0.374599
  type: 'test'
  ...
# Subtest: States.ArrayRange(1, 1, 1)
ok 100 - States.ArrayRange(1, 1, 1)
  ---
  duration_ms: 0.316802
  type: 'test'
  ...
# Subtest: States.ArrayGetItem($.inputArray, $.index)
ok 101 - States.ArrayGetItem($.inputArray, $.index)
  ---
  duration_ms: 0.31174
  type: 'test'
  ...
# Subtest: States.ArrayGetItem($.inputArray, 0)
ok 102 - States.ArrayGetItem($.inputArray, 0)
  ---
  duration_ms: 0.276402
  type: 'test'
  ...
# Subtest: States.ArrayGetItem(States.Array('a'), 0)
ok 103 - States.ArrayGetItem(States.Array('a'), 0)
  ---
  duration_ms: 0.313674
  type: 'test'
  ...
# Subtest: States.ArrayLength($.inputArray)
ok 104 - States.ArrayLength($.inputArray)
  ---
  duration_ms: 0.267006
  type: 'test'
  ...
# Subtest: States.ArrayLength(States.Array())
ok 105 - States.ArrayLength(States.Array())
  ---
  duration_ms: 0.35392
  type: 'test'
  ...
# Subtest: States.ArrayLength(States.Array(1, 2))
ok 106 - States.ArrayLength(States.Array(1, 2))
  ---
  duration_ms: 0.294079
  type: 'test'
  ...
# Subtest: States.ArrayUnique(States.Array(1,2,3,3,4))
ok 107 - States.ArrayUnique(States.Array(1,2,3,3,4))
  ---
  duration_ms: 0.463811
  type: 'test'
  ...
# Subtest: States.ArrayUnique(States.Array())
ok 108 - States.ArrayUnique(States.Array())
  ---
  duration_ms: 0.273715
  type: 'test'
  ...
# Subtest: States.ArrayUnique(States.Array($.someJson, $.someJson))
ok 109 - States.ArrayUnique(States.Array($.someJson, $.someJson))
  ---
  duration_ms: 0.326928
  type: 'test'
  ...
# Subtest: States.Base64Encode($.data)
ok 110 - States.Base64Encode($.data)
  ---
  duration_ms: 0.409388
  type: 'test'
  ...
# Subtest: States.Base64Encode('')
ok 111 - States.Base64Encode('')
  ---
  duration_ms: 0.25901
  type: 'test'
  ...
# Subtest: States.Base64Encode('a')
ok 112 - States.Base64Encode('a')
  ---
  duration_ms: 0.292254
  type: 'test'
  ...
# Subtest: States.Base64Decode($.base64)
ok 113 - States.Base64Decode($.base64)
  ---
  duration_ms: 10.08337
  type: 'test'
  ...
# Subtest: States.Base64Decode('')
ok 114 - States.Base64Decode('')
  ---
  duration_ms: 0.694347
  type: 'test'
  ...
# Subtest: States.Base64Decode('YQ==')
ok 115 - States.Base64Decode('YQ==')
  ---
  duration_ms: 0.353411
  type: 'test'
  ...
# Subtest: States.Hash('input data', 'SHA-1')
ok 116 - States.Hash('input data', 'SHA-1')
  ---
  duration_ms: 1.285459
  type: 'test'
  ...
# Subtest: States.Hash('', 'MD5')
ok 117 - States.Hash('', 'MD5')
  ---
  duration_ms: 1.593651
  type: 'test'
  ...
# Subtest: States.Hash('abc', 'SHA-256')
ok 118 - States.Hash('abc', 'SHA-256')
  ---
  duration_ms: 0.393986
  type: 'test'
  ...
# Subtest: States.JsonMerge($.json1, $.json2, false)
ok 119 - States.JsonMerge($.json1, $.json2, false)
  ---
  duration_ms: 0.476413
  type: 'test'
  ...
# Subtest: States.JsonMerge($.json2, $.json1, false)
ok 120 - States.JsonMerge($.json2, $.json1, false)
  ---
  duration_ms: 0.291989
  type: 'test'
  ...
# Subtest: States.JsonMerge($.someJson, $.someJson, false)
ok 121 - States.JsonMerge($.someJson, $.someJson, false)
  ---
  duration_ms: 0.271121
  type: 'test'
  ...
# Subtest: States.MathRandom(1, 2)
ok 122 - States.MathRandom(1, 2)
  ---
  duration_ms: 0.28308
  type: 'test'
  ...
# Subtest: States.MathRandom(-1, 0)
ok 123 - States.MathRandom(-1, 0)
  ---
  duration_ms: 0.270914
  type: 'test'
  ...
# Subtest: States.MathRandom(5, 6, 42)
ok 124 - States.MathRandom(5, 6, 42)
  ---
  duration_ms: 4.500235
  type: 'test'
  ...
# Subtest: States.MathAdd(111, -1)
ok 125 - States.MathAdd(111, -1)
  ---
  duration_ms: 0.332117
  type: 'test'
  ...
# Subtest: States.MathAdd(1, 2)
ok 126 - States.MathAdd(1, 2)
  ---
  duration_ms: 0.283865
  type: 'test'
  ...
# Subtest: States.MathAdd(-4, 3)
ok 127 - States.MathAdd(-4, 3)
  ---
  duration_ms: 0.268988
  type: 'test'
  ...
# Subtest: States.StringSplit($.text, $.splitter)
ok 128 - States.StringSplit($.text, $.splitter)
  ---
  duration_ms: 0.372231
  type: 'test'
  ...
# Subtest: States.StringSplit('1,2,3,4,5', ',')
ok 129 - States.StringSplit('1,2,3,4,5', ',')
  ---
  duration_ms: 1.387339
  type: 'test'
  ...
# Subtest: States.StringSplit('one', ',')
ok 130 - States.StringSplit('one', ',')
  ---
  duration_ms: 0.331323
  type: 'test'
  ...
# Subtest: States.UUID()
ok 131 - States.UUID()
  ---
  duration_ms: 1.392417
  type: 'test'
  ...
# Subtest: States.UUID()
ok 132 - States.UUID()
  ---
  duration_ms: 0.351583
  type: 'test'
  ...
# Subtest: States.UUID()
ok 133 - States.UUID()
  ---
  duration_ms: 0.336995
  type: 'test'
  ...
# Subtest: parser handles escaping, paths, context, nesting and deterministic seeds
ok 134 - parser handles escaping, paths, context, nesting and deterministic seeds
  ---
  duration_ms: 1.090793
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Format('{}')
ok 135 - intrinsic failure: States.Format('{}')
  ---
  duration_ms: 6.956912
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Format('{}', $.someJson)
ok 136 - intrinsic failure: States.Format('{}', $.someJson)
  ---
  duration_ms: 0.411389
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Format('{', 1)
ok 137 - intrinsic failure: States.Format('{', 1)
  ---
  duration_ms: 0.402032
  type: 'test'
  ...
# Subtest: intrinsic failure: States.StringToJson('bad')
ok 138 - intrinsic failure: States.StringToJson('bad')
  ---
  duration_ms: 4.545277
  type: 'test'
  ...
# Subtest: intrinsic failure: States.StringToJson(1)
ok 139 - intrinsic failure: States.StringToJson(1)
  ---
  duration_ms: 0.440789
  type: 'test'
  ...
# Subtest: intrinsic failure: States.JsonToString()
ok 140 - intrinsic failure: States.JsonToString()
  ---
  duration_ms: 0.329808
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayPartition(1, 2)
ok 141 - intrinsic failure: States.ArrayPartition(1, 2)
  ---
  duration_ms: 0.376735
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayPartition($.inputArray, 0)
ok 142 - intrinsic failure: States.ArrayPartition($.inputArray, 0)
  ---
  duration_ms: 0.386679
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayContains(1, 2)
ok 143 - intrinsic failure: States.ArrayContains(1, 2)
  ---
  duration_ms: 0.543139
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayRange(1, 5, 0)
ok 144 - intrinsic failure: States.ArrayRange(1, 5, 0)
  ---
  duration_ms: 0.394468
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayRange(1, 1001, 1)
ok 145 - intrinsic failure: States.ArrayRange(1, 1001, 1)
  ---
  duration_ms: 5.207311
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayRange(1, 3, null)
ok 146 - intrinsic failure: States.ArrayRange(1, 3, null)
  ---
  duration_ms: 0.513855
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayGetItem($.inputArray, 100)
ok 147 - intrinsic failure: States.ArrayGetItem($.inputArray, 100)
  ---
  duration_ms: 0.598621
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayLength(1)
ok 148 - intrinsic failure: States.ArrayLength(1)
  ---
  duration_ms: 0.427023
  type: 'test'
  ...
# Subtest: intrinsic failure: States.ArrayUnique(1)
ok 149 - intrinsic failure: States.ArrayUnique(1)
  ---
  duration_ms: 0.330906
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Base64Encode($.long)
ok 150 - intrinsic failure: States.Base64Encode($.long)
  ---
  duration_ms: 0.570443
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Base64Decode($.long)
ok 151 - intrinsic failure: States.Base64Decode($.long)
  ---
  duration_ms: 10.027892
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Base64Decode('!')
ok 152 - intrinsic failure: States.Base64Decode('!')
  ---
  duration_ms: 0.429375
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Hash($.long, 'SHA-1')
ok 153 - intrinsic failure: States.Hash($.long, 'SHA-1')
  ---
  duration_ms: 11.751891
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Hash('x', 'SHA-3')
ok 154 - intrinsic failure: States.Hash('x', 'SHA-3')
  ---
  duration_ms: 0.363274
  type: 'test'
  ...
# Subtest: intrinsic failure: States.JsonMerge($.json1, $.json2, true)
ok 155 - intrinsic failure: States.JsonMerge($.json1, $.json2, true)
  ---
  duration_ms: 0.327567
  type: 'test'
  ...
# Subtest: intrinsic failure: States.JsonMerge(1, $.json2, false)
ok 156 - intrinsic failure: States.JsonMerge(1, $.json2, false)
  ---
  duration_ms: 0.37646
  type: 'test'
  ...
# Subtest: intrinsic failure: States.MathRandom(3, 3)
ok 157 - intrinsic failure: States.MathRandom(3, 3)
  ---
  duration_ms: 0.336842
  type: 'test'
  ...
# Subtest: intrinsic failure: States.MathRandom(1, null)
ok 158 - intrinsic failure: States.MathRandom(1, null)
  ---
  duration_ms: 12.583957
  type: 'test'
  ...
# Subtest: intrinsic failure: States.MathAdd(2147483648, 1)
ok 159 - intrinsic failure: States.MathAdd(2147483648, 1)
  ---
  duration_ms: 0.432236
  type: 'test'
  ...
# Subtest: intrinsic failure: States.MathAdd(null, 1)
ok 160 - intrinsic failure: States.MathAdd(null, 1)
  ---
  duration_ms: 0.300019
  type: 'test'
  ...
# Subtest: intrinsic failure: States.StringSplit('a', '')
ok 161 - intrinsic failure: States.StringSplit('a', '')
  ---
  duration_ms: 0.310851
  type: 'test'
  ...
# Subtest: intrinsic failure: States.UUID(1)
ok 162 - intrinsic failure: States.UUID(1)
  ---
  duration_ms: 0.268259
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Unknown()
ok 163 - intrinsic failure: States.Unknown()
  ---
  duration_ms: 0.269266
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Array($.missing)
ok 164 - intrinsic failure: States.Array($.missing)
  ---
  duration_ms: 0.280311
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Array($.inputArray[*])
ok 165 - intrinsic failure: States.Array($.inputArray[*])
  ---
  duration_ms: 0.389605
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Array('open\\
ok 166 - intrinsic failure: States.Array('open\\
  ---
  duration_ms: 0.272256
  type: 'test'
  ...
# Subtest: intrinsic failure: States.Array(1,)
ok 167 - intrinsic failure: States.Array(1,)
  ---
  duration_ms: 0.280512
  type: 'test'
  ...
# Subtest: nesting beyond ten is rejected
ok 168 - nesting beyond ten is rejected
  ---
  duration_ms: 2.76459
  type: 'test'
  ...
# Subtest: array input size limit applies to partition and contains
ok 169 - array input size limit applies to partition and contains
  ---
  duration_ms: 9.038341
  type: 'test'
  ...
# Subtest: mapper and runner support intrinsics in Parameters and Map ItemSelector
ok 170 - mapper and runner support intrinsics in Parameters and Map ItemSelector
  ---
  duration_ms: 19.109003
  type: 'test'
  ...
# Subtest: runner reports intrinsic failures
ok 171 - runner reports intrinsic failures
  ---
  duration_ms: 1.120955
  type: 'test'
  ...
# Subtest: legacy Map Parameters use item context and failures can be caught by Map
ok 172 - legacy Map Parameters use item context and failures can be caught by Map
  ---
  duration_ms: 2.951025
  type: 'test'
  ...
# Subtest: sign up, confirm and sign in: the triggers in order, with the events of AWS and without the password
ok 173 - sign up, confirm and sign in: the triggers in order, with the events of AWS and without the password
  ---
  duration_ms: 2355.251963
  type: 'test'
  ...
# Subtest: autoConfirmUser confirms at once and goes on to PostConfirmation; two sign-ups at once stay apart
ok 174 - autoConfirmUser confirms at once and goes on to PostConfirmation; two sign-ups at once stay apart
  ---
  duration_ms: 1516.628953
  type: 'test'
  ...
# Subtest: a trigger that refuses, crashes or does not answer stops the call, and nothing is passed on
ok 175 - a trigger that refuses, crashes or does not answer stops the call, and nothing is passed on
  ---
  duration_ms: 6663.415573
  type: 'test'
  ...
# Subtest: what has no trigger is passed on unchanged; signatures and sizes are checked
ok 176 - what has no trigger is passed on unchanged; signatures and sizes are checked
  ---
  duration_ms: 1112.701417
  type: 'test'
  ...
# Subtest: users of the config count as signed up, once; a refusal stops the start and is tried again
ok 177 - users of the config count as signed up, once; a refusal stops the start and is tried again
  ---
  duration_ms: 1279.276455
  type: 'test'
  ...
# Subtest: without triggers there is no endpoint; --watch keeps its address and does not sign users up again
ok 178 - without triggers there is no endpoint; --watch keeps its address and does not sign users up again
  ---
  duration_ms: 1153.554657
  type: 'test'
  ...
# Subtest: PreTokenGeneration version 1 changes the ID token, and only the groups of the access token; both are accepted
ok 179 - PreTokenGeneration version 1 changes the ID token, and only the groups of the access token; both are accepted
  ---
  duration_ms: 942.638448
  type: 'test'
  ...
# Subtest: GetTokensFromRefreshToken works on a stand-in that does not have it, with a refresh token when the client rotates them
ok 180 - GetTokensFromRefreshToken works on a stand-in that does not have it, with a refresh token when the client rotates them
  ---
  duration_ms: 934.195658
  type: 'test'
  ...
# Subtest: version 2 also changes claims and scopes of the access token; an answer without changes keeps the tokens
ok 181 - version 2 also changes claims and scopes of the access token; an answer without changes keeps the tokens
  ---
  duration_ms: 685.286544
  type: 'test'
  ...
# Subtest: a token trigger that throws refuses the sign-in; after a reload with --watch older tokens still work
ok 182 - a token trigger that throws refuses the sign-in; after a reload with --watch older tokens still work
  ---
  duration_ms: 1276.164854
  type: 'test'
  ...
# Subtest: UserMigration makes a user at the first sign-in, asks once, and leaves unknown users unknown
ok 183 - UserMigration makes a user at the first sign-in, asks once, and leaves unknown users unknown
  ---
  duration_ms: 870.670607
  type: 'test'
  ...
# Subtest: without finalUserStatus a migrated user sets a new password first; ForgotPassword migrates too, without a password
ok 184 - without finalUserStatus a migrated user sets a new password first; ForgotPassword migrates too, without a password
  ---
  duration_ms: 1840.506312
  type: 'test'
  ...
# Subtest: CustomMessage is asked when a message would go out; the terminal shows it without the code
ok 185 - CustomMessage is asked when a message would go out; the terminal shows it without the code
  ---
  duration_ms: 795.350646
  type: 'test'
  ...
# Subtest: local provisioning endpoint permits loopback and explicitly allowed hosts
ok 186 - local provisioning endpoint permits loopback and explicitly allowed hosts
  ---
  duration_ms: 35.250772
  type: 'test'
  ...
# Subtest: local provisioning endpoint rejects AWS, unlisted and malformed hosts without disclosing URL credentials
ok 187 - local provisioning endpoint rejects AWS, unlisted and malformed hosts without disclosing URL credentials
  ---
  duration_ms: 3.536639
  type: 'test'
  ...
# Subtest: signed Invoke supports names, qualifiers, modes, errors and limits
ok 188 - signed Invoke supports names, qualifiers, modes, errors and limits
  ---
  duration_ms: 965.234547
  type: 'test'
  ...
# Subtest: a function can invoke itself through the endpoint
ok 189 - a function can invoke itself through the endpoint
  ---
  duration_ms: 895.605036
  type: 'test'
  ...
# Subtest: watch retains the Lambda address across a reload
ok 190 - watch retains the Lambda address across a reload
  ---
  duration_ms: 592.245465
  type: 'test'
  ...
# Subtest: Lambda starts only for policy, environment or bundled SDK signals
ok 191 - Lambda starts only for policy, environment or bundled SDK signals
  ---
  duration_ms: 103.684686
  type: 'test'
  ...
# Subtest: Event returns before completion and reports one failure without retry
ok 192 - Event returns before completion and reports one failure without retry
  ---
  duration_ms: 23.658838
  type: 'test'
  ...
# [function] again
# [function] failed
# Subtest: local machines invoke functions, isolate executions, and stop
ok 193 - local machines invoke functions, isolate executions, and stop
  ---
  duration_ms: 1778.676516
  type: 'test'
  ...
# Subtest: corner shop shelf summary runs Map and Parallel with selectors and intrinsics
ok 194 - corner shop shelf summary runs Map and Parallel with selectors and intrinsics
  ---
  duration_ms: 145.206479
  type: 'test'
  ...
# Subtest: a local site serves a deployment snapshot and refuses unsafe paths
ok 195 - a local site serves a deployment snapshot and refuses unsafe paths
  ---
  duration_ms: 610.879193
  type: 'test'
  ...
# Subtest: production plan preserves the site and its unsupported local features
ok 196 - production plan preserves the site and its unsupported local features
  ---
  duration_ms: 248.990542
  type: 'test'
  ...
# Subtest: ZIP and folder assets share safe paths and limits
ok 197 - ZIP and folder assets share safe paths and limits
  ---
  duration_ms: 49.139011
  type: 'test'
  ...
# Subtest: deployment substitutes markers and local addresses without changing binary bytes
ok 198 - deployment substitutes markers and local addresses without changing binary bytes
  ---
  duration_ms: 6.44105
  type: 'test'
  ...
# Subtest: watch reloads site-only changes at the same address and retains a working snapshot on failure
ok 199 - watch reloads site-only changes at the same address and retains a working snapshot on failure
  ---
  duration_ms: 685.885959
  type: 'test'
  ...
# Subtest: origin request policies filter headers, cookies, and query strings
ok 200 - origin request policies filter headers, cookies, and query strings
  ---
  duration_ms: 123.275751
  type: 'test'
  ...
# [function] asked for /prefix/hello
# Subtest: site proxies HTTP and WebSocket API requests to local functions
ok 201 - site proxies HTTP and WebSocket API requests to local functions
  ---
  duration_ms: 1324.17453
  type: 'test'
  ...
# Subtest: site proxy streams requests and responses before either body ends
ok 202 - site proxy streams requests and responses before either body ends
  ---
  duration_ms: 12.690658
  type: 'test'
  ...
# Subtest: response headers policy applies to deployed files, preflights, and error pages
ok 203 - response headers policy applies to deployed files, preflights, and error pages
  ---
  duration_ms: 171.491119
  type: 'test'
  ...
# Subtest: response headers policy respects origin override flags on API responses
ok 204 - response headers policy respects origin override flags on API responses
  ---
  duration_ms: 52.069624
  type: 'test'
  ...
# Subtest: provisioned site reads objects from the stand-in and keeps deployment precedence
ok 205 - provisioned site reads objects from the stand-in and keeps deployment precedence
  ---
  duration_ms: 727.272793
  type: 'test'
  ...
# Subtest: site reports each open deployment value by name and replaces local API addresses
ok 206 - site reports each open deployment value by name and replaces local API addresses
  ---
  duration_ms: 389.365191
  type: 'test'
  ...
# Subtest: CloudFront functions run viewer events with imported key values and recover from failures
ok 207 - CloudFront functions run viewer events with imported key values and recover from failures
  ---
  duration_ms: 2186.604791
  type: 'test'
  ...
# Subtest: cache policies and legacy settings add viewer values to API origin requests
ok 208 - cache policies and legacy settings add viewer values to API origin requests
  ---
  duration_ms: 127.048763
  type: 'test'
  ...
# [function] asked for /hello
# Subtest: app cache policies resolve through the assembly and forward to the local API
ok 209 - app cache policies resolve through the assembly and forward to the local API
  ---
  duration_ms: 731.232251
  type: 'test'
  ...
# Subtest: functions: streaming, raw queries, cookie attributes, errors, WebSocket upgrades and hostile names
ok 210 - functions: streaming, raw queries, cookie attributes, errors, WebSocket upgrades and hostile names
  ---
  duration_ms: 1965.176345
  type: 'test'
  ...
# Subtest: paths, context and result selectors work together across Task, Parallel and Map
ok 211 - paths, context and result selectors work together across Task, Parallel and Map
  ---
  duration_ms: 27.446034
  type: 'test'
  ...
# Subtest: mapper names unsupported paths in all path fields and selectors
ok 212 - mapper names unsupported paths in all path fields and selectors
  ---
  duration_ms: 1.589593
  type: 'test'
  ...
# Subtest: input and every result are limited to 256 KiB of JSON in UTF-8
ok 213 - input and every result are limited to 256 KiB of JSON in UTF-8
  ---
  duration_ms: 38.898984
  type: 'test'
  ...
# Subtest: history has an independent bounded number of entries
ok 214 - history has an independent bounded number of entries
  ---
  duration_ms: 2.228588
  type: 'test'
  ...
# Subtest: nested state machines have a bounded depth in analysis and execution
ok 215 - nested state machines have a bounded depth in analysis and execution
  ---
  duration_ms: 13.35589
  type: 'test'
  ...
# Subtest: unsupported query language, activities, callbacks and service integrations have distinct reasons
ok 216 - unsupported query language, activities, callbacks and service integrations have distinct reasons
  ---
  duration_ms: 1.639373
  type: 'test'
  ...
# Subtest: Task deadline is caught, cancels the invocation and prevents late transitions
ok 217 - Task deadline is caught, cancels the invocation and prevents late transitions
  ---
  duration_ms: 18.088964
  type: 'test'
  ...
# Subtest: machine deadline stops nested work and cannot be caught by a Task
ok 218 - machine deadline stops nested work and cannot be caught by a Task
  ---
  duration_ms: 4.461166
  type: 'test'
  ...
# Subtest: successful tasks and executions cancel deadlines and heartbeat creates no timer
ok 219 - successful tasks and executions cancel deadlines and heartbeat creates no timer
  ---
  duration_ms: 5.073855
  type: 'test'
  ...
# Subtest: mapping rejects invalid time limits and heartbeat longer than task timeout
ok 220 - mapping rejects invalid time limits and heartbeat longer than task timeout
  ---
  duration_ms: 3.796368
  type: 'test'
  ...
# Subtest: a Task timeout can be retried with a fresh invocation and deadline
ok 221 - a Task timeout can be retried with a fresh invocation and deadline
  ---
  duration_ms: 11.100994
  type: 'test'
  ...
# Subtest: completed executions leave no real deadline timers keeping Node alive
ok 222 - completed executions leave no real deadline timers keeping Node alive
  ---
  duration_ms: 193.620592
  type: 'test'
  ...
# Subtest: notes app: JWT discovery, rotation, refusals, CORS, routes and hook
ok 223 - notes app: JWT discovery, rotation, refusals, CORS, routes and hook
  ---
  duration_ms: 2492.450135
  type: 'test'
  ...
# Subtest: unsupported references are named before listeners or hooks start
ok 224 - unsupported references are named before listeners or hooks start
  ---
  duration_ms: 348.315327
  type: 'test'
  ...
# Subtest: IAM and request authorizers are refused and reported
ok 225 - IAM and request authorizers are refused and reported
  ---
  duration_ms: 468.371892
  type: 'test'
  ...
# app-HookHandler-3bec237edd4c: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# app-Function-7a5b39742717: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# Subtest: everything the app needs from outside is listed in one error
ok 226 - everything the app needs from outside is listed in one error
  ---
  duration_ms: 133.397031
  type: 'test'
  ...
# app-HookHandler-3bec237edd4c: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# app-Function-7a5b39742717: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# Subtest: given values, a hook done by hand and a changed environment reach the function
ok 227 - given values, a hook done by hand and a changed environment reach the function
  ---
  duration_ms: 270.135074
  type: 'test'
  ...
# app-HookHandler-3bec237edd4c: fake (bundle)
# app-Function-7a5b39742717: fake (bundle)
# Subtest: placeholder keys are given only with an endpoint, and wrong names are refused
ok 228 - placeholder keys are given only with an endpoint, and wrong names are refused
  ---
  duration_ms: 197.93018
  type: 'test'
  ...
# app-HookHandler-3bec237edd4c: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# app-Function-7a5b39742717: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# Subtest: functions find the AWS SDK the caller points at
ok 229 - functions find the AWS SDK the caller points at
  ---
  duration_ms: 219.212244
  type: 'test'
  ...
# app-HookHandler-3bec237edd4c: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# app-Function-7a5b39742717: fake (bundle): No AWS_ENDPOINT_URL configured; service calls may reach AWS or fail.
# Subtest: a local issuer serves both the route check and a function that checks for itself
ok 230 - a local issuer serves both the route check and a function that checks for itself
  ---
  duration_ms: 368.364847
  type: 'test'
  ...
# Subtest: Parallel starts branches together and preserves branch order
ok 231 - Parallel starts branches together and preserves branch order
  ---
  duration_ms: 16.359798
  type: 'test'
  ...
# Subtest: Map limits concurrency, preserves order, and selects items using both selector forms
ok 232 - Map limits concurrency, preserves order, and selects items using both selector forms
  ---
  duration_ms: 19.331899
  type: 'test'
  ...
# Subtest: Parallel and Map stop siblings on failure and Retry and Catch apply to the whole state
ok 233 - Parallel and Map stop siblings on failure and Retry and Catch apply to the whole state
  ---
  duration_ms: 13.078504
  type: 'test'
  ...
# Subtest: Map and Parallel can nest in each other with independent task names
ok 234 - Map and Parallel can nest in each other with independent task names
  ---
  duration_ms: 7.833348
  type: 'test'
  ...
# Subtest: Map uses at most 40 workers for zero or larger concurrency and handles an empty array
ok 235 - Map uses at most 40 workers for zero or larger concurrency and handles an empty array
  ---
  duration_ms: 38.677397
  type: 'test'
  ...
# Subtest: phase 2 dev CLI output matches golden and is deterministic
ok 236 - phase 2 dev CLI output matches golden and is deterministic
  ---
  duration_ms: 1113.395719
  type: 'test'
  ...
# Subtest: phase 2 prod CLI output matches golden and is deterministic
ok 237 - phase 2 prod CLI output matches golden and is deterministic
  ---
  duration_ms: 1309.233642
  type: 'test'
  ...
# Subtest: corner shop: the plan matches its golden and two runs are byte-identical
ok 238 - corner shop: the plan matches its golden and two runs are byte-identical
  ---
  duration_ms: 867.311411
  type: 'test'
  ...
# Subtest: corner shop: DynamoDB tables carry keys, indexes, TTL, stream and billing mode
ok 239 - corner shop: DynamoDB tables carry keys, indexes, TTL, stream and billing mode
  ---
  duration_ms: 1031.888583
  type: 'test'
  ...
# Subtest: corner shop: outputs and functions see the tables by the names the adapter creates
ok 240 - corner shop: outputs and functions see the tables by the names the adapter creates
  ---
  duration_ms: 813.653907
  type: 'test'
  ...
# Subtest: corner shop: FIFO queues and a notification that calls a function
ok 241 - corner shop: FIFO queues and a notification that calls a function
  ---
  duration_ms: 722.295795
  type: 'test'
  ...
# Subtest: corner shop: the WebSocket API is described with its routes, authorizer, stage and callback URL
ok 242 - corner shop: the WebSocket API is described with its routes, authorizer, stage and callback URL
  ---
  duration_ms: 637.733519
  type: 'test'
  ...
# Subtest: corner shop: hooks are mapped only when a mapped function does the work
ok 243 - corner shop: hooks are mapped only when a mapped function does the work
  ---
  duration_ms: 725.586935
  type: 'test'
  ...
# Subtest: corner shop: a state machine is mapped when the runner has every state it uses, and named plainly when not
ok 244 - corner shop: a state machine is mapped when the runner has every state it uses, and named plainly when not
  ---
  duration_ms: 725.273967
  type: 'test'
  ...
# Subtest: analyzeMachine names what the runner does not have
ok 245 - analyzeMachine names what the runner does not have
  ---
  duration_ms: 1.798549
  type: 'test'
  ...
# Subtest: task board prod: 44 mapped, 230 folded, 5 not mapped, each with a reason that names no later phase
ok 246 - task board prod: 44 mapped, 230 folded, 5 not mapped, each with a reason that names no later phase
  ---
  duration_ms: 1507.183083
  type: 'test'
  ...
# Subtest: task board prod: the database is reached at its workload, not at a placeholder
ok 247 - task board prod: the database is reached at its workload, not at a placeholder
  ---
  duration_ms: 1247.66599
  type: 'test'
  ...
# Subtest: attribute names with dots resolve whole (GetAtt as text, Sub, and the record)
ok 248 - attribute names with dots resolve whole (GetAtt as text, Sub, and the record)
  ---
  duration_ms: 7.399856
  type: 'test'
  ...
# Subtest: apply --dry-run fixtures/corner-shop: every mapped resource has a stand-in configuration, and nothing is written
ok 249 - apply --dry-run fixtures/corner-shop: every mapped resource has a stand-in configuration, and nothing is written
  ---
  duration_ms: 1258.336504
  type: 'test'
  ...
# Subtest: apply --dry-run fixtures/task-board/dev: every mapped resource has a stand-in configuration, and nothing is written
ok 250 - apply --dry-run fixtures/task-board/dev: every mapped resource has a stand-in configuration, and nothing is written
  ---
  duration_ms: 1413.08999
  type: 'test'
  ...
# Subtest: apply --dry-run fixtures/task-board/prod: every mapped resource has a stand-in configuration, and nothing is written
ok 251 - apply --dry-run fixtures/task-board/prod: every mapped resource has a stand-in configuration, and nothing is written
  ---
  duration_ms: 2097.954454
  type: 'test'
  ...
# Subtest: apply without --dry-run refuses and says why
ok 252 - apply without --dry-run refuses and says why
  ---
  duration_ms: 179.76085
  type: 'test'
  ...
# Subtest: state-machine runner: the planned order flow runs to Succeed, passing data as the definition says
ok 253 - state-machine runner: the planned order flow runs to Succeed, passing data as the definition says
  ---
  duration_ms: 13.079474
  type: 'test'
  ...
# Subtest: state-machine runner: Retry backs off and then succeeds; Choice falls to its default; Catch leads to Fail
ok 254 - state-machine runner: Retry backs off and then succeeds; Choice falls to its default; Catch leads to Fail
  ---
  duration_ms: 9.482449
  type: 'test'
  ...
# Subtest: state-machine runner: an error nothing catches fails the run with its name; Pass, ResultPath null and OutputPath behave
ok 255 - state-machine runner: an error nothing catches fails the run with its name; Pass, ResultPath null and OutputPath behave
  ---
  duration_ms: 2.03022
  type: 'test'
  ...
# Subtest: state-machine runner over HTTP: tasks call real Lambda runners, and an error type crosses the wire
ok 256 - state-machine runner over HTTP: tasks call real Lambda runners, and an error type crosses the wire
  ---
  duration_ms: 723.930909
  type: 'test'
  ...
# Subtest: hook runner: the planned hooks run in order; the polled one waits for IsComplete
ok 257 - hook runner: the planned hooks run in order; the polled one waits for IsComplete
  ---
  duration_ms: 139.567042
  type: 'test'
  ...
# Subtest: hook runner: a FAILED report, a hook that never completes and one that never reports all stop the run
ok 258 - hook runner: a FAILED report, a hook that never completes and one that never reports all stop the run
  ---
  duration_ms: 126.516761
  type: 'test'
  ...
# Subtest: hook runner over HTTP: a plain custom-resource function reports to the ResponseURL the runner serves
ok 259 - hook runner over HTTP: a plain custom-resource function reports to the ResponseURL the runner serves
  ---
  duration_ms: 562.558955
  type: 'test'
  ...
# Subtest: hook runner orders references and reports cycles and missing attributes
ok 260 - hook runner orders references and reports cycles and missing attributes
  ---
  duration_ms: 2.529324
  type: 'test'
  ...
# Subtest: gateway: real clients, authorization, broadcast, fragmentation, limits and disconnect
ok 261 - gateway: real clients, authorization, broadcast, fragmentation, limits and disconnect
  ---
  duration_ms: 277.551111
  type: 'test'
  ...
# Subtest: unreachable authorizer refuses the handshake
ok 262 - unreachable authorizer refuses the handshake
  ---
  duration_ms: 14.693498
  type: 'test'
  ...
# Subtest: gateway invokes the Lambda runner over HTTP and only returns configured route responses
ok 263 - gateway invokes the Lambda runner over HTTP and only returns configured route responses
  ---
  duration_ms: 287.14764
  type: 'test'
  ...
# Subtest: published SHA-256 empty payload value
ok 264 - published SHA-256 empty payload value
  ---
  duration_ms: 2.716048
  type: 'test'
  ...
# Subtest: management verifies signed requests and rejects altered requests
ok 265 - management verifies signed requests and rejects altered requests
  ---
  duration_ms: 135.642223
  type: 'test'
  ...
# Subtest: missing authorizer identity is refused before invocation
ok 266 - missing authorizer identity is refused before invocation
  ---
  duration_ms: 11.958871
  type: 'test'
  ...
# Subtest: message invocation failure sends the AWS error with matching request ID
ok 267 - message invocation failure sends the AWS error with matching request ID
  ---
  duration_ms: 27.694696
  type: 'test'
  ...
# Subtest: callback functions receive matching secret references and conflicts preserve their environment
ok 268 - callback functions receive matching secret references and conflicts preserve their environment
  ---
  duration_ms: 861.59791
  type: 'test'
  ...
# Subtest: a connection id with escaped characters is found, and odd paths are not
ok 269 - a connection id with escaped characters is found, and odd paths are not
  ---
  duration_ms: 37.66138
  type: 'test'
  ...
# Subtest: provisions resources, preserves returned references and checks existing shapes
ok 270 - provisions resources, preserves returned references and checks existing shapes
  ---
  duration_ms: 865.690413
  type: 'test'
  ...
# Subtest: client refuses redirects and AWS hosts, and signs with fixed credentials
ok 271 - client refuses redirects and AWS hosts, and signs with fixed credentials
  ---
  duration_ms: 15.50502
  type: 'test'
  ...
# Subtest: topics, subscriptions, secrets and parameters are provisioned once
ok 272 - topics, subscriptions, secrets and parameters are provisioned once
  ---
  duration_ms: 679.86231
  type: 'test'
  ...
# Subtest: generated secrets obey exclusions and request failures do not disclose values
ok 273 - generated secrets obey exclusions and request failures do not disclose values
  ---
  duration_ms: 1053.774531
  type: 'test'
  ...
# Local-Function-44403110b970: secretsmanager (environment)
# Local-Function-44403110b970: secretsmanager (environment)
# Local-Function-44403110b970: secretsmanager (environment)
# Subtest: dynamic secrets are resolved for the secrets of the app, also on a later run
ok 274 - dynamic secrets are resolved for the secrets of the app, also on a later run
  ---
  duration_ms: 742.269762
  type: 'test'
  ...
# Subtest: SNS delivers through SQS to a function
ok 275 - SNS delivers through SQS to a function
  ---
  duration_ms: 1355.96664
  type: 'test'
  ...
# Subtest: CLI output and failed requests do not disclose secret values
ok 276 - CLI output and failed requests do not disclose secret values
  ---
  duration_ms: 1668.653397
  type: 'test'
  ...
# Subtest: stand-in rejects invalid service protocol, target, version and signature
ok 277 - stand-in rejects invalid service protocol, target, version and signature
  ---
  duration_ms: 131.825122
  type: 'test'
  ...
# Subtest: Cognito pools, clients, domains and confirmed users are reused and checked
ok 278 - Cognito pools, clients, domains and confirmed users are reused and checked
  ---
  duration_ms: 938.14315
  type: 'test'
  ...
# Subtest: a seeded user signs in through a function and its token authorizes the route
ok 279 - a seeded user signs in through a function and its token authorizes the route
  ---
  duration_ms: 739.929279
  type: 'test'
  ...
# Subtest: seeded user passwords are redacted from CLI logs and failures
ok 280 - seeded user passwords are redacted from CLI logs and failures
  ---
  duration_ms: 1726.626345
  type: 'test'
  ...
# Subtest: deployment record for the dev fixture is complete and deterministic
ok 281 - deployment record for the dev fixture is complete and deterministic
  ---
  duration_ms: 107.714652
  type: 'test'
  ...
# Subtest: deployment record for the prod fixture is complete and deterministic
ok 282 - deployment record for the prod fixture is complete and deterministic
  ---
  duration_ms: 217.27169
  type: 'test'
  ...
# Subtest: a given client id flows into outputs that reference the client
ok 283 - a given client id flows into outputs that reference the client
  ---
  duration_ms: 23.728507
  type: 'test'
  ...
# Subtest: an endpoint mapping rewrites outputs that point at the mapped AWS URL, and only those
ok 284 - an endpoint mapping rewrites outputs that point at the mapped AWS URL, and only those
  ---
  duration_ms: 21.742709
  type: 'test'
  ...
# Subtest: local HTTP uses v2 events, isolates the environment, recovers crashes, times out and stops
ok 285 - local HTTP uses v2 events, isolates the environment, recovers crashes, times out and stops
  ---
  duration_ms: 2027.24248
  type: 'test'
  ...
# Subtest: asset symlink outside the assembly is listed as unavailable
ok 286 - asset symlink outside the assembly is listed as unavailable
  ---
  duration_ms: 397.348644
  type: 'test'
  ...
# Subtest: WebSocket route answers through the signed management API
ok 287 - WebSocket route answers through the signed management API
  ---
  duration_ms: 624.627633
  type: 'test'
  ...
# Subtest: external imports are denied by Node permissions
ok 288 - external imports are denied by Node permissions
  ---
  duration_ms: 685.788268
  type: 'test'
  ...
# Subtest: service signals identify environment, policy and SDK clients
ok 289 - service signals identify environment, policy and SDK clients
  ---
  duration_ms: 1284.861123
  type: 'test'
  ...
# Subtest: hook failures and dependency cycles stop startup with nonzero status
ok 290 - hook failures and dependency cycles stop startup with nonzero status
  ---
  duration_ms: 1475.382501
  type: 'test'
  ...
# Subtest: JSON startup prints one line without hook data
ok 291 - JSON startup prints one line without hook data
  ---
  duration_ms: 656.523862
  type: 'test'
  ...
# Subtest: hook inputs and function environments resolve local URLs and hook answers in order
ok 292 - hook inputs and function environments resolve local URLs and hook answers in order
  ---
  duration_ms: 581.421914
  type: 'test'
  ...
# Subtest: asset entries cannot link outside their asset
ok 293 - asset entries cannot link outside their asset
  ---
  duration_ms: 299.321385
  type: 'test'
  ...
# Subtest: unresolved function attribute is reported before startup
ok 294 - unresolved function attribute is reported before startup
  ---
  duration_ms: 317.015893
  type: 'test'
  ...
# Subtest: SIGINT removes the copied asset and stops its child
ok 295 - SIGINT removes the copied asset and stops its child
  ---
  duration_ms: 477.850647
  type: 'test'
  ...
# Subtest: routes match as API Gateway does: exact, parameters, proxy, $default; a method before ANY
ok 296 - routes match as API Gateway does: exact, parameters, proxy, $default; a method before ANY
  ---
  duration_ms: 1.974535
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-01-01 UTC
ok 297 - cron(0 12 L * ? 2024) after 2024-01-01 UTC
  ---
  duration_ms: 52.458239
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-02-01 UTC
ok 298 - cron(0 12 L * ? 2024) after 2024-02-01 UTC
  ---
  duration_ms: 1.899331
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-03-01 UTC
ok 299 - cron(0 12 L * ? 2024) after 2024-03-01 UTC
  ---
  duration_ms: 1.570618
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-04-01 UTC
ok 300 - cron(0 12 L * ? 2024) after 2024-04-01 UTC
  ---
  duration_ms: 1.332412
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-05-01 UTC
ok 301 - cron(0 12 L * ? 2024) after 2024-05-01 UTC
  ---
  duration_ms: 0.917472
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-06-01 UTC
ok 302 - cron(0 12 L * ? 2024) after 2024-06-01 UTC
  ---
  duration_ms: 0.823863
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-07-01 UTC
ok 303 - cron(0 12 L * ? 2024) after 2024-07-01 UTC
  ---
  duration_ms: 1.203357
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-08-01 UTC
ok 304 - cron(0 12 L * ? 2024) after 2024-08-01 UTC
  ---
  duration_ms: 1.137228
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-09-01 UTC
ok 305 - cron(0 12 L * ? 2024) after 2024-09-01 UTC
  ---
  duration_ms: 3.185373
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-10-01 UTC
ok 306 - cron(0 12 L * ? 2024) after 2024-10-01 UTC
  ---
  duration_ms: 2.156201
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-11-01 UTC
ok 307 - cron(0 12 L * ? 2024) after 2024-11-01 UTC
  ---
  duration_ms: 1.419706
  type: 'test'
  ...
# Subtest: cron(0 12 L * ? 2024) after 2024-12-01 UTC
ok 308 - cron(0 12 L * ? 2024) after 2024-12-01 UTC
  ---
  duration_ms: 2.668068
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-01-01 UTC
ok 309 - cron(30 8 1 * ? 2025) after 2025-01-01 UTC
  ---
  duration_ms: 1.171397
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-02-01 UTC
ok 310 - cron(30 8 1 * ? 2025) after 2025-02-01 UTC
  ---
  duration_ms: 0.95418
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-03-01 UTC
ok 311 - cron(30 8 1 * ? 2025) after 2025-03-01 UTC
  ---
  duration_ms: 1.020064
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-04-01 UTC
ok 312 - cron(30 8 1 * ? 2025) after 2025-04-01 UTC
  ---
  duration_ms: 1.090277
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-05-01 UTC
ok 313 - cron(30 8 1 * ? 2025) after 2025-05-01 UTC
  ---
  duration_ms: 0.96757
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-06-01 UTC
ok 314 - cron(30 8 1 * ? 2025) after 2025-06-01 UTC
  ---
  duration_ms: 0.813491
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-07-01 UTC
ok 315 - cron(30 8 1 * ? 2025) after 2025-07-01 UTC
  ---
  duration_ms: 0.74951
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-08-01 UTC
ok 316 - cron(30 8 1 * ? 2025) after 2025-08-01 UTC
  ---
  duration_ms: 0.805992
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-09-01 UTC
ok 317 - cron(30 8 1 * ? 2025) after 2025-09-01 UTC
  ---
  duration_ms: 0.794673
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-10-01 UTC
ok 318 - cron(30 8 1 * ? 2025) after 2025-10-01 UTC
  ---
  duration_ms: 0.763527
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-11-01 UTC
ok 319 - cron(30 8 1 * ? 2025) after 2025-11-01 UTC
  ---
  duration_ms: 0.777604
  type: 'test'
  ...
# Subtest: cron(30 8 1 * ? 2025) after 2025-12-01 UTC
ok 320 - cron(30 8 1 * ? 2025) after 2025-12-01 UTC
  ---
  duration_ms: 0.790767
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-01-01 UTC
ok 321 - cron(0 0 15W * ? 2024) after 2024-01-01 UTC
  ---
  duration_ms: 1.279227
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-02-01 UTC
ok 322 - cron(0 0 15W * ? 2024) after 2024-02-01 UTC
  ---
  duration_ms: 0.99311
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-03-01 UTC
ok 323 - cron(0 0 15W * ? 2024) after 2024-03-01 UTC
  ---
  duration_ms: 0.887228
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-04-01 UTC
ok 324 - cron(0 0 15W * ? 2024) after 2024-04-01 UTC
  ---
  duration_ms: 0.89244
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-05-01 UTC
ok 325 - cron(0 0 15W * ? 2024) after 2024-05-01 UTC
  ---
  duration_ms: 0.885405
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-06-01 UTC
ok 326 - cron(0 0 15W * ? 2024) after 2024-06-01 UTC
  ---
  duration_ms: 0.93463
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-07-01 UTC
ok 327 - cron(0 0 15W * ? 2024) after 2024-07-01 UTC
  ---
  duration_ms: 0.875195
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-08-01 UTC
ok 328 - cron(0 0 15W * ? 2024) after 2024-08-01 UTC
  ---
  duration_ms: 1.439745
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-09-01 UTC
ok 329 - cron(0 0 15W * ? 2024) after 2024-09-01 UTC
  ---
  duration_ms: 1.184819
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-10-01 UTC
ok 330 - cron(0 0 15W * ? 2024) after 2024-10-01 UTC
  ---
  duration_ms: 1.048027
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-11-01 UTC
ok 331 - cron(0 0 15W * ? 2024) after 2024-11-01 UTC
  ---
  duration_ms: 1.048386
  type: 'test'
  ...
# Subtest: cron(0 0 15W * ? 2024) after 2024-12-01 UTC
ok 332 - cron(0 0 15W * ? 2024) after 2024-12-01 UTC
  ---
  duration_ms: 1.060754
  type: 'test'
  ...
# Subtest: cron(0 9 ? * FRI\#5 2024) after 2024-01-01 UTC
ok 333 - cron(0 9 ? * FRI\#5 2024) after 2024-01-01 UTC
  ---
  duration_ms: 1.692606
  type: 'test'
  ...
# Subtest: cron(0 9 ? * FRI\#5 2024) after 2024-04-01 UTC
ok 334 - cron(0 9 ? * FRI\#5 2024) after 2024-04-01 UTC
  ---
  duration_ms: 1.319723
  type: 'test'
  ...
# Subtest: cron(0 9 ? * FRI\#5 2024) after 2024-06-01 UTC
ok 335 - cron(0 9 ? * FRI\#5 2024) after 2024-06-01 UTC
  ---
  duration_ms: 1.336684
  type: 'test'
  ...
# Subtest: cron(0 9 ? * FRI\#5 2024) after 2024-09-01 UTC
ok 336 - cron(0 9 ? * FRI\#5 2024) after 2024-09-01 UTC
  ---
  duration_ms: 1.386828
  type: 'test'
  ...
# Subtest: cron(0 0 29 FEB ? *) after 2023-03-01 UTC
ok 337 - cron(0 0 29 FEB ? *) after 2023-03-01 UTC
  ---
  duration_ms: 1.19384
  type: 'test'
  ...
# Subtest: cron(0 0 29 FEB ? *) after 2024-03-01 UTC
ok 338 - cron(0 0 29 FEB ? *) after 2024-03-01 UTC
  ---
  duration_ms: 1.485634
  type: 'test'
  ...
# Subtest: cron(0 0 1W JUN ? 2024) after 2024-05-01 UTC
ok 339 - cron(0 0 1W JUN ? 2024) after 2024-05-01 UTC
  ---
  duration_ms: 1.071963
  type: 'test'
  ...
# Subtest: cron(0 0 1W SEP ? 2024) after 2024-08-01 UTC
ok 340 - cron(0 0 1W SEP ? 2024) after 2024-08-01 UTC
  ---
  duration_ms: 1.279943
  type: 'test'
  ...
# Subtest: cron(0 0 ? FEB 2L 2024) after 2024-02-01 UTC
ok 341 - cron(0 0 ? FEB 2L 2024) after 2024-02-01 UTC
  ---
  duration_ms: 1.031696
  type: 'test'
  ...
# Subtest: cron(5,35 8-10 ? JAN MON-FRI 2024) after 2024-01-01 UTC
ok 342 - cron(5,35 8-10 ? JAN MON-FRI 2024) after 2024-01-01 UTC
  ---
  duration_ms: 1.098044
  type: 'test'
  ...
# Subtest: cron(5/15 8 ? JAN MON 2024) after 2024-01-01T08:05:00Z UTC
ok 343 - cron(5/15 8 ? JAN MON 2024) after 2024-01-01T08:05:00Z UTC
  ---
  duration_ms: 1.059414
  type: 'test'
  ...
# Subtest: cron(0 0 ? * 1 2024) after 2024-01-01 UTC
ok 344 - cron(0 0 ? * 1 2024) after 2024-01-01 UTC
  ---
  duration_ms: 1.084495
  type: 'test'
  ...
# Subtest: cron(0 0 ? * 7 2024) after 2024-01-01 UTC
ok 345 - cron(0 0 ? * 7 2024) after 2024-01-01 UTC
  ---
  duration_ms: 2.643917
  type: 'test'
  ...
# Subtest: cron(0 0 31 APR ? *) after 2024-01-01 UTC
ok 346 - cron(0 0 31 APR ? *) after 2024-01-01 UTC
  ---
  duration_ms: 6.132124
  type: 'test'
  ...
# Subtest: cron(0 0 1 JAN ? 1970) after 1969-01-01 UTC
ok 347 - cron(0 0 1 JAN ? 1970) after 1969-01-01 UTC
  ---
  duration_ms: 1.257347
  type: 'test'
  ...
# Subtest: cron(0 0 1 JAN ? 2199) after 2198-01-01 UTC
ok 348 - cron(0 0 1 JAN ? 2199) after 2198-01-01 UTC
  ---
  duration_ms: 1.181913
  type: 'test'
  ...
# Subtest: cron(0 0 1 JAN ? 2024) after 2024-01-01T00:00:00Z UTC
ok 349 - cron(0 0 1 JAN ? 2024) after 2024-01-01T00:00:00Z UTC
  ---
  duration_ms: 1.07881
  type: 'test'
  ...
# Subtest: cron(0 0 1 JAN,MAR ? 2024) after 2024-01-02 UTC
ok 350 - cron(0 0 1 JAN,MAR ? 2024) after 2024-01-02 UTC
  ---
  duration_ms: 6.380772
  type: 'test'
  ...
# Subtest: cron(0 0 1 JAN-MAR ? 2024) after 2024-01-02 UTC
ok 351 - cron(0 0 1 JAN-MAR ? 2024) after 2024-01-02 UTC
  ---
  duration_ms: 2.282824
  type: 'test'
  ...
# Subtest: cron(0 0 1 */2 ? 2024) after 2024-01-02 UTC
ok 352 - cron(0 0 1 */2 ? 2024) after 2024-01-02 UTC
  ---
  duration_ms: 3.170667
  type: 'test'
  ...
# Subtest: cron(30 2 10 MAR ? 2024) after 2024-03-10 America/New_York
ok 353 - cron(30 2 10 MAR ? 2024) after 2024-03-10 America/New_York
  ---
  duration_ms: 2.083494
  type: 'test'
  ...
# Subtest: cron(30 1 3 NOV ? 2024) after 2024-11-03 America/New_York
ok 354 - cron(30 1 3 NOV ? 2024) after 2024-11-03 America/New_York
  ---
  duration_ms: 2.27413
  type: 'test'
  ...
# Subtest: cron(30 1 3 NOV ? 2024) after 2024-11-03T05:30:00Z America/New_York
ok 355 - cron(30 1 3 NOV ? 2024) after 2024-11-03T05:30:00Z America/New_York
  ---
  duration_ms: 1.713681
  type: 'test'
  ...
# Subtest: cron(30 2 31 MAR ? 2024) after 2024-03-30 Europe/Berlin
ok 356 - cron(30 2 31 MAR ? 2024) after 2024-03-30 Europe/Berlin
  ---
  duration_ms: 2.044911
  type: 'test'
  ...
# Subtest: cron(30 2 27 OCT ? 2024) after 2024-10-26 Europe/Berlin
ok 357 - cron(30 2 27 OCT ? 2024) after 2024-10-26 Europe/Berlin
  ---
  duration_ms: 1.421672
  type: 'test'
  ...
# Subtest: cron(0 12 1 JAN ? 2024) after 2023-12-31 Asia/Kolkata
ok 358 - cron(0 12 1 JAN ? 2024) after 2023-12-31 Asia/Kolkata
  ---
  duration_ms: 1.184744
  type: 'test'
  ...
# Subtest: rates, at, and invalid expressions
ok 359 - rates, at, and invalid expressions
  ---
  duration_ms: 7.36391
  type: 'test'
  ...
# Subtest: sparse cron is fast
ok 360 - sparse cron is fast
  ---
  duration_ms: 26.695567
  type: 'test'
  ...
# Subtest: L alone as day of week is Saturday
ok 361 - L alone as day of week is Saturday
  ---
  duration_ms: 1.249162
  type: 'test'
  ...
# Subtest: every minute through a clock change: each minute once, quickly
ok 362 - every minute through a clock change: each minute once, quickly
  ---
  duration_ms: 342.164471
  type: 'test'
  ...
# Subtest: answers do not depend on what was asked before
ok 363 - answers do not depend on what was asked before
  ---
  duration_ms: 6.284182
  type: 'test'
  ...
# Subtest: a function publishes, matching rules start functions and state machines, each with its own input
ok 364 - a function publishes, matching rules start functions and state machines, each with its own input
  ---
  duration_ms: 1155.011431
  type: 'test'
  ...
# Subtest: what cannot run is listed with a reason, and config schedules: false turns all of it off
ok 365 - what cannot run is listed with a reason, and config schedules: false turns all of it off
  ---
  duration_ms: 259.228157
  type: 'test'
  ...
# (node:1871) ExperimentalWarning: The MockTimers API is an experimental feature and might change at any time
# (Use `node --trace-warnings ...` to show where the warning was created)
# Subtest: a one-time schedule starts its function once, with the values of its context
ok 366 - a one-time schedule starts its function once, with the values of its context
  ---
  duration_ms: 2531.592434
  type: 'test'
  ...
# Subtest: clocks: due times, start and end dates, sleep, and taking over from another run
ok 367 - clocks: due times, start and end dates, sleep, and taking over from another run
  ---
  duration_ms: 34.470151
  type: 'test'
  ...
# Subtest: a queue target gets the event; a failing function is reported and not tried again
ok 368 - a queue target gets the event; a failing function is reported and not tried again
  ---
  duration_ms: 375.037386
  type: 'test'
  ...
# Subtest: --watch: the bus keeps its address, the new rules count, and a new schedule starts
ok 369 - --watch: the bus keeps its address, the new rules count, and a new schedule starts
  ---
  duration_ms: 3329.793852
  type: 'test'
  ...
# Subtest: test/sigv4-signing-helper.mjs
ok 25 - test/sigv4-signing-helper.mjs
  ---
  duration_ms: 110.038651
  type: 'test'
  ...
# Subtest: prod assembly has 279 resources and a deterministic phase 1 plan
ok 371 - prod assembly has 279 resources and a deterministic phase 1 plan
  ---
  duration_ms: 153.997751
  type: 'test'
  ...
# Subtest: resolver handles intrinsic functions and reports context
ok 372 - resolver handles intrinsic functions and reports context
  ---
  duration_ms: 35.217322
  type: 'test'
  ...
# Subtest: resolver handles conditions, substitution, pseudo values, and cross-stack exports
ok 373 - resolver handles conditions, substitution, pseudo values, and cross-stack exports
  ---
  duration_ms: 4.263285
  type: 'test'
  ...
# Subtest: both fixtures match their goldens and remain deterministic
ok 374 - both fixtures match their goldens and remain deterministic
  ---
  duration_ms: 797.035985
  type: 'test'
  ...
# Subtest: generated names are DNS-1123 labels and unique
ok 375 - generated names are DNS-1123 labels and unique
  ---
  duration_ms: 31.318911
  type: 'test'
  ...
# Subtest: output has no unresolved CloudFormation values and RDS uses a generated Secret
ok 376 - output has no unresolved CloudFormation values and RDS uses a generated Secret
  ---
  duration_ms: 105.614496
  type: 'test'
  ...
# Subtest: lambda runner invokes a fixture handler over HTTP
ok 377 - lambda runner invokes a fixture handler over HTTP
  ---
  duration_ms: 308.56102
  type: 'test'
  ...
# Subtest: test/standin.mjs
ok 27 - test/standin.mjs
  ---
  duration_ms: 120.907403
  type: 'test'
  ...
# Subtest: SQS partial failures preserve FIFO group ordering and redrive
ok 379 - SQS partial failures preserve FIFO group ordering and redrive
  ---
  duration_ms: 1358.556065
  type: 'test'
  ...
# stream: stand-in request failed; retrying
# stream: stand-in request failed; retrying
# stream: stream batch dropped after retry limit
# Subtest: stream retries in order, drops at limit, discovers shards and recovers errors
ok 380 - stream retries in order, drops at limit, discovers shards and recovers errors
  ---
  duration_ms: 1806.868923
  type: 'test'
  ...
# Subtest: a failure list naming an unknown message keeps the whole batch
ok 381 - a failure list naming an unknown message keeps the whole batch
  ---
  duration_ms: 3260.881563
  type: 'test'
  ...
# Subtest: a message received while stopping goes back to the queue at once
ok 382 - a message received while stopping goes back to the queue at once
  ---
  duration_ms: 223.31387
  type: 'test'
  ...
# trim: stand-in request failed; retrying
# trim: stand-in request failed; retrying
# Subtest: a stream goes on from its oldest record when its place was trimmed
ok 383 - a stream goes on from its oldest record when its place was trimmed
  ---
  duration_ms: 1762.834208
  type: 'test'
  ...
# Subtest: stop waits for an active batch and takes no new batch
ok 384 - stop waits for an active batch and takes no new batch
  ---
  duration_ms: 188.15234
  type: 'test'
  ...
# Subtest: orders example runs through API and queue; invalid filters do not start
ok 385 - orders example runs through API and queue; invalid filters do not start
  ---
  duration_ms: 785.440937
  type: 'test'
  ...
# Subtest: SIGTERM drains a running function before exiting
ok 386 - SIGTERM drains a running function before exiting
  ---
  duration_ms: 1491.205503
  type: 'test'
  ...
# Subtest: filters select queue records, discard the others, also those that are not JSON
ok 387 - filters select queue records, discard the others, also those that are not JSON
  ---
  duration_ms: 142.38361
  type: 'test'
  ...
# Subtest: stream filters skip records and advance without empty invocations
ok 388 - stream filters skip records and advance without empty invocations
  ---
  duration_ms: 1699.548771
  type: 'test'
  ...
# Subtest: valid FilterCriteria is compiled and starts the provisioned mapping
ok 389 - valid FilterCriteria is compiled and starts the provisioned mapping
  ---
  duration_ms: 464.322188
  type: 'test'
  ...
# Subtest: a filtered-out queue message is deleted even when a matching invocation fails
ok 390 - a filtered-out queue message is deleted even when a matching invocation fails
  ---
  duration_ms: 91.747662
  type: 'test'
  ...
# Subtest: new code answers at the same address, and a call in hand ends on the old code
ok 391 - new code answers at the same address, and a call in hand ends on the old code
  ---
  duration_ms: 558.959166
  type: 'test'
  ...
# Subtest: no request fails while ten versions follow each other
ok 392 - no request fails while ten versions follow each other
  ---
  duration_ms: 2615.491992
  type: 'test'
  ...
# Subtest: routes are added, moved and removed; an authorizer closes a route before the function runs
ok 393 - routes are added, moved and removed; an authorizer closes a route before the function runs
  ---
  duration_ms: 588.305182
  type: 'test'
  ...
# Subtest: what cannot be read or started changes nothing
ok 394 - what cannot be read or started changes nothing
  ---
  duration_ms: 484.378477
  type: 'test'
  ...
# [function] asked for /
# [function] asked for /
# Subtest: a hook is done once, and its answer stays with the functions
ok 395 - a hook is done once, and its answer stays with the functions
  ---
  duration_ms: 452.731891
  type: 'test'
  ...
# Subtest: a WebSocket API keeps its address; clients connect again to the new version
ok 396 - a WebSocket API keeps its address; clients connect again to the new version
  ---
  duration_ms: 426.288946
  type: 'test'
  ...
# Local-ApiFunction-d5103643c321: secretsmanager (environment)
# Local-ApiFunction-d5103643c321: secretsmanager (environment)
# Local-ApiFunction-d5103643c321: secretsmanager (environment)
# Local-ApiFunction-d5103643c321: secretsmanager (environment)
# Subtest: queue, secret and new resources: each message is handled once across reloads
ok 397 - queue, secret and new resources: each message is handled once across reloads
  ---
  duration_ms: 3034.165317
  type: 'test'
  ...
# Subtest: a stream goes on where the run before stopped, also in the middle of a batch that fails
ok 398 - a stream goes on where the run before stopped, also in the middle of a batch that fails
  ---
  duration_ms: 1256.567832
  type: 'test'
  ...
# Subtest: two changes during a reload end in the last one; closing during a reload leaves nothing
ok 399 - two changes during a reload end in the last one; closing during a reload leaves nothing
  ---
  duration_ms: 752.989935
  type: 'test'
  ...
# Subtest: the command: --watch reloads, without it nothing is watched, SIGTERM ends both
ok 400 - the command: --watch reloads, without it nothing is watched, SIGTERM ends both
  ---
  duration_ms: 1647.415459
  type: 'test'
  ...
1..400
# tests 400
# suites 0
# pass 400
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 45066.017544

```
