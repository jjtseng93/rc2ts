// A by-value trait method can exhaustively convert a local unit enum to
// a tuple variant. Resolve both sides before emitting a constructor. The
// vN key is the declaration ordinal, as in tupleObject, never arm order.
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {decl,members,method} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName,typeName,variants} from "./record-fields";
import type {RecordBinding,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {builtin} from "./record-schema";
import {groupEnd} from "./rust";
import {readDirective,type Directives,type Use} from "./use";

function imported(scope:RecordScope,uses:Use[],id:string,kind:string){
  const [u,other]=uses.filter(u=>!u.glob&&u.local===id);
  const b=u&&scope.find(u.path);
  if(!u||other||u.vis||u.extern||u.selfImport||!b?.owner.local||b.kind!==kind||!sameBinding(scope.find([id]),b))
    throw SyntaxError("unverified conversion import "+id);
  return b;
}
function body(b:RecordBinding){
  const {row,start}=decl(b);
  if(row[start+2]!=="{"||groupEnd(row,start+2)!==row.length)throw SyntaxError("expected non-generic declaration");
  return row.slice(start+2);
}
function signature(trait:RecordBinding,name:string,result:RecordBinding){
  let found=false;
  for(const d of members(body(trait),0)){
    const m=method(d);
    if(!m)throw SyntaxError("unknown trait item");
    if(m.name!==name){
      if(!m.body)throw SyntaxError("missing trait method");
      continue;
    }
    if(found||d.attrs.length||!shape(d.row,"fn @name(self) -> @result;",{name})||
       !sameBinding(trait.owner.find(m.result),result))throw SyntaxError("trait result mismatch");
    found=true;
  }
  if(!found)throw SyntaxError("missing trait declaration");
}
function convert(tokens:Row,start:number,scope:RecordScope,uses:Use[],units:Row){
  const trait=typeName(tokens[start]),target=typeName(tokens[start+2]);
  const owner=scope.find([target]);
  if(owner?.kind!=="enum"||owner.owner!==scope||owner.name!==target)return;
  const end=groupEnd(tokens,start+3);
  const raw=tokens.slice(start+3,end),comments=raw.filter(t=>t.startsWith("//"));
  const [d,other]=members(raw.filter(t=>!t.startsWith("//")),0);
  const m=d&&method(d);
  if(!m?.body||other||d.attrs.length||d.vis||m.result.length!==1||
     m.signature!=="fn "+m.name+" ( self ) -> "+m.result[0]+";")return;
  const result=typeName(m.result[0]),output=imported(scope,uses,result,"enum");
  // Only direct private imports, used exclusively in this implementation,
  // can be replaced by a local constructor and a method table.
  for(const id of [trait,result]){
    const outside=tokens.filter((t,j)=>(j<start||j>=end)&&(t===id||t==="r#"+id));
    if(outside.length!==1)return;
  }
  signature(imported(scope,uses,trait,"trait"),memberName(m.name),output);
  const inputs=variants(body(owner).slice(1,-1));
  if([...inputs.values()].some(v=>v.tuple||v.fields)||[...inputs.keys()].join(" ")!==units.join(" "))return;
  const outputs=variants(body(output).slice(1,-1));
  const local:Directives={uses:[],modules:[]};
  const i=readDirective(m.body,0,local),[u]=local.uses;
  if(!u||local.uses.length!==1||u.glob||u.vis||u.extern||u.selfImport||
    [trait,target,result,"_","Self"].includes(u.local))return;
  const cow=scope.find(u.path);
  if(!cow||builtin(cow)!=="Cow")return;
  const match=m.body.slice(i);
  if(match[0]!=="match"||match[1]!=="self"||match[2]!=="{"||groupEnd(match,2)!==match.length)return;
  const arms:Row=[],constructors=new Map<string,string>();
  for(const arm of parts(match.slice(3,-1),true)){
    const names=shape(arm.slice(0,-3),"@source::@key => @result::@ctor(@cow::Borrowed(",{result,cow:u.local});
    if(!names||![target,"Self"].includes(names.source)||!inputs.delete(names.key)||arm.slice(-2).join("")!=="))")return;
    const {key,ctor}=names,text=stringToken(arm.at(-3)!),fields=outputs.get(ctor)?.tuple;
    if(text===undefined||fields?.length!==1||!shape(fields[0],"@cow<'static,str>")||
       !output.owner.primitive("str")||output.owner.find([fields[0][0]])?.external!==cow.external)return;
    const v="v"+[...outputs.keys()].indexOf(ctor);
    constructors.set(ctor,"    "+ctor+"("+v+": Cow<string>) { return { "+v+" }; },");
    arms.push("            case "+target+"."+key+": return "+result+"."+ctor+"(Cow.Borrowed("+JSON.stringify(text)+"));");
  }
  if(inputs.size)return;
  const code=[...comments,"const "+result+" = {",...constructors.values(),"};",
    "export const "+trait+" = {","    "+m.name+"(self: "+target+") {","        switch (self) {",
    ...arms,"        }","    },","};"].join("\n");
  return {end,code,consumed:[trait,result]};
}
export function enumTraitConversion(tokens:Row,start:number,scope:RecordScope,uses:Use[],units:Row){
  try{return convert(tokens,start,scope,uses,units);}
  catch(error){if(!(error instanceof SyntaxError))throw error;}
}
