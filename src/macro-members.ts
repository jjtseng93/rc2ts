// Empty macro invocations can insert an associated method declaration in
// one trait and its implementation in many impls. Keep the marker class
// in the module that owns the Rust unit struct. A class-private brand
// keeps an arbitrary empty object from satisfying its return contract.
import {readFileSync} from "node:fs";
import {bodyDeclaration,bodyDeclarations,type FnItem,type Item,type TraitItem,type ImplItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import {importRules} from "./macro-imports";
import {attributeComment,metadataAttribute} from "./item-attributes";
import {declaration,recordDeclarations,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {groupEnd,identifierToken,rustTokens} from "./rust";
import {indent} from "./record-code";
import {sameBinding} from "./input-shapes";
import {similarity} from "./similarity";
import type {Row} from "./item-syntax";

type Member={name:string;method:string;path:Row;marker:RecordBinding;body:Row;implementation:boolean};
function notes(d:Item){
  return [...d.notes.map(t=>t.replace(/[\r\u2028\u2029]/g,"$&//")),
    ...d.attrs.map(a=>attributeComment(["#","[",...a,"]"]))];
}
function member(fn:FnItem,scope:RecordScope){
  const ty=fn.result;
  ensure(!fn.vis&&!fn.modifiers.length&&!fn.args.length&&!fn.variadic&&!fn.params.length&&!fn.predicates.length&&
    fn.receiver?.kind==="shared"&&!fn.receiver.lifetime&&fn.attrs.every(a=>metadataAttribute(a,"member"))&&
    ty?.kind==="path"&&!ty.path.call&&!ty.path.qualifier&&ty.path.args.every(a=>!a.length),
    "invalid marker method "+fn.name);
  const path=ty.path.segments,b=scope.find(path);
  ensure(path[0]==="crate"&&b?.owner===scope&&b.kind==="struct"&&
    sameRow(path.slice(1),[...scope.id.split("::").slice(1),b.name]),"unexpected marker path");
  const head=["fn",fn.name,"(","&","self",")","->",...ty.row];
  ensure(sameRow(fn.row.slice(fn.start),fn.body?[...head,"{",...ty.row,"}"]:[...head,";"]),
    "expected a direct unit constructor");
  return {path,marker:b};
}
function definitions(source:string,scope:RecordScope){
  const {tokens,items,macros}=scope.source(),parent=scope.parent?.(),segments=scope.id.split("::").slice(1);
  const moduleName=segments.at(-1),edge=moduleName&&parent?.source().modules.get(moduleName);
  ensure(scope.local&&moduleName&&segments.every(identifierToken)&&edge&&!edge.vis&&parent?.child(moduleName)===scope&&
    sameRow(tokens,rustTokens(source)),"expected a private macro module");
  // The configured index consumes #[macro_use]. Confirm the original
  // declaration too, including its visibility and absence of a path alias.
  const raw=recordDeclarations(rustTokens(readFileSync(parent.file,"utf8"))).modules.get(moduleName);
  ensure(raw&&!raw.vis&&raw.attrs.some(a=>sameRow(a,["macro_use"]))&&
    raw.attrs.every(a=>sameRow(a,["macro_use"])||metadataAttribute(a)),"unverified macro_use");
  const code:Row=[],rules=new Map<string,Member>(),classes=new Map<string,boolean>();
  const pairs=new Map<string,Map<boolean,Member>>();
  for(const d of bodyDeclarations(rustTokens(source,"docs"))){
    ensure(!d.modifiers.length&&d.attrs.every(a=>metadataAttribute(a)),"unsupported marker metadata");
    if(d.kind==="struct"){
      const key=typeName(d.name),item=items.get(key);
      ensure(d.vis==="pub"&&d.form==="unit"&&!d.params.length&&!d.predicates.length&&item&&sameRow(item.row,d.row)&&
        !classes.has(key),"invalid unit marker "+key);
      classes.set(key,false);
      // A crate-anchored path must keep naming the same unit value when
      // mixed into modules that have an unrelated local type of that name.
      const name=["crate",...segments,key].join("$");
      code.push(...notes(d),"export class "+name+" { #_ = void 0 }","");
      continue;
    }
    const row=d.row;
    ensure(d.kind==="macro"&&!d.vis&&!d.attrs.length&&row[0]==="macro_rules"&&row[1]==="!"&&
      row[3]==="{"&&row.at(-1)==="}"&&sameRow(row,macros.get(row[2])??[]),"invalid member macro");
    const name=typeName(row[2]),arms=importRules(row.slice(4,-1),true);
    const end=groupEnd(row,4);
    ensure(end===6&&row[end]==="=>"&&groupEnd(row,end+1)===row.length-(row.at(-2)===";"?2:1)&&
      !rules.has(name)&&arms.length===1&&!arms[0].pattern.length,"expected a single nullary rule "+name);
    const body=arms[0].expansion,fn=bodyDeclaration(declaration(body));
    ensure(fn.kind==="fn"&&fn.name!=="constructor","expected a method "+name);
    const {marker,path}=member(fn,scope),target=path.join("$"),method=typeName(fn.name);
    const implementation=!!fn.body,rule={name,method,path,marker,body,implementation};
    const pair=pairs.get(method)??new Map<boolean,Member>();
    ensure(!pair.has(implementation),"duplicate macro member "+method);
    pair.set(implementation,rule);
    pairs.set(method,pair);
    rules.set(name,rule);
    const docs=[...notes(d),...notes(fn)];
    if(implementation){
      const signature=method+"(this: object): "+target+" { return new "+target+" }";
      code.push("export const "+name+" = () => ({",indent([...docs,signature].join("\n")),"});","");
    }else{
      const signature="readonly "+method+": (this: object) => "+target+";";
      code.push("export type "+name+" = {",indent([...docs,signature].join("\n")),"};","");
    }
  }
  ensure(pairs.size,"missing method pairs");
  for(const [method,pair] of pairs){
    const decl=pair.get(false),impl=pair.get(true);
    ensure(decl&&impl&&sameBinding(decl.marker,impl.marker)&&classes.has(decl.marker.name),
      "inconsistent marker rule "+method);
    classes.set(decl.marker.name,true);
  }
  ensure([...classes.values()].every(Boolean),"unrelated marker declaration");
  return {rules,code:code.join("\n")};
}
export function memberMacros(source:string,tokens:Row,index?:()=>RecordIndex){
  if(!index||tokens.indexOf("macro_rules")===tokens.lastIndexOf("macro_rules")||
    !tokens.includes("struct")||!tokens.includes("self")||!tokens.includes("crate"))return;
  try{
    const {scope}=index();
    ensure(sameRow(tokens.filter(t=>!t.startsWith("//")),scope.source().tokens),"unindexed member declarations");
    return definitions(source,scope).code;
  }catch(e){if(!(e instanceof SyntaxError))throw e;}
}

type Imports=ReturnType<typeof definitions>&{used:Map<string,string>};
type Calls=Map<string,{decl:Member;alias:string}>;

// The Rust name resolver sees #[macro_use] textually. Check both the
// provider and each call's expansion in the caller before importing a
// typed member. A same-named macro from another module cannot be paired.
export class TraitMemberMacros{
  private readonly providers=new Map<RecordScope,Imports>();
  private readonly declarations=new WeakMap<TraitItem,Calls>();
  private readonly methods=new Map<string,Map<string,string>>();
  constructor(private ctx:RecordIndex,private used:Set<string>){}
  private provider(owner:RecordScope){
    const hit=this.providers.get(owner);
    if(hit)return hit;
    const {scope}=this.ctx,parent=scope.parent?.();
    ensure(parent&&parent===owner.parent?.()&&scope!==owner,"cross-module macro scope");
    const order=[...parent.source().modules.keys()];
    const at=order.indexOf(owner.id.split("::").at(-1)!);
    ensure(at>=0&&at<order.indexOf(scope.id.split("::").at(-1)!),"macro before declaration");
    const source=readFileSync(owner.file,"utf8"),parsed=definitions(source,owner),ts=this.ctx.load(owner);
    ensure(ts&&(ts===parsed.code||ts==="// Generated by rc2ts.\n"+parsed.code)&&similarity(source,ts)>=.6,
      "missing or stale marker provider "+owner.id);
    const entry:Imports={...parsed,used:new Map()};
    this.providers.set(owner,entry);
    return entry;
  }
  private collect(d:TraitItem|ImplItem,owner:RecordScope){
    const members=d.items.filter(i=>i.kind!=="macro"),calls:Calls=new Map();
    for(const call of d.items){
      if(call.kind!=="macro")continue;
      const name=call.name;
      ensure(owner===this.ctx.scope&&!call.notes.length&&!call.vis&&!call.modifiers.length&&!call.attrs.length&&
        [name+"!{}",name+"!();",name+"![];"].includes(call.row.join(""))&&identifierToken(name)&&
        !owner.source().macros.has(name),"unverified trait macro invocation "+name);
      const def=owner.macro([name]);
      ensure(def&&!def.attribute&&def.name===name&&def.rules.length===1&&!def.rules[0].pattern.length,
        "unresolved marker macro "+name);
      const provider=this.provider(def.owner),rule=provider.rules.get(name);
      ensure(rule&&rule.implementation===(d.kind==="impl")&&sameRow(rule.body,def.rules[0].expansion)&&
        sameRow(rule.body,owner.expand([name],[])??[])&&sameBinding(owner.find(rule.path),rule.marker)&&
        !calls.has(rule.method)&&!members.some(m=>"name"in m&&m.name===rule.method),"incorrect marker expansion "+name);
      let alias=provider.used.get(name);
      if(!alias){
        alias=name;
        while(this.used.has(alias))alias="$"+alias;
        provider.used.set(name,alias);
        this.used.add(alias);
      }
      calls.set(rule.method,{decl:rule,alias});
    }
    return {members,calls};
  }
  declaration(d:TraitItem,owner:RecordScope){
    if(!d.items.some(i=>i.kind==="macro"))return d;
    ensure(sameRow(owner.source().items.get(d.name)?.row??[],d.row),"unindexed marker trait");
    const {members,calls}=this.collect(d,owner);
    ensure(members.every(m=>m.kind!=="fn"||m.row.at(-1)===";"),"default methods with member macros");
    const trait={...d,items:members};
    this.declarations.set(trait,calls);
    return trait;
  }
  bases(d:TraitItem){
    const found=this.declarations.get(d);
    return found?" extends "+[...found.values()].map(c=>c.alias).join(", "):"";
  }
  implementation(trait:TraitItem,d:ImplItem){
    const required=this.declarations.get(trait);
    if(!required)return d;
    const {scope}=this.ctx,{members,calls}=this.collect(d,scope);
    const binding=d.trait?.kind==="path"&&scope.find(d.trait.path.segments);
    ensure(binding&&binding.kind==="trait"&&binding.owner===scope&&binding.name===trait.name&&
      scope.source().implementations.some(impl=>sameRow(impl.row,d.row)),"unindexed marker receiver");
    const p=d.self.kind==="path"&&d.self.path,b=p&&scope.find(p.segments);
    ensure(calls.size===required.size&&b&&b.owner===scope&&b.kind==="struct"&&!p.qualifier&&!p.call,
      "missing local marker implementation");
    const methods=this.methods.get(b.name)??new Map<string,string>();
    for(const [method,{decl,alias}] of calls){
      const expect=required.get(method)?.decl;
      ensure(expect&&sameBinding(expect.marker,decl.marker)&&!methods.has(method),
        "mismatched marker implementation "+method);
      methods.set(method,method+"() { return "+alias+"()."+method+".call(this); }");
    }
    this.methods.set(b.name,methods);
    return {...d,items:members};
  }
  generated(name:string){return this.methods.get(name)?.values()??[];}
  publish(){
    return [...this.providers].map(([owner,p])=>{
      const members=[...p.used].map(([name,alias])=>(p.rules.get(name)!.implementation?"":"type ")+
        name+(name===alias?"":" as "+alias));
      return "import { "+members.join(", ")+" } from "+JSON.stringify(this.ctx.link(owner))+";";
    });
  }
}
