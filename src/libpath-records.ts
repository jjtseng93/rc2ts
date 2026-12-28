import {ensure} from "./body-inputs";
import {binding} from "./host-project";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {callback,strings,targetPath} from "./libpath-inputs";
import {members} from "./receiver-types";
import {variants} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {readDirective,type Directives} from "./use";

function cli(row:Row,n:Capture,kinds:Set<string>){
  const split=row.indexOf("if"),header=shape(row.slice(0,split),`
    pub fn @method(@root:&Path,@target:&@tuple,@dcx:&@diag,@path:&str,@enabled:bool,)->Self{
      let (@kind,@path)=`,n);
  ensure(header,"expected prefix parser");
  const choices:Row=[];
  let i=split;
  while(row[i]==="if"){
    const end=groupEnd(row,row.indexOf("{",i));
    const {tokens,values}=strings(row.slice(i,end+1));
    const m=shape(tokens,`if let Some(@value)=@path.strip_prefix("*"){(@enum::@variant,@value)}else`,
      {path:n.path,enum:n.enum});
    ensure(m&&kinds.has(m.variant)&&(!n.value||m.value===n.value),"invalid prefix arm");
    n.value=m.value;
    choices.push("if (("+n.value+" = "+n.path+".strip_prefix("+values[0]+"))) {\n"+
      "            "+n.kind+" = "+n.enum+"."+m.variant+";\n            "+n.path+" = "+n.value+";\n        }");
    i=end+1;
  }
  const {tokens,values:[prefix,message,dir,empty]}=strings(row.slice(i));
  const rest=shape(tokens,`
    {(@enum::@fallback,@path)};let @dir=match @path.strip_prefix("*"){
      Some(@value)=>{
        if !@enabled { @dcx.@fatal("*",); }
        @helper(@root,@target.@read()).join("*").join(@value)
      }
      None=>PathBuf::from(@path),
    };
    if @dir.as_os_str().is_empty(){ @dcx.@fatal("*"); }
    Self::@create(@kind,@dir)
  }`,n);
  ensure(rest&&choices.length&&kinds.has(n.fallback),"unsupported path fallback");
  const {method,root,target,tuple,dcx,diag,path,enabled,kind,value,fallback,helper,create,fatal,read}=n;
  const names=[root,target,dcx,path,enabled,kind,value,n.dir,"input"];
  ensure(new Set(names).size===names.length&&names.every(x=>![n.type,n.enum,helper,"PathBuf","CliArg"].includes(x)),
    "shadowed CLI variable");
  return [
    "    static async "+method+"("+root+": Path, "+target+": "+tuple+", "+dcx+": "+diag+", input: str, "+enabled+": bool) {",
    "        let "+path+" = new CliArg(input);",
    "        let "+kind+": "+n.enum+", "+value+": CliArg | null;",
    "        "+choices.join(" else ")+" else {","            "+kind+" = "+n.enum+"."+fallback+";","        }",
    "        let "+n.dir+": PathBuf;",
    "        if (("+value+" = "+path+".strip_prefix("+prefix+"))) {",
    "            if (!"+enabled+") {","                "+dcx+"."+fatal+"("+message+");","            }",
    "            "+n.dir+" = asPath(await "+helper+"("+root+", "+target+"."+read+"())).join("+dir+").join("+value+".text);",
    "        } else {","            "+n.dir+" = PathBuf.from("+path+".text);","        }",
    "        if ("+n.dir+".as_os_str().is_empty()) {","            "+dcx+"."+fatal+"("+empty+");","        }",
    "        return "+n.type+"."+create+"("+kind+", "+n.dir+");","    }",
  ].join("\n");
}

