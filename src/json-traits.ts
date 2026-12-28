// Trait dictionaries use a typed function slot per receiver shape. The
// numeric macro registers one checked conversion per supplied Rust type.
// The deserializer macro takes the caller's FromStr dictionary.
import {basename} from "node:path";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {jsonInputs} from "./json-inputs";
import {indent,stringToken} from "./record-code";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

const integers=["isize","i8","i16","i32","i64","usize","u8","u16","u32","u64"];
const std=new Map([["supported",true],["default",true]]);
const metadata=new Map([["description",false],["tier",false],["host_tools",false],["std",false],["standard_library_support",true]]);

function fields(t:Row,expected:Map<string,boolean>,a:Captures){
  const entries=read(t,"json!(@@fields)");
  const props=new Set<string>();
  const values=parts(inside(entries.fields),true).map(row=>{
    const r=bind(row,"@@key:self.@name");
    const b=r??read(row,"@@key:self.@name.@method()",a);
    const label=stringToken(b.key[0]);
    need(label!==undefined&&!props.has(label)&&expected.get(b.name[0])===!r,"JSON field");
    props.add(label);
    return JSON.stringify(label)+",self."+b.name[0]+(r?"":"."+a.method[0]+"()");
  });
  return "return json(\n"+indent(values.join(",\n")+(entries.fields.at(-2)===","?",":""))+"\n)";
}

function scalar(key:string,t:Row,a:Captures){
  switch(key){
    case "Json":read(t,"self.clone()");return "return self.clone()";
    case "bool":read(t,"Json::Bool(*self)");return "return Json.Bool(self)";
    case "String":
    case "str":read(t,"Json::String(self.to_owned())");return "return Json.String(self.to_owned())";
    case "Cow_str":read(t,"Json::String(self.to_string())");return "return Json.String(self.to_string())";
    case "pair":
      read(t,"Json::Array(vec![self.0.@method(),self.1.@method()])",a);
      return print(a,"return Json.Array([self[0].@method(),self[1].@method()])");
    case "Vec":
    case "slice":
    case "Cow_slice":{
      const v=read(t,"Json::Array(self.iter().map(|@item|@item.@method()).collect())",a);
      distinct([v.item[0],"self"]);
      return print(v,"return Json.Array(self.iter().map(@item=>@item.@method()).collect())");
    }
    case "BTreeMap":{
      const map=read(t,`let mut @d=Map::new();
        for(@k,@v)in self{@d.insert(@k.to_string(),@v.@method());}
        Json::Object(@d)`,a);
      distinct([map.d[0],map.k[0],map.v[0],"self","Map","Json"]);
      return print(map,`let @d=Map.new()
for(let [@k,@v] of self){
    @d.insert(@k.to_string(),@v.@method())
}
return Json.Object(@d)`);
    }
    case "Option":{
      read(t,"match *self{None=>Json::Null,Some(ref @value)=>@value.@method(),}",a);
      return print(a,"return self===null?Json.Null:self.@method()");
    }
    case "TargetMetadata":return fields(t,metadata,a);
    case "StdSupport":return fields(t,std,a);
    case "Endian":
      read(t,"self.as_str().@method()",a);
      return print(a,"return self.as_str().@method()");
    case "CanonAbi":
      read(t,"self.to_string().@method()",a);
      return print(a,"return self.to_string().@method()");
    default:throw SyntaxError("unsupported JSON receiver "+key);
  }
}
const heads=new Map([
  ...["Json","String","str","bool","TargetMetadata","StdSupport"].map(k=>[k,"impl @trait for "+k] as const),
  ["Cow_str","impl<'@a>@trait for Cow<'@a,str>"],
  ["slice","impl<@A:@trait>@trait for [@A]"],
  ["Vec","impl<@A:@trait>@trait for Vec<@A>"],
  ["Cow_slice","impl<'@a,@A:@trait>@trait for Cow<'@a,[@A]>where [@A]:ToOwned,"],
  ["pair","impl<@T:@trait,@U:@trait>@trait for (@T,@U)"],
  ["BTreeMap","impl<@T:ToString,@A:@trait>@trait for BTreeMap<@T,@A>"],
  ["Option","impl<@A:@trait>@trait for Option<@A>"],
  ["Endian","impl @trait for rustc_abi::Endian"],
  ["CanonAbi","impl @trait for rustc_abi::CanonAbi"],
]);

