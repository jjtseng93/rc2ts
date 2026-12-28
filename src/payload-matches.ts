// Exhaustive inherent matches on a data enum defined in another module.
// Keep the receiver boundary used by input-module. No prototype mutation.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {attributes,type Declaration,type RecordBinding,type RecordIndex} from "./record-index";
import {typeName,memberName,pathAt,variants} from "./record-fields";
import {enumAttribute} from "./record-schema";
import {unitEnum} from "./unit-enum";
import {members,method,type Method} from "./receiver-types";
import {itemEnd} from "./rust";
import {readDirective,visibility,type Directives} from "./use";
import {indent} from "./record-code";
import type {Row} from "./item-syntax";
import {matchRows} from "./record-repetitions";
import {sameBinding} from "./input-shapes";
import {payloadCases,payloadProjection} from "./payload-inputs";
import {PayloadArms,tupleBinding} from "./payload-arms";

function parse(input:Row){
  const row:Row=[],comments:{at:number;text:string}[]=[];
  for(const t of input){
    if(t.startsWith("//"))comments.push({at:row.length,text:t});
    else row.push(t);
  }
  let at=0;
  const notes=(end:number)=>{
    const lines:Row=[];
    while(at<comments.length&&comments[at].at<end)lines.push(comments[at++].text);
    return lines;
  };
  const uses:Directives={uses:[],modules:[]},local=new Map<string,Set<string>>(),decls:string[]=[];
  for(let i=0;i<row.length;){
    const {attrs,end}=attributes(row,i),k=visibility(row,end).end,last=itemEnd(row,k);
    if(last<=k)return;
    if(row[k]==="use"&&i===k&&!local.size){
      if(readDirective(row,i,uses)!==last)return;
      decls.push(...notes(last));
    }else if(row[k]==="enum"&&row[k+2]==="{"&&row[end]==="pub"&&k===end+1){
      if(!attrs.every(a=>enumAttribute(a,true)))return;
      const name=typeName(row[k+1]),choices=[...variants(row.slice(k+3,last-1)).values()];
      if(local.has(name)||choices.some(v=>v.tuple||v.fields))return;
      local.set(name,new Set(choices.map(v=>v.name)));
      decls.push(...notes(last),...attrs.map(a=>attributeComment(["#","[",...a,"]"])),
        unitEnum(name,choices.map(v=>({name:v.name,docs:[]}))));
    }else if(row[k]==="impl"&&k===end&&last===row.length&&row[k+2]==="{"&&uses.uses.length===1){
      const [u]=uses.uses,owner=typeName(row[k+1]);
      if(u.local!==owner||u.glob||u.selfImport||u.vis||u.extern||local.has(owner)||attrs.some(a=>!metadataAttribute(a)))return;
      return {row,owner,u,local,decls,notes,open:k+2};
    }else return;
    i=last;
  }
}
type Module=NonNullable<ReturnType<typeof parse>>;

function readBody(fn:Method,m:Module,result:string){
  const body=fn.body!,globs=new Set<string>(),uses:Directives={uses:[],modules:[]};
  let i=0;
  while(body[i]==="use"){
    const j=readDirective(body,i,uses);
    if(!j||j<=i)throw SyntaxError("invalid match import");
    i=j;
  }
  for(const u of uses.uses){
    const [target]=u.path;
    if(!u.glob||u.vis||u.path.length!==1||globs.has(target)||
       target!==m.owner&&(target!==result||!m.local.has(target)))
      throw SyntaxError("unverified match import "+target);
    globs.add(target);
  }
  const rows=matchRows(body.slice(i),2);
  if(body[i+1]!=="self"||!rows?.length)throw SyntaxError("expected a receiver match");
  return {rows,globs,offset:i+3};
}

