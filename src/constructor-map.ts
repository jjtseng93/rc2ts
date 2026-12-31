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
import {decl,members} from "./receiver-types";
import type {RecordBinding,RecordScope} from "./record-index";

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
  item:string;output:string;base:string;convert:string};

// The called method must consume the mapped items and return precisely the
// slot passed to the sibling. A projected result requires the blanket
// implementation on the item itself, not the fallible specialization.
function collector(ctx:RecordBinding,spec:MappedConstructor){
  const {collect,item,output}=spec,scope=ctx.owner;
  const trait=bodyDeclaration(decl(ctx),{signaturesOnly:true,member:m=>[collect,item,output].includes(m.row[m.start+1])});
  ensure(trait.kind==="trait"&&scope.prelude("Iterator")&&[item,output].every(key=>
    trait.items.filter(q=>q.kind==="type"&&q.name===key&&!q.params.length).length===1),"missing collector slots");
  const methods=trait.items.filter(q=>q.kind==="fn"&&q.name===collect),m=methods[0];
  ensure(methods.length===1&&m.kind==="fn"&&m.receiver?.kind==="owned"&&!m.receiver.mutable&&!m.receiver.type&&
    !m.modifiers.length&&!m.variadic&&m.row.at(-1)===";"&&m.result&&m.args.length===1&&
    m.params.length>=1&&m.params.every(p=>p.kind==="type"&&!p.attrs.length&&!p.default),"unsupported collector method");
  const [it,t]=m.params;
  ensure(it.kind==="type"&&sameRow(m.args[0].type.row,[it.name]),"wrong iterator input");
  if(m.params.length===1){
    ensure(!m.predicates.length&&it.bounds.length===1&&sameRow(it.bounds[0].row,
      ["Iterator","<","Item","=","Self","::",item,">"])&&sameRow(m.result.row,["Self","::",output]),
      "incorrect collector item or output");
    return;
  }
  ensure(m.params.length===2&&t.kind==="type"&&!t.bounds.length&&!it.bounds.length&&m.predicates.length===2&&
    sameRow(m.predicates[0].row,[it.name,":","Iterator","<","Item","=",t.name,">"]),"wrong mapped collection");
  const rule=m.predicates[1].row[2],slot=m.result.row[2],application=scope.find([rule]);
  ensure(application?.kind==="trait"&&application.owner===scope&&application.name===rule&&
    sameRow(m.predicates[1].row,[t.name,":",rule,"<","Self","::",item,",","Self","::",output,">"])&&
    sameRow(m.result.row,[t.name,"::",slot]),"unverified collection projection");
  const assoc=bodyDeclaration(decl(application),{signaturesOnly:true});
  ensure(assoc.kind==="trait"&&assoc.params.length===2&&assoc.items.some(m=>m.kind==="type"&&sameRow(m.row,
    ["type",slot,";"])),"missing collection output");
  const found=scope.source().implementations.filter(d=>{
    const r=d.row,i=r[2],v=r[4],start=r.indexOf("{");
    return sameRow(r.slice(0,start),["impl","<",i,",",v,">",rule,"<",i,",",v,">","for",i])&&
      [...members(r,start)].some(m=>sameRow(m.row,["type",slot,"=",v,";"]));
  });
  ensure(found.length===1,"missing blanket collection result");
}
function mapped(s:RecordScope,m:FnItem,spec:MappedConstructor,param:string){
  const {name,tag,context,collect,item,base,convert}=spec;
  ensure((ident(m.name)===m.name||m.name==="new")&&!["prototype","constructor","__proto__","name","length"].includes(m.name)&&
    m.vis==="pub"&&!m.modifiers.length&&!m.variadic&&!m.receiver&&!m.params.length&&!m.predicates.length&&
    m.attrs.every(a=>metadataAttribute(a))&&m.args.length===3&&m.result&&
    sameRow(m.args[0].type.row,[param])&&sameRow(m.args[1].type.row,[tag,"<",param,">"])&&
    sameRow(m.args[2].type.row,["impl","IntoIterator","<","Item",":","Into","<",param,"::",item,">",">"])&&
    sameRow(m.result.row,[name,"<",param,">"])&&m.body?.length===2&&s.prelude("Into")&&s.prelude("IntoIterator")&&
    s.prelude("Iterator"),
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
  const bases:{param:string;method:FnItem}[]=[];
  for(const d of s.source().implementations){
    const at=d.row.indexOf("{"),param=d.row[2];
    if(!sameRow(d.row.slice(0,at),["impl","<",param,":",spec.context,">",spec.name,"<",param,">"]))continue;
    for(const raw of members(d.row,at)){
      const header=raw.row.slice(raw.start,raw.row.indexOf("{"));
      if(header[0]!=="fn")continue;
      if(header[1]===spec.base){
        const method=bodyDeclaration(raw,{signaturesOnly:true});
        if(method.kind==="fn")bases.push({param,method});
        continue;
      }
      if(!header.includes(spec.tag)||!header.includes("IntoIterator"))continue;
      const m=bodyDeclaration(raw);
      ensure(m.kind==="fn"&&!found,"overlapping mapped constructor");
      collector(ctx,spec);
      found={method:m.name,source:m.row.join(" "),code:mapped(s,m,spec,param)};
    }
  }
  if(found){
    ensure(bases.length===1,"missing or ambiguous sibling constructor");
    const {param,method:m}=bases[0];
    ensure(m.vis==="pub"&&!m.params.length&&!m.predicates.length&&!m.modifiers.length&&!m.variadic&&
      !m.receiver&&m.args.length===3&&m.result&&m.row.at(-1)==="}"&&m.attrs.every(a=>metadataAttribute(a))&&
      sameRow(m.args[0].type.row,[param])&&sameRow(m.args[1].type.row,[spec.tag,"<",param,">"])&&
      sameRow(m.args[2].type.row,[param,"::",spec.output])&&sameRow(m.result.row,[spec.name,"<",param,">"]),
      "invalid sibling constructor");
  }
  return found;
}
