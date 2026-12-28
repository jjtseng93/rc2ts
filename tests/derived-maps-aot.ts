import {CanonicalSymbols as Symbols,type CanonicalSymbol} from "../output/rustc_attr_ir/src/canonical_symbols";

// newtype_index! has a numeric representation and a distinct Rust identity.
function id(index:number,krate:number){
  return {index,krate} as CanonicalSymbol["def_id"];
}
const table=Symbols.new(),zero=id(0,0),one=id(1,0),other=id(0,1);
if(!(table instanceof Symbols))throw Error("missing symbol table instance");
console.log(table.get("🦀")===null,table.set("🦀",zero)===null,table.set("第二",one)===null);
zero.index=one.index;
const copy=table.get("🦀");
if(!copy)throw Error("missing record");
copy.def_id.index=one.index;
console.log(table.set("🦀",id(0,0))===null,table.set("🦀",other)?.index===other.index);
console.log(table.set("第二",other)?.index===one.index);
const cursor=table.iter(),first=cursor.next(),second=cursor.next();
if(!first||!second)throw Error("missing iteration item");
first.def_id.krate=zero.krate;
console.log(first.symbol,second.symbol,cursor.next()===null,table.get("🦀")?.def_id.krate===other.krate);