function translate(m:Module,ctx:RecordIndex,constructor?:(spec:string)=>void){
  const {scope}=ctx,{row,owner,u,open,notes}=m,root=scope.find(u.path);
  if(!root||root.owner===scope||root.kind!=="enum"||!sameBinding(scope.find([owner]),root)||
     root.owner.id.split("::")[0]!==scope.id.split("::")[0])return;
  const cases=payloadCases(root);
  if(![...cases.values()].some(v=>v.fields||v.tuple))return;
  const arms=new PayloadArms(ctx,root),tables:Row=[],methods:Row=[],used=new Set<string>();
  const mixed=[...cases.values()].some(v=>!v.tuple&&!v.fields);
  const tag=mixed?'typeof self === "number" ? self : self.tag':"self.tag";
  const bound=new Set(["impl","Object","Map","self","bool","tag",owner,...m.local.keys()]);
  if(bound.size!==7+m.local.size)throw SyntaxError("conflicting payload imports");
  const aliases=new Map<string,string>();
  function render(d:Declaration,start:number){
    const fn=method(d),name=typeName(fn?.name??"");
    if(!fn?.body||d.vis!=="pub"||fn.receiver!=="shared"||fn.params.length||fn.generics.length||
       fn.predicates.length||d.row[d.start]!=="fn"||fn.result.length!==1||bound.has(name)||
       d.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("unsupported match method "+name);
    bound.add(name);
    const rustType=fn.result[0],values=m.local.get(rustType),isBool=rustType==="bool"&&scope.primitive("bool");
    const result=isBool?"boolean":rustType;
    if(!values&&!isBool)throw SyntaxError("unresolved match result "+result);
    if(values)used.add(result);
    const {rows,offset,globs}=readBody(fn,m,result);
    const bodyAt=start+d.row.length-fn.body.length-1;
    const docs=notes(bodyAt),left=new Map(cases),constants:string[]=[],dynamic:string[]=[];
    let at=bodyAt+offset;
    for(const {pattern,expr} of rows){
      const {path,end}=pathAt(pattern),variant=memberName(path.at(-1)!),v=left.get(variant);
      const prefix=path.length===1?globs.has(owner):path.length===2&&[owner,"Self"].includes(path[0]);
      if(!prefix||!v||globs.has(result)&&values?.has(variant)&&path.length===1)
        throw SyntaxError("unknown or repeated pattern "+variant);
      left.delete(variant);
      const slot=tupleBinding(v,pattern.slice(end)),before=notes(at+1);
      at+=pattern.length+1;
      at+=expr.length+(row[at]==="{"?2:0);
      if(row[at]===",")at++;
      if(slot){
        if(!isBool||!v.tuple||globs.has(owner)&&cases.has(slot.local))
          throw SyntaxError("invalid payload binding "+slot.local);
        dynamic.push(...before,arms.branch(v,slot,expr));
        continue;
      }
      const key=expr.at(-1)!;
      let value=key;
      if(isBool){
        if(expr.length!==1||!["true","false"].includes(key))throw SyntaxError("expected a literal bool");
      }else{
        if(!values!.has(key))throw SyntaxError("unknown result variant "+key);
        if(expr.length===1&&globs.has(result)&&!(globs.has(owner)&&cases.has(key))){
          typeName(key);
          if(aliases.has(key)&&aliases.get(key)!==result)throw SyntaxError("ambiguous result variant "+key);
          aliases.set(key,result);
        }else if(expr.length===3&&expr[0]===result&&expr[1]==="::")value=result+"."+key;
        else throw SyntaxError("unresolved result path "+expr.join(" "));
      }
      constants.push(...before,variant+": ["+v.tag+", "+value+"],");
    }
    if(left.size)throw SyntaxError("missing payload cases "+[...left.keys()].join(", "));
    if(!constants.length)throw SyntaxError("expected literal match branches");
    constants.push(...notes(start+d.row.length));
    tables.push("const "+name+" = new Map<number, "+result+">(Object.values(Object.freeze({\n"+
      indent(constants.join("\n"))+"\n} as const)));");
    const lines:string[]=[];
    if(dynamic.length){
      const code="switch (self.tag) {\n"+indent(dynamic.join("\n"))+"\n}";
      lines.push(mixed?'if (typeof self !== "number") {\n'+indent(code)+"\n}":code);
    }
    lines.push("return "+name+".get(tag)!;");
    methods.push([...docs,name+"(): "+result+" {",indent(lines.join("\n")),"}"].join("\n"));
  }
  let offset=open+1;
  for(const item of members(row,open)){render(item,offset);offset+=item.row.length;}
  if(!methods.length||used.size!==m.local.size)throw SyntaxError("unconsumed match declaration");
  for(const key of [...arms.enums.keys(),...aliases.keys()]){
    if(bound.has(key))throw SyntaxError("conflicting match names "+key);
    bound.add(key);
  }
  const p=payloadProjection(ctx,root,cases,arms.observed,arms.receivers,m.local.keys().next().value);
  arms.contracts.publish();
  const spec=ctx.provide(root.owner,root.name+".variants",p.ts);
  constructor?.(spec);
  const binding=root.name===owner?owner:root.name+" as "+owner;
  const imports=['import type { '+binding+' } from '+JSON.stringify(spec)+';'];
  for(const [type,path]of arms.enums)imports.push("import { "+type+" } from "+JSON.stringify(path)+";");
  const names:Row=[];
  for(const type of m.local.keys()){
    const selected=[...aliases].filter(([,e])=>e===type).map(([name])=>name);
    if(selected.length)names.push("const { "+selected.join(", ")+" } = "+type+";");
  }
  const factory="export function impl(self: "+owner+") {\n    const tag = "+tag+";\n    return {\n"+indent(indent(methods.join(",\n")))+"\n    };\n}";
  return [...imports,"",...m.decls,"",...names,...tables,"",factory,...notes(Infinity),""].join("\n");
}

export function payloadMatches(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("impl")||!tokens.includes("use")||!tokens.some((t,i)=>t==="match"&&tokens[i+1]==="self"))return;
  const m=parse(tokens);
  if(m)return translate(m,index());
}

