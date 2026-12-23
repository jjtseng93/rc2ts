import {Upcast,UpcastFrom} from "../output/rustc_type_ir/src/upcast";
const data={name:"轉換 🦀"};
type Value=typeof data;
type Interner=Map<Value,string>;
const interner:Interner=new Map([[data,"✓ "+data.name]]);
const identity:UpcastFrom<Interner,Value,Value>=UpcastFrom<Interner,Value>();
const same:Upcast<Interner,Value,Value>=Upcast<Interner,Value,Value>(identity);
const formatted:Upcast<Interner,string,Value>=Upcast<Interner,Value,string>({
  upcast_from(from:Value,cx:Interner){return cx.get(from)!;}
});
if(same.upcast(data,interner)!==data)throw Error("identity conversion changed the object");
console.log(formatted.upcast(data,interner));
const known:Upcast<Interner,boolean,Value>=Upcast<Interner,Value,boolean>({
  upcast_from(from:Value,cx:Interner){return cx.has(from);}
});
console.log(known.upcast(data,interner));
