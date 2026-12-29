// The constructor is used both by dependent test crates and by the
// original symbol record. Validate one implementation for both paths.
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {Declaration,RecordBinding,RecordIndex} from "./record-index";
import {members} from "./receiver-types";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";
import {substitute} from "./visitor-walker";

function distinct(ids:Row){
  need(new Set(ids.map(typeName)).size===ids.length,"overlapping symbol constructor names");
}

export function symbolConstructor(ctx:RecordIndex,b:RecordBinding,fn:string,debug:boolean,compat:string,
                                  source?:{record:Declaration;impl:Declaration}){
  const {owner,name}=b,{items,uses,implementations:all}=owner.source();
  const d=source?.record??items.get(name),implementations=source?[source.impl]:all;
  const u=uses.find(r=>shape(r,"use rustc_span::{Symbol,sym};"));
  need(u&&d&&d.vis==="pub"&&owner.primitive("str")&&["Some","None","Option","cfg"].every(x=>owner.prelude(x))&&
    !owner.macro(["cfg"]),"symbol constructor");
  const sym=owner.find(["Symbol"]);
  need(sym?.symbolType&&ctx.scope.find(["Symbol"])?.owner===sym.owner,"interned symbol identity");
  signature(sym.owner,"pub fn intern(str:&str)->Self{with_session_globals(|session_globals|session_globals.symbol_interner.intern_str(str))}");
  const traits=new Set<string>();
  for(const attr of d.attrs){
    need(attr[0]==="derive"&&attr[1]==="("&&groupEnd(attr,1)===attr.length,"symbol record derive");
    for(const row of parts(attr.slice(2,-1))){
      const id=row[0];
      need(row.length===1&&!traits.has(id),"symbol record trait");
      traits.add(id);
      if(["Copy","Clone","Debug","Eq","Hash","PartialEq","Ord","PartialOrd"].includes(id)&&owner.prelude(id))continue;
      const derive=binding(owner,id,"macro").owner;
      need(derive.id==="rustc_macros"&&["StableHash","Encodable","Decodable"].includes(id),"unresolved derive");
      signature(derive,id==="StableHash"?"decl_derive!([StableHash,attributes(stable_hash)]=>stable_hash::stable_hash_derive)":
        "decl_derive!(["+id+"]=>serialize::"+id.toLowerCase()+"_derive)");
    }
  }
  need(traits.has("PartialEq")&&traits.has("Debug"),"structural equality");
  const a:Capture={name,fn};
  requireShape(d.row.slice(d.start),"struct @name {pub @tool:Option<Symbol>,pub @field:Symbol,}",a);
  const methods=implementations.filter(m=>!m.attrs.length&&shape(m.row.slice(0,3),"impl @name {",{name}))
    .flatMap(m=>[...members(m.row,2)]).filter(d=>!d.attrs.length&&d.vis==="pub"&&d.row[d.start+1]===fn)
    .map(d=>d.row.slice(d.start));
  need(methods.length===1,"associated string constructor");
  const row=methods[0].slice(),strings:Row=[];
  for(let i=0;i<row.length;i++){
    const value=stringToken(row[i]);
    if(value!==undefined){strings.push(value);row[i]="text";}
  }
  need(strings.length===2&&!/[{}]/.test(strings[0]),"simple panic and delimiter");
  requireShape(row,`fn @fn(@input:&str)->@name{
    if @input.is_empty(){
      if cfg!(debug_assertions){rustc_span::bug!(text)}
      else {return @name{@tool:None,@field:sym::@empty};}
    }
    if let Some((@left,@right))=@input.split_once(text){
      @name{@tool:Some(Symbol::intern(@left)),@field:Symbol::intern(@right)}
    }else{@name{@tool:None,@field:Symbol::intern(@input)}}
  }`,a);
  distinct(["Symbol","sym","str","Some","None","record","Option","debug_assertions","rustc_span",name,a.input,a.left,a.right]);
  distinct([a.tool,a.field]);
  const empty=owner.find(["sym",a.empty])?.symbolValue,bug=owner.find(["rustc_span","bug"]);
  need(empty!==undefined&&bug?.kind==="macro"&&bug.owner.id==="rustc_span::macros","failure path");
  signature(bug.owner,"$crate::macros::bug_impl(None,std::format_args!($($arg)+),Location::caller())");
  const alias=ctx.relative(owner,"str").split("/").at(-1)!;
  // A projection has no other methods to constrain its Native object shape.
  const method=(projection:boolean)=>substitute(`    @fn(@input: str): @name {
        if (str(@input).is_empty()) {
            if (debug_assertions) {
                rustc_span.bug(MESSAGE);
            } else {
                return ${projection?"record(":""}{ @tool: None, @field: sym.@empty }${projection?")":""};
            }
        }
        let [@left, @right] = str(@input).split_once(SEPARATOR);
        if (@right != null) {
            return ${projection?"record(":""}{ @tool: Some(Symbol.intern(@left)), @field: Symbol.intern(@right) }${projection?")":""};
        } else {
            return ${projection?"record(":""}{ @tool: None, @field: Symbol.intern(@input) }${projection?")":""};
        }
    }`,a).replace(/MESSAGE|SEPARATOR/g,id=>JSON.stringify(strings[id==="MESSAGE"?0:1]));
  const ts='import { Symbol, sym, str, Option, Some, None, debug_assertions, rustc_span, record } from "./'+alias+'";\n'+substitute(`
export type @name = { @tool: Option<Symbol>, @field: Symbol }
export const @name = {
`,a)+method(true)+"\n};\n";
  checkSimilarity(owner.id+"::"+name+"::"+fn,[...u,...d.row,"impl",name,"{","pub",...methods[0],"}"].join(" "),ts);
  const imports=[
    'import { bug } from '+JSON.stringify(compat)+';',
    'export { Symbol, str, Option, Some, None, record } from '+JSON.stringify(compat)+';',
    'export const rustc_span = { bug };',
    'export const debug_assertions = '+debug+';',
    'export const sym = { '+typeName(a.empty)+': '+JSON.stringify(empty)+' };',""
  ].join("\n");
  return {ts,method:method(false),imports,tool:a.tool,field:a.field};
}
