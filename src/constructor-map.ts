// A second constructor can turn an IntoIterator into an argument list
// and call another constructor. Preserve both the iterator's current
// position and the point at which each Into conversion is evaluated.
import {bodyDeclaration,type FnItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import type {Expr} from "./body-syntax";
import {ident} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import type {RecordScope} from "./record-index";

function path(e:Expr,expected:Row){
  return e.kind==="path"&&!e.path.qualifier&&e.path.args.every(a=>!a.length)&&sameRow(e.path.segments,expected);
}
function value(m:FnItem,i:number){
  const a=m.args[i],p=a.pattern;
  ensure(!a.attrs.length&&p.kind==="binding"&&!p.mutable&&!p.byRef&&!p.sub&&!p.pinned&&
    ident(p.name)===p.name,"invalid mapping constructor argument");
  return p.name;
}
export type MappedConstructor={name:string;tag:string;context:string;collect:string;
  item:string;base:string;convert:string};
function mapped(s:RecordScope,m:FnItem,spec:MappedConstructor,param:string){
  const {name,tag,context,collect,item,base,convert}=spec;
  ensure((ident(m.name)===m.name||m.name==="new")&&!["prototype","constructor","__proto__","name","length"].includes(m.name)&&
    m.vis==="pub"&&!m.modifiers.length&&!m.variadic&&!m.receiver&&!m.params.length&&!m.predicates.length&&
    m.attrs.every(a=>metadataAttribute(a))&&m.args.length===3&&m.result&&
    sameRow(m.args[0].type.row,[param])&&sameRow(m.args[1].type.row,[tag,"<",param,">"])&&
    sameRow(m.args[2].type.row,["impl","IntoIterator","<","Item",":","Into","<",param,"::",item,">",">"])&&
    sameRow(m.result.row,[name,"<",param,">"])&&m.body?.length===2&&s.prelude("Into")&&s.prelude("IntoIterator"),
    "unverified constructor inputs");
  const cx=value(m,0),kind=value(m,1),args=value(m,2),[bind,tail]=m.body;
  ensure(new Set([cx,kind,args,args+"_","into",name,"IntoIterator","Into"]).size===8&&bind.kind==="let"&&
    !bind.attrs.length&&!bind.annotation&&!bind.otherwise&&sameRow(bind.pattern,[args])&&bind.value?.kind==="call",
    "expected collected argument shadow");
  const call=bind.value;
  ensure(call.callee.kind==="field"&&call.callee.key===collect&&!call.callee.types.length&&
    path(call.callee.base,[cx])&&call.args.length===1,"unverified collection operation");
  const mapping=call.args[0];
  ensure(mapping.kind==="call"&&mapping.callee.kind==="field"&&!mapping.callee.types.length&&
    mapping.callee.key==="map"&&mapping.args.length===1&&path(mapping.args[0],["Into","into"]),
    "unverified iterator conversion");
  const source=mapping.callee.base;
  ensure(source.kind==="call"&&!source.args.length&&source.callee.kind==="field"&&!source.callee.types.length&&
    source.callee.key==="into_iter"&&path(source.callee.base,[args]),"unverified mapped source");
  ensure(tail.kind==="expr"&&!tail.attrs.length&&!tail.semi&&tail.value.kind==="call"&&
    path(tail.value.callee,["Self",base])&&tail.value.args.length===3&&
    tail.value.args.every((a,i)=>path(a,[[cx,kind,args][i]])),"unverified constructor delegation");
  return `    static ${m.name}<I extends ${context}>(${cx}:I,${kind}:${tag}<I>,${args}:IntoIterator<Into<I["${item}"]>>,into:${convert}<I>):ty.${name}<I>{
        const ${args}_=${cx}.${collect}(new IntoIterator(${args}).map(Into.into))
        return ${name}.${base}(${cx},${kind},${args}_,into)
    }
`;
}
export function mappedConstructor(s:RecordScope,spec:MappedConstructor){
  const target=s.find([spec.name]),ctx=s.find([spec.context]);
  ensure(target&&ctx?.kind==="trait"&&s.find([spec.tag])?.kind==="enum","unresolved mapping inputs");
  let found:{method:string;source:string;code:string}|undefined;
  for(const d of s.source().implementations){
    const at=d.row.indexOf("{"),param=d.row[2];
    if(!sameRow(d.row.slice(0,at),["impl","<",param,":",spec.context,">",spec.name,"<",param,">"]))continue;
    for(const raw of members(d.row,at)){
      const header=raw.row.slice(raw.start,raw.row.indexOf("{"));
      if(header[0]!=="fn"||header[1]===spec.base||!header.includes(spec.tag)||!header.includes("IntoIterator"))continue;
      const m=bodyDeclaration(raw);
      ensure(m.kind==="fn"&&!found,"overlapping mapped constructor");
      found={method:m.name,source:m.row.join(" "),code:mapped(s,m,spec,param)};
    }
  }
  return found;
}