export function libpathRecords(tokens:Row,ctx:RecordIndex){
  const row=tokens.filter(t=>!t.startsWith("//")),d:Directives={uses:[],modules:[]};
  let i=0;
  while(row[i]==="use")i=readDirective(row,i,d);
  const {scope}=ctx,inputs=new Map<string,RecordBinding>(),derives=new Set<string>();
  const std=new Map([["Path","std::path::Path"],["PathBuf","std::path::PathBuf"],["Arc","alloc::rcs::arc::Arc"]]);
  for(const u of d.uses){
    const b=scope.find(u.path),name=u.local;
    ensure(b&&b.name===name&&!u.glob&&!u.vis&&b.owner===scope.find([name])?.owner,"invalid library import "+name);
    if(std.has(name)){ensure(b.external===std.get(name),"invalid path type "+name);std.delete(name);}
    else if(b.kind==="macro"&&b.owner.id==="rustc_macros"&&["StableHash","Encodable","Decodable"].includes(name))derives.add(name);
    else inputs.set(name,b);
  }
  ensure(!std.size&&inputs.size===3&&scope.primitive("str")&&scope.primitive("bool")&&scope.prelude("Some")&&
    scope.prelude("None"),"missing library path imports");
  function skipDerive(){
    const {attrs,end}=attributes(row,i);
    for(const a of attrs){
      if(metadataAttribute(a))continue;
      ensure(a[0]==="derive"&&a[1]==="("&&a.at(-1)===")","unsupported record attribute");
      for(const v of a.slice(2,-1)){
        if([",","Clone","Debug","PartialEq","Copy","Eq","Hash"].includes(v))continue;
        ensure(derives.delete(v),"unknown derive "+v);
      }
    }
    i=end;
  }
  skipDerive();
  let stop=groupEnd(row,i+3);
  const n=shape(row.slice(i,stop),"pub struct @type { pub @field:@enum, pub @base:Arc<Path>, }");
  ensure(n,"expected a path record");
  i=stop;skipDerive();
  ensure(!derives.size&&shape(row.slice(i,i+4),"pub enum @enum {",n),"expected a path kind");
  stop=groupEnd(row,i+3);
  const items=variants(row.slice(i+4,stop-1)),kinds=new Set(items.keys());
  ensure(items.size&&[...items.values()].every(v=>!v.fields&&!v.tuple),"expected a fieldless enum");
  i=stop;stop=groupEnd(row,i+2);
  ensure(shape(row.slice(i,stop),`
    impl @enum {
      pub fn @matches(&self,@other:@enum)->bool{
        match(self,@other){
          (@enum::@all,_)|(_,@enum::@all)=>true,
          _=>*self==@other,
        }
      }
    }`,n)&&kinds.has(n.all),"invalid wildcard comparison");
  i=stop;
  ensure(shape(row.slice(i,i+3),"impl @type {",n)&&groupEnd(row,i+2)===row.length,"unexpected path implementation");
  const fns=[...members(row,i+2)];
  ensure(fns.length===3,"unsupported path API");
  const parse=cli(fns[0].row,n,kinds);
  ensure(shape(fns[1].row,`
    pub fn @system(@sys:&Path,@triple:&str)->Self {
      Self::@create(@enum::@default,@helper(@sys,@triple))
    }`,n)&&kinds.has(n.default)&&shape(fns[2].row,`
    fn @create(@field:@enum,@base:PathBuf)->Self { @type { @field,@base:@base.into() } }`,n),
    "invalid path construction");
  for(const [key,name] of Object.entries(n))if(key!=="create"||name!=="new")binding(name);
  const {type,field,base,all,matches,other,sys,triple,create,system}=n,kind=n.enum;
  const tuple=inputs.get(n.tuple),diag=inputs.get(n.diag),helper=inputs.get(n.helper);
  ensure(tuple&&diag&&helper,"missing path callback");
  const tupleSpec=callback(ctx,tuple,n.read,false),diagSpec=callback(ctx,diag,n.fatal,true),path=targetPath(ctx,helper);
  return ['import { BytePath as Path, BytePath as PathBuf, bool, str, CliArg, asPath } from "@rc2ts/host";',
    'import { '+tuple.name+' } from "'+tupleSpec+'";','import { '+diag.name+' } from "'+diagSpec+'";',
    'import { '+helper.name+' } from "'+path+'";',"",
    ...tokens.filter(t=>t.startsWith("//")).map(t=>t.replace(/[\r\u2028\u2029]/g," ")),
    "export enum "+kind+" { "+[...kinds].join(", ")+" }",
    "export const "+kind+"Impl = {","    "+matches+"(self: "+kind+", "+other+": "+kind+"): bool {",
    "        return self === "+kind+"."+all+" || "+other+" === "+kind+"."+all+" || self === "+other+";","    }","};","",
    "export class "+type+" {","    constructor(readonly "+field+": "+kind+", readonly "+base+": Path) {}","",parse,"",
    "    static async "+system+"("+sys+": Path, "+triple+": str) {",
    "        return "+type+"."+create+"("+kind+"."+n.default+", await "+helper.name+"("+sys+", "+triple+"));","    }","",
    "    private static "+create+"("+field+": "+kind+", "+base+": PathBuf): "+type+" {",
    "        return new "+type+"("+field+", "+base+");","    }","}",""].join("\n");
}
