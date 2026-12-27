// Project only the reachable methods of an argument buffer. The constructor
// determines the program variant, and the getter and writer must agree on a
// vector field in the actual Rust declaration.
import {parts,type Row} from "./item-syntax";
import {indent} from "./record-code";
import {memberName,recordFields,typeName} from "./record-fields";
import {declaration,type Declaration,type RecordBinding,type RecordScope} from "./record-index";
import {metadata,shape} from "./record-repetitions";
import {itemEnd} from "./rust";
import {checkSimilarity} from "./similarity";

export function verify(x:unknown):asserts x{
  if(!x)throw SyntaxError("unsupported argument buffer operation");
}
export function argumentName(id:string){
  verify(typeName(id)===id&&!["OsStr","OsString","Vec","Struct","bool","IntoIterator","AsRef","Bun","assert"].includes(id));
  return id;
}
export function ffiUse(scope:RecordScope){
  const row=scope.source().uses.find(r=>shape(r,"use std::ffi::{OsStr,OsString};"));
  verify(row&&["OsStr","OsString"].every(id=>scope.find([id])?.external==="std::ffi::os_str::"+id));
  return row;
}
function methods(owner:RecordScope,type:string){
  const defs=new Map<string,Declaration>();
  for(const impl of owner.source().implementations){
    const row=impl.row;
    if(!shape(row.slice(impl.start,impl.start+3),"impl @type{",{type}))continue;
    verify(!impl.start);
    for(let i=3;i<row.length-1;){
      const end=itemEnd(row,i),d=declaration(row.slice(i,end)),id=d.row[d.start+1];
      verify(end>i&&d.row[d.start]==="fn"&&!defs.has(id));
      defs.set(id,d);i=end;
    }
  }
  const selected=new Map<string,Declaration>();
  function get(id:string,caller:RecordScope){
    const d=defs.get(id);
    verify(d&&metadata(d.attrs)&&memberName(id)===id&&caller.accessible(owner,d.vis)&&!selected.has(id)&&
      !["constructor","prototype","__proto__"].includes(id));
    selected.set(id,d);
    return d.row.slice(d.start);
  }
  return {get,selected};
}

export function argumentRecord(b:RecordBinding,caller:RecordScope,ctor:string,push:string,getter:string){
  const type=argumentName(b.name),scope=b.owner,{items}=scope.source(),s=items.get(type);
  verify(scope.local&&s&&metadata(s.attrs)&&caller.accessible(scope,s.vis)&&scope.primitive("bool")&&
    ["AsRef","Vec","ToOwned"].every(n=>scope.prelude(n))&&shape(s.row.slice(s.start,s.start+3),"struct @type{",{type}));
  const {get,selected}=methods(scope,type);
  const create=shape(get(ctor,caller),
    "fn @ctor<@t:AsRef<OsStr>>(@arg:@t)->@type{@type::@inner(@program::@variant(@arg.as_ref().to_owned()))}",{type,ctor});
  verify(create);
  const {program,variant}=create,tag=items.get(program);
  verify(tag&&metadata(tag.attrs)&&argumentName(program)!==type&&memberName(variant)===variant&&
    shape(tag.row.slice(tag.start,tag.start+3),"enum @program{",{program}));
  const chosen=parts(tag.row.slice(tag.start+3,-1)).filter(r=>shape(r,"@variant(OsString)",{variant}));
  verify(chosen.length===1);
  const init=get(create.inner,scope),open=init.indexOf("{");
  const param=shape(init.slice(0,open+3),"fn @inner(@arg:@program)->@type{@type{",{program,type,inner:create.inner});
  verify(param&&init.slice(-2).join("")==="}}");
  const fields=recordFields(s.row.slice(s.start+3,-1)),fieldLines:Row=[],initial:Row=[];
  const types=new Map([["Vec<OsString>","Vec<OsString>"],["Vec<(OsString,OsString)>","Vec<[OsString, OsString]>"],["bool","bool"],[program,program]]);
  for(const [id,f] of fields){
    const ts=types.get(f.type.join(""));
    verify(ts&&!f.vis&&!f.initial);
    fieldLines.push(id+": "+ts+",");
  }
  const filled=new Set<string>();
  for(const entry of parts(init.slice(open+3,-2))){
    const [key,colon,...expr]=entry,kind=fields.get(key)?.type.join("");
    verify(kind&&!filled.has(key));filled.add(key);
    if(kind===program){
      verify((entry.length===1&&key===param.arg)||(colon===":"&&expr.length===1&&expr[0]===param.arg));
      initial.push((entry.length===1?key:key+": "+param.arg)+",");
    }else{
      verify(colon===":");
      if(kind==="bool"){
        verify(expr.length===1&&["true","false"].includes(expr[0]));
        initial.push(key+": "+expr[0]+",");
      }else{
        verify(shape(expr,"Vec::new()"));
        initial.push(key+": Vec.new(),");
      }
    }
  }
  verify(filled.size===fields.size&&[...fields.values()].some(f=>f.type.join("")===program));
  const append=shape(get(push,caller),
    "fn @push<@t:AsRef<OsStr>>(&mut self,@arg:@t)->&mut @type{self.@inner(@arg.as_ref());self}",{type,push});
  verify(append);
  const write=shape(get(append.inner,scope),
    "fn @inner(&mut self,@arg:&OsStr){self.@field.push(@arg.to_owned());}",{inner:append.inner});
  verify(write&&fields.get(write.field)?.type.join("")==="Vec<OsString>");
  verify(shape(get(getter,caller),"fn @getter(&self)->&[OsString]{&self.@field}",{getter,field:write.field}));
  for(const d of [create,append,param,write]){
    for(const n of [d.arg,d.t].filter(Boolean))verify(![type,program].includes(argumentName(n)));
  }
  for(const id of selected.keys())verify(!fields.has(id));
  const source=[...ffiUse(scope),...s.row,...tag.row.slice(0,tag.start+3),...chosen[0],",","}","impl",type,"{",
    ...Array.from(selected.values()).flatMap(d=>d.row),"}"].join(" ");
  const ts=[
    'import { OsStr, OsString, AsRef, Vec, bool, Struct } from "@rc2ts/host";',"",
    "export interface "+type+" {",indent(fieldLines.join("\n")),"}",
    "type "+program+" = { "+variant+": OsString };","",
    "export class "+type+" extends Struct {",
    "    static "+ctor+"<"+create.t+" extends AsRef<OsStr>>("+create.arg+": "+create.t+"): "+type+" {",
    "        return "+type+"."+create.inner+"({ "+variant+": OsStr.as_ref("+create.arg+").to_owned() });","    }","",
    "    static "+create.inner+"("+param.arg+": "+program+"): "+type+" {",
    "        return new "+type+"({",indent(indent(indent(initial.join("\n")))),"        });","    }","",
    "    "+push+"<"+append.t+" extends AsRef<OsStr>>("+append.arg+": "+append.t+"): "+type+" {",
    "        this."+append.inner+"(OsStr.as_ref("+append.arg+"));","        return this;","    }","",
    "    "+append.inner+"("+write.arg+": OsStr) {","        this."+write.field+".push("+write.arg+".to_owned());","    }","",
    "    "+getter+"(): readonly OsString[] {","        return this."+write.field+";","    }","}","",
  ].join("\n");
  checkSimilarity(scope.id+" arguments",source,ts);
  return ts;
}
