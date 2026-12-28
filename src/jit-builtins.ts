// A repeated extern "C" declaration emits no code for calling its functions:
// the verified transcriber only takes their addresses. Keep the declarations
// as ABI descriptors consumed by the link step, in the original Rust order.
import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import {metadataAttribute} from "./item-attributes";
import {functionHeader,parameter,type Row} from "./item-syntax";
import {jitBuilder,laneTypes} from "./jit-lanes";
import {attributes,type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {cfgMatches,configure,groupEnd,identifierToken} from "./rust";
import {readDirective,type Directives} from "./use";

const pattern=`macro_rules! @macro {
    ($@register:ident; $($(#[$@attr:meta])? fn $@name:ident($($@arg:ident:$@ty:ty),*) -> $@ret:ty;)*) => {
        #[allow(improper_ctypes)]
        unsafe extern "C" {
            $($(#[$@attr])? fn $@name($($@arg:$@ty),*) -> $@ret;)*
        }
        pub(crate) fn $@register(@builder:&mut @crate::@type) {
            for (@key,@val) in [$($(#[$@attr])? (stringify!($@name), $@name as *const u8)),*] {
                @builder.symbol(@key,@val);
            }
        }
    };
}`;
const integer=/^[iu](8|16|32|64|128|size)$/;
function signature(row:Row,cfg:ReadonlySet<string>,ctx:RecordIndex,aliases:Map<string,string>){
  const {scope}=ctx,used=new Set<string>(),names=new Set<string>(),lines:Row=[];
  function ty(t:Row,output=false){
    if(output&&t.join("")==="()")return "()";
    let prefix="",i=0;
    while((t[i]==="*"&&(t[i+1]==="mut"||t[i+1]==="const"))||t[i]==="&"&&t[i+1]==="mut"){
      prefix+=t[i]+t[i+1]+" ";i+=2;
    }
    const name=t[i];
    ensure(name&&t.length===i+1,"invalid extern type");
    if(aliases.has(name))used.add(name);
    else if(name==="c_int"||name==="c_void"){
      ensure(name!=="c_void"||prefix,"invalid C type");
      used.add(name);
    }else ensure((integer.test(name)||/^f(16|32|64|128)$/.test(name))&&scope.primitive(name),"unknown scalar "+name);
    return prefix+name;
  }
  for(let i=0;i<row.length;){
    const {attrs,end}=attributes(row,i);
    ensure(!attrs.length||attrs.length===1&&attrs[0][0]==="cfg"&&attrs[0][1]==="("&&
      groupEnd(attrs[0],1)===attrs[0].length,"unsupported extern attribute");
    const fn=functionHeader(row,end);
    ensure(fn&&row[fn.body]===";"&&!fn.predicates.length&&!fn.generics.length&&/^[_A-Za-z]\w*$/.test(fn.name),
      "invalid C declaration");
    i=fn.body+1;
    if(attrs.length&&!cfgMatches(attrs[0].slice(2,-1),cfg))continue;
    ensure(!names.has(fn.name),"duplicate C symbol "+fn.name);names.add(fn.name);
    const args=new Set<string>();
    const fields=fn.params.map(p=>{
      const a=parameter(p);
      ensure(a&&!a.mutable&&/^[_A-Za-z]\w*$/.test(a.name)&&!args.has(a.name),"invalid C parameter");
      args.add(a.name);
      return a.name+": "+ty(a.type);
    });
    const declaration=fn.name+"("+fields.join(", ")+")->"+ty(fn.result,true);
    lines.push("        "+JSON.stringify(declaration)+",");
  }
  ensure(lines.length&&[...aliases.keys()].every(name=>used.has(name)),"incomplete C declarations");
  return {lines,used};
}

export function jitBuiltins(tokens:Row,cfg:ReadonlySet<string>,ctx:RecordIndex){
  const row=tokens.filter(t=>!t.startsWith("//")),{scope}=ctx;
  const d:Directives={uses:[],modules:[]};
  let i=0;
  while(row[i]==="use")i=readDirective(row,i,d);
  const uses=new Set<string>();
  for(const {path,local,glob} of d.uses){
    ensure(!glob&&!uses.has(local)&&local===path.at(-1),"unsupported extern import");
    uses.add(local);
    if(local==="c_void"||local==="c_int"){
      const expected=local==="c_void"?"core::ffi::c_void":"core::ffi::primitives::c_int";
      ensure(scope.find(path)?.external===expected&&scope.find([local])?.external===expected,"unsupported C import");
    }else ensure(path.join("::")==="cranelift_codegen::ir::"+local&&["types","Type"].includes(local),"unsupported type import");
  }
  ensure(uses.has("types")&&uses.has("Type"),"missing type import");
  const aliases=new Map<string,string>(),declarations:Row=[],values:Row=[];
  while(row[i]==="type"||row[i]==="#"){
    const {attrs,end}=attributes(row,i);
    const alias=shape(row.slice(end,end+5),"type @name=@target;");
    ensure(alias&&attrs.every(a=>metadataAttribute(a))&&integer.test(alias.target)&&scope.primitive(alias.target)&&
      !uses.has(alias.name)&&!aliases.has(alias.name),"invalid C alias");
    const name=binding(alias.name);
    aliases.set(name,alias.target);
    declarations.push("const "+name+" = "+JSON.stringify(alias.target)+";");
    values.push('{ name: "'+name+'", target: '+name+' }');
    i=end+5;
  }
  const start=row.indexOf("macro_rules",i);
  const c=shape(row.slice(i,start),"pub(crate) const @id:Type=types::@lane;");
  ensure(c&&start>=i,"unsupported extern constants");
  const end=groupEnd(row,start+3),arm=groupEnd(row,start+4)+1,stop=groupEnd(row,arm);
  ensure(row[arm]==="{","unsupported extern macro body");
  const selected=configure(row.slice(arm+1,stop-1),cfg);
  const m=shape([...row.slice(start,arm+1),...selected,...row.slice(stop-1,end)],pattern);
  ensure(m&&cfg.has("target_pointer_width=64")&&row[end]===m.macro&&row[end+1]==="!"&&
    row[end+2]==="{"&&groupEnd(row,end+2)===row.length&&identifierToken(row[end+3])&&row[end+4]===";",
    "unsupported extern registration");
  ensure(new Set([m.register,m.attr,m.name,m.arg,m.ty,m.ret]).size===6&&
    new Set([m.builder,m.key,m.val]).size===3&&scope.primitive("u8")&&scope.prelude("stringify")&&!scope.macro(["stringify"]),
    "invalid extern binding");
  const macro=binding(m.macro),builder=binding(m.builder),register=binding(row[end+3]),id=binding(c.id);
  const key=binding(m.key),val=binding(m.val);
  const rootNames=[macro,register,id,m.type,"Type","types",...aliases.keys()];
  ensure(new Set(rootNames).size===rootNames.length&&!rootNames.includes(builder),"shadowed extern binding");
  const {lines,used}=signature(row.slice(end+5,-1),cfg,ctx,aliases);
  for(const name of ["c_int","c_void"])ensure(uses.has(name)===used.has(name),"unresolved C type "+name);
  jitBuilder(scope,m.crate,m.type);
  const source=laneTypes(scope,c.lane);
  const spec=ctx.provide(scope,"lanes",source,"cranelift_codegen/ir");
  return ['import { '+m.type+' } from "@rc2ts/host";','import { Type, types } from "'+spec+'";',"",
    ...tokens.filter(t=>t.startsWith("//")).map(t=>t.replace(/[\r\u2028\u2029]/g," ")),
    ...declarations,"export const "+id+": Type = types."+c.lane+";","",
    "function "+macro+"("+builder+": "+m.type+") {","    return "+builder+".link([",...lines,
    "    ], ["+values.join(", ")+"]);","}","",
    "export function "+register+"("+builder+": "+m.type+") {",
    "    for (const { name: "+key+", address: "+val+" } of "+macro+"("+builder+")) {",
    "        "+builder+".symbol("+key+", "+val+");","    }","}",""].join("\n");
}
