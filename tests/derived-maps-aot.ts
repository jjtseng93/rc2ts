import {CanonicalSymbols as Symbols,type CanonicalSymbol} from "../output/rustc_attr_ir/src/canonical_symbols";

// newtype_index! has a numeric representation and a distinct Rust identity.
function id(index:number,krate:number){
  return {index,krate} as unknown as CanonicalSymbol["def_id"];
}
const table=Symbols.new(),zero=id(0,0),one=id(1,0),other=id(0,1);
console.log(Symbols.get(table,"🦀")===null,Symbols.set(table,"🦀",zero)===null,Symbols.set(table,"第二",one)===null);
zero.index=one.index;
const copy=Symbols.get(table,"🦀");
if(!copy)throw Error("missing record");
copy.def_id.index=one.index;
console.log(Symbols.set(table,"🦀",id(0,0))===null,Symbols.set(table,"🦀",other)?.index===other.index);
console.log(Symbols.set(table,"第二",other)?.index===one.index);
const cursor=Symbols.iter(table),first=cursor.next(),second=cursor.next();
if(!first||!second)throw Error("missing iteration item");
first.def_id.krate=zero.krate;
console.log(first.symbol,second.symbol,cursor.next()===null,Symbols.get(table,"🦀")?.def_id.krate===other.krate);