function converter(t:Row,a:Captures,seen:Set<string>){
  for(const [key,pattern] of heads){
    const b=bind(t,pattern+"{fn @method(&self)->Json @@body}",a);
    if(!b)continue;
    need(!seen.has(key),"duplicate JSON receiver "+key);
    if(b.T)distinct([b.T[0],(b.A??b.U)[0],a.trait[0]]);
    seen.add(key);
    return print(b,"impl.@trait")+"_for"+key+"=function "+a.method[0]+"(self){\n"+
      indent(scalar(key,inside(b.body),a))+"\n}";
  }
  throw SyntaxError("unsupported JSON conversion impl");
}

export function jsonTraits(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["serde_json","BTreeMap","FromStr","json","Number","impl"].every(x=>tokens.includes(x)))return;
  const {items,imports,header,footer}=sections(tokens);
  if(!bind(imports,"use std::borrow::Cow;use std::collections::BTreeMap;")||items.length<7)return;
  need(resolve.cfg?.has("target_pointer_width=64"),"64-bit integer codec");
  const ctx=resolve.recordIndex(),s=ctx.scope;
  const [value,library,types,trait,...rest]=items;
  read(value.body,"pub use serde_json::Value as Json;");
  read(library.body,"use serde_json::{Map,Number,json};");
  read(types.body,"use crate::spec::{StdSupport,TargetMetadata};");
  const a=read(trait.body,"pub trait @trait{fn @method(&self)->Json;}");
  const seen=new Set<string>();
  const stem=basename(s.file,".rs");
  const notes=(item:typeof value)=>[...item.docs,...item.comments];
  const out=[...header,...notes(value),...notes(library),...notes(types),
    `import {Cow,BTreeMap,Json,Map,Number,json,StdSupport,TargetMetadata,Integer,serde,FromStr,Result,String,impl} from "./${stem}.api"`,
    "export {Json,impl}",...notes(trait),print(a,`export interface @trait{
    @method():Json
}`)];
  let numeric:Captures|undefined,macro:Captures|undefined,registered=false,exported=false;
  for(const item of rest){
    out.push(...notes(item));
    const t=item.body;
    if(t[0]==="impl"){
      out.push(converter(t,a,seen));continue;
    }
    if(t[0]==="macro_rules"){
      const n=bind(t,`macro_rules! @create{
        ($($t:ty),+)=>($(impl @trait for $t{
          fn @method(&self)->Json{Json::Number(Number::from(*self))}
        })+)
      }`,a);
      if(n){
        need(!numeric,"duplicate numeric definition");numeric=n;
        out.push(print(n,`function @create(...types:Integer[]){
    for(let t of types)impl.`)+a.trait[0]+print(n,`_for.set(t,function @method(self):Json{
        return Json.Number(Number.from(self,t))
    })
}`));
        continue;
      }
      need(!macro,"duplicate string definition");
      const b=macro=read(t,`macro_rules! @decode{
        ($ty:ty)=>{
          impl<'de> serde::Deserialize<'de> for $ty{
            fn deserialize<@D>(@d:@D)->Result<Self,@D::Error> where @D:serde::Deserializer<'de>,{
              let @s=String::deserialize(@d)?;
              FromStr::from_str(&@s).map_err(serde::de::Error::custom)
            }
          }
        };
      }`);
      distinct([b.s[0],b.d[0],b.D[0],"T","e","serde","String","FromStr"]);
      out.push(print(b,`export function @decode<T>(FromStr:FromStr<T,string>){
    return {
        deserialize<@D extends serde.Deserializer>(@d:@D):Result<T,@D["Error"]>{
            let @s=String.deserialize(@d)
            if(!@s.ok)return @s
            return FromStr.from_str(@s.value).map_err(e=>serde.de.Error.custom(@d,e))
        }
    }
}`));
      continue;
    }
    if(macro&&bind(t,"pub(crate)use @decode;",macro)){
      need(!exported,"duplicate reexport");exported=true;continue;
    }
    need(numeric&&!registered,"expected numeric expansion");
    const call=read(t,"@create!@@list",numeric);
    const list=parts(inside(call.list)).map(row=>{
      need(row.length===1&&integers.includes(row[0])&&s.primitive(row[0]),"signed or unsigned JSON integer");
      return row[0];
    });
    need(list.length>0&&call.list.at(-2)!==",","numeric repetition");
    distinct(list);
    out.push(print(call,"@create(")+list.map(n=>JSON.stringify(n)).join(",")+")");
    registered=true;
  }
  need(registered&&numeric&&macro&&exported&&seen.size===heads.size,"complete JSON trait dictionary");
  distinct([numeric.create[0],macro.decode[0],a.trait[0],"Json","Number","Map","String","impl","json"]);
  jsonInputs(ctx,a.trait[0],a.method[0]);
  return [...out,...footer,""].join("\n");
}