// Reuse the constructor table selected by an exhaustive method, including
// its payload receiver slots. Resolve the method's own use and all variant
// imports in its original scope even when the constructor user comes first.
function constructorOwner(type:RecordBinding){
  const candidates=[];
  for(const scope of type.owner.implementations(type.name)){
    if(!scope.local||scope===type.owner)continue;
    const plan=parse(scope.source().tokens);
    if(plan&&sameBinding(scope.find(plan.u.path),type))candidates.push({scope,plan});
  }
  if(candidates.length!==1)throw SyntaxError("missing or ambiguous enum constructor owner "+type.name);
  return candidates[0];
}

export function payloadMethod(ctx:RecordIndex,type:RecordBinding,name:string){
  const {scope,plan}=constructorOwner(type);
  const provider=ctx.load(scope),methods=[...members(plan.row,plan.open)].map(d=>method(d)).filter(x=>x?.name===name);
  const fn=methods[0];
  if(methods.length!==1||!fn||fn.receiver!=="shared"||fn.params.length||fn.result.join("")!=="bool"||
    !scope.primitive("bool")||!ctx.scope.accessible(scope,fn.decl.vis)||!provider||
    !provider.includes("\nexport function impl(self: "+plan.owner+") {")||
    !provider.includes("\n        "+memberName(name)+"(): boolean {"))
    throw SyntaxError("unresolved boolean method "+name);
  return ctx.link(scope);
}

export function constructorTable(ctx:RecordIndex,type:RecordBinding){
  const {scope,plan}=constructorOwner(type);
  let spec:string|undefined;
  translate(plan,{...ctx,scope},module=>{spec=module;});
  if(!spec)throw SyntaxError("unsupported constructor table "+type.name);
  return spec;
}
