// Translate an in-place retain_mut whose predicate borrows the current
// item. A default accumulator may be transferred in either branch and
// finally drained into a field after the last retained item.
import type {RecordBinding,Declaration} from "./record-index";
import {metadataAttribute} from "./item-attributes";
import {functionHeader,parts,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {MethodSyntax} from "./method-syntax";
import {implementations} from "./receiver-inputs";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import {availableMethods,storageShape} from "./shared-storage";
import {CollectionTypes,type ElementType} from "./collection-types";
import {fieldsOf,constructorParams,fieldValues,elementProjection} from "./collection-element";

type Elements=ReturnType<typeof elementProjection>;
type RecordLayout=ReturnType<typeof fieldsOf>;
const flat=(r:Row)=>r.join(" ");

function predicate(env:CollectionTypes,vars:Set<string>,d:Declaration){
  const {row}=d;
  const h=functionHeader(row,d.start);
  if(!h||h.result.length||h.params.length!==2||flat(h.params[0])!=="& mut self"||
     h.generics.length!==1||h.generics[0].length!==1||h.predicates.length!==1||!env.scope.prelude("FnMut")||
     d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("invalid retaining method");
  const key=typeName(h.generics[0][0]),param=new MethodSyntax(h.params[1]),bound=new MethodSyntax(h.predicates[0]);
  param.need("mut");
  const fn=typeName(param.take());
  param.need(":",key);
  param.done();
  bound.need(key,":","FnMut");
  const arg=env.read(bound.group("("),vars);
  bound.need("->","bool");
  bound.done();
  if(!env.scope.primitive("bool")||arg.borrow!=="shared"||!arg.binding||arg.binding.kind!=="struct")
    throw SyntaxError("expected borrowed record predicate");
  const signature=typeName(h.name)+"<"+key+" extends (item: Readonly<"+arg.text+">) => "+env.host("bool")+">("+fn+": "+key+")";
  return {fn,arg,signature,body:new MethodSyntax(row.slice(h.body+1,-1))};
}

function retain(env:CollectionTypes,layout:RecordLayout,elem:Elements,d:Declaration){
  const {body,fn,arg,signature}=predicate(env,layout.shape.params,d);
  body.need("let","mut");
  const acc=typeName(body.take());
  body.need("=");
  const init=typeName(body.take());
  body.need("::","default","(",")",";","self",".");
  const sequence=body.take(),vec=layout.fields.get(sequence);
  if(vec?.storage!=="ThinVec"||vec.args[0].text!==arg.text||vec.args[0].binding?.owner!==arg.binding!.owner)
    throw SyntaxError("predicate must receive elements of this vector");
  body.need(".","retain_mut","(","|");
  const item=typeName(body.take());
  body.need("|");
  const closure=new MethodSyntax(body.group("{"));
  body.need(")",";");
  closure.need("let");
  const flag=typeName(closure.take());
  if(new Set([fn,item,flag,acc,init]).size!==5)throw SyntaxError("shadowed retention binding");
  closure.need("=",fn,"(",item,")",";","if",flag);
  const yes=new MethodSyntax(closure.group("{"));
  closure.need("else");
  const no=new MethodSyntax(closure.group("{"));
  closure.need(flag);
  closure.done();
  let carry:ElementType|undefined;
  const check=(slot:string,op:string)=>{
    const t=elem.fields.get(slot),info=elem.defaults.get(slot),action=info?.ops.get(op);
    if(!t||!info||!action||!["append","prepend"].includes(action.effect)||t.name!==init||
       carry&&carry.text!==t.text)throw SyntaxError("unknown mutable transfer "+op);
    carry=t;
    return t;
  };
  function transfer(block:MethodSyntax){
    const target=block.take();
    if(target===item){
      block.need(".");
      const key=block.take();
      block.need(".");
      const op=block.take();
      check(key,op);
      block.need("(","&","mut",acc,")",";");
      block.done();
      return item+"."+key+"."+op+"("+acc+");";
    }
    if(target!==acc)throw SyntaxError("invalid receiving variable");
    block.need(".");
    const op=block.take();
    block.need("(","&","mut",item,".");
    const key=block.take();
    check(key,op);
    block.need(")",";");
    block.done();
    return acc+"."+op+"("+item+"."+key+");";
  }
  const keep=transfer(yes),removed=transfer(no);
  body.need("self",".");
  const tail=body.take(),t=layout.fields.get(tail);
  body.need(".");
  const after=body.take();
  body.need("(","&","mut",acc,")",";");
  body.done();
  if(!t||!carry||carry.text!==t.text||carry.binding?.owner!==t.binding?.owner)
    throw SyntaxError("unexpected trailing storage field");
  const slot=[...elem.defaults.keys()].find(k=>elem.fields.get(k)?.text===t.text);
  if(!slot)throw SyntaxError("unknown accumulation type");
  check(slot,after);
  const args=t.args.length?"<"+t.args.map(t=>t.text).join(", ")+">":"";
  const ts=[signature+" {","    let "+acc+" = "+init+".default"+args+"();",
    "    this."+sequence+".retain_mut("+item+" => {",
    "        let "+flag+" = "+fn+"("+item+");","        if ("+flag+") {","            "+keep,
    "        } else {","            "+removed,"        }","        return "+flag+";","    });",
    "    this."+tail+"."+after+"("+acc+");","}"].join("\n");
  return {ts,sequence,tail,item,arg};
}

export function retainingInput(env:CollectionTypes,b:RecordBinding,method:string,select:(b:RecordBinding)=>void){
  for(const {row,open,trait} of implementations(b)){
    if(trait.length)continue;
    for(const d of members(row,open)){
      if(d.row[d.start]!=="fn"||d.row[d.start+1]!==method)continue;
      const h=functionHeader(d.row,d.start),type=h?.predicates[0];
      if(!type||flat(type.slice(1,5))!==": FnMut ( &")throw SyntaxError("expected FnMut taking a reference");
      const el=env.scope.find([type[5]]);
      if(el?.kind!=="struct")throw SyntaxError("expected a record element");
      select(el);
      const input=predicate(env,storageShape(b).params,d);
      const layout=fieldsOf(env,b);
      return {layout,method:d,head:flat(row.slice(0,open)),b:input.arg.binding!};
    }
  }
  throw SyntaxError("unverified callable "+method);
}
export function retainedRecord(env:CollectionTypes,b:RecordBinding,info:ReturnType<typeof retainingInput>,elem:Elements){
  const {layout,head}=info,{fields,shape}=layout,name=typeName(b.name),key=name+shape.key;
  const retention=retain(env,layout,elem,info.method);
  const possible=availableMethods(b),constructors=new Map<string,{ts:string;params:ElementType[];d:Declaration}>();
  function readInputs(fn:NonNullable<ReturnType<typeof possible.get>>["fn"]){
    const result=env.read(fn.result,shape.params);
    if(result.borrow||result.text!==key)throw SyntaxError("unsupported factory result");
    const {signature,inputs}=constructorParams(env,shape.params,fn);
    return {inputs,start:"static "+fn.name+shape.key+"("+signature+"): "+key+" {"};
  }
  for(const {fn,head:h} of possible.values()){
    if(h!==head||fn.receiver||fn.body![1]!=="{"||fn.result[0]!==name)continue;
    const {inputs,start}=readInputs(fn),{values,defaults}=fieldValues(fn,name,fields,inputs);
    if([...fields.keys()].some((n,i)=>[...values.keys()][i]!==n)||defaults.size!==1||!defaults.has(retention.tail))
      throw SyntaxError("unexpected mutation during construction");
    const ts=[start,"    return new "+name+"("+[...values.values()].join(", ")+");","}"].join("\n");
    constructors.set(fn.name,{ts,params:[...inputs.values()],d:fn.decl});
  }
  if(!constructors.size)throw SyntaxError("missing collection constructor");
  for(const {fn,head:h}of possible.values()){
    const r=fn.body!;
    if(h!==head||fn.receiver||r[0]!==name||r[1]!=="::"||fn.result[0]!==name)continue;
    const target=constructors.get(r[2]);
    if(!target)continue;
    const {inputs,start}=readInputs(fn),unused=new Set(inputs.keys());
    const body=new MethodSyntax(r);
    body.need(name,"::",r[2]);
    const actual=parts(body.group("("),true);
    body.done();
    if(actual.length!==target.params.length)throw SyntaxError("constructor arity");
    const args=target.params.map((t,i)=>{
      const a=actual[i];
      if(t.storage==="ThinVec"&&flat(a)===t.name+" :: new ( )")return t.name+".new()";
      if(a.length!==1||inputs.get(a[0])?.text!==t.text||!unused.delete(a[0]))throw SyntaxError("constructor forwarding");
      return a[0];
    });
    if(unused.size)throw SyntaxError("unused forwarding argument");
    const ts=[start,"    return "+name+"."+r[2]+"("+args.join(", ")+");","}"].join("\n");
    constructors.set(fn.name,{ts,params:[...inputs.values()],d:fn.decl});
  }
  const ts=["export class "+key+" {","    constructor("+
    [...fields].map(([k,t])=>"public "+k+": "+t.text).join(", ")+") {}"];
  const source=[flat(shape.d.row),head+" {"];
  for(const k of possible.keys()){
    const item=constructors.get(k);
    if(!item)continue;
    source.push(flat(item.d.row));
    ts.push(indent(item.ts));
  }
  source.push(flat(info.method.row),"}");
  ts.push(indent(retention.ts),"}");
  return {source:source.join("\n"),ts:ts.join("\n"),retention};
}
