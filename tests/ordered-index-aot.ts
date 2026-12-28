import {impl,implFromIterator,implIndex,implHash,implPartialEq} from "../output/rustc_data_structures/src/sorted_map/index_map";
import type {Hasher} from "../output/rustc_data_structures/src/sorted_map/index_map.api";
class OrderField{
  constructor(readonly n:number){}
  eq(other:OrderField){return this.n===other.n;}
  lt(other:OrderField){return this.n<other.n;}
  hash<H extends Hasher>(h:H){h.write(Uint8Array.of(this.n));}
}
class Recording {
  text="";
  write_length_prefix(n:number){this.text+=n+":";}
  write(bytes:Uint8Array){this.text+=bytes[0]+",";}
}
const key={new(n:number){if(n>20)throw Error("index limit");return n;}};
const table=impl<number,OrderField,OrderField>(),from=implFromIterator<number,OrderField,OrderField>(key);
const input:{k:OrderField,v:OrderField}[]=[];
for(const n of [4,2,1,2,3])input.push({k:new OrderField(n),v:new OrderField(input.length+5)});
const a=from.from_iter(input),b=from.from_iter(input);
console.log(table.is_empty(table.new()),table.len(a),implPartialEq<number,OrderField,OrderField>().eq(a,b));
console.log(table.contains_key(a,new OrderField(1)),table.contains_key(a,new OrderField(6)));
const by=table.get_by_key(a,new OrderField(2));
console.log(by.next().unwrap().n,by.next().unwrap().n,by.next().is_some());
const entries=table.get_by_key_enumerated(a,new OrderField(2));
console.log(entries.next().unwrap().i,entries.next().unwrap().i,entries.next().is_some());
console.log(implIndex<number,OrderField,OrderField>().index(a,4).n,table.get(a,0).unwrap().v.n,table.get(a,5).is_some());
const iter=table.iter(a),skip=table.iter_enumerated(a);
console.log(iter.next().unwrap().k.n,iter.next_back().unwrap().k.n,skip.next_back().unwrap().i,skip.next().unwrap().i);
const hash=new Recording();
implHash<number,OrderField,OrderField>().hash(a,hash);
console.log(hash.text);
console.log(table.into_iter(a).next().unwrap().k.n,table.into_iter_enumerated(b).next_back().unwrap().i);
