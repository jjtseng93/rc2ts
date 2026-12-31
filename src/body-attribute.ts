// The macro expansion chooses the attribute source, parsed wrapper and
// payload. Derive the ordinal from the configured AttributeKind each time.
import {attributePatterns,listedPatterns} from "./lint-find";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {bodyDeclaration,type FnItem} from "./body-declarations";
import {BodyObligations,requiredMembers} from "./body-obligations";
import {parseArg,type BodyExpressions} from "./body-expressions";
import type {StandardBindings} from "./body-standard-bindings";
import {bool,borrowed,ident,same,value,type Term,type Variables} from "./body-values";
import type {InferredTerm} from "./body-inference";
import {exact} from "./body-iter";
import {ensure} from "./body-inputs";
import {parts,type Row} from "./item-syntax";
import type {Expr,Path} from "./body-syntax";
import type {RecordScope} from "./record-index";
import type {Use} from "./use";

function attributeList(owner:RecordScope,list:Term){
  const attr=list.args[0],key=owner.find(["Attribute"]),kind=owner.find(["AttributeKind"]);
  ensure(list.name==="slice"&&list.borrow==="shared"&&!list.pointee&&attr?.def?.kind==="enum"&&
    !attr.borrow&&key&&sameBinding(attr.binding,key),"expected a shared slice of Attribute");
  const def=attr.def,c=def.cases[0];
  ensure(def.cases.length===3&&c?.name==="Parsed"&&c.form==="tuple"&&c.fields.length===1&&
    def.cases[1].form==="struct"&&def.cases[2].form==="tuple"&&!def.cases.some(c=>c.discriminant),
    "expected a parsed attribute");
  const t=c.fields[0].type;
  ensure(t.kind==="path"&&kind&&sameBinding(attr.binding!.owner.find(t.path.segments),kind),
    "invalid parsed payload");
  return attr;
}
function hasAttrs(space:StandardBindings,owner:RecordScope,cx:Term,id:Term){
  const reader=space.infer,trait=owner.find(["HasAttrs"]),region=cx.args[0];
  ensure(trait?.kind==="trait"&&trait.owner===owner&&cx.binding&&cx.def?.kind==="struct"&&!cx.borrow&&
    region?.region&&cx.args.length===1&&id.binding&&!id.borrow&&!id.args.length,"unverified attribute source");
  const def=reader.catalog.declaration(trait,owner);
  ensure(def.kind==="trait"&&!def.alias&&def.params.length===2&&def.params[0].kind==="lifetime"&&
    def.params[1].kind==="type"&&def.items.length===1&&!def.bounds.length&&!def.predicates.length,
    "invalid HasAttrs declaration");
  const hit=reader.implementation(id,trait,[region,cx],owner);
  ensure(hit&&!hit.impl.negative,"missing HasAttrs implementation");
  new BodyObligations(reader).checkImplementation(id,hit);
  requiredMembers(trait,def,hit.impl);
  const block=bodyDeclaration(hit.impl,{signaturesOnly:true});
  ensure(block.kind==="impl"&&block.items.length===1,"unverified HasAttrs implementation");
  function method(fn:FnItem,vars:Variables,s:RecordScope){
    ensure(fn.name==="get_attrs"&&!fn.modifiers.length&&!fn.variadic&&!fn.params.length&&!fn.predicates.length&&
      fn.receiver?.kind==="owned"&&!fn.receiver.type&&fn.args.length===1&&fn.attrs.every(a=>metadataAttribute(a)),
      "invalid HasAttrs method");
    exact(reader.resolve(fn.args[0].type,vars,s),borrowed(cx,"shared"));
    const result:InferredTerm=reader.resolve(fn.result,vars,s);
    ensure(result.lifetime&&same(result.lifetime,region),"wrong attribute slice lifetime");
    return result;
  }
  const a=def.items[0],b=block.items[0];
  ensure(a.kind==="fn"&&b.kind==="fn"&&b.row.at(-1)==="}","missing get_attrs body");
  const expected=method(a,new Map([["$"+def.params[0].name,region],[def.params[1].name,cx]]),owner);
  const actual=method(b,hit.vars,hit.owner);
  exact(actual,expected);
  ensure(!reader.method(id,"get_attrs",{static:false,strict:true})&&!reader.field(id,"get_attrs"),
    "conflicting attribute method");
  space.attributeInput(attributeList(owner,actual),id,cx);
}

function stableLocal(x:Expr,reader:BodyExpressions){
  const v=x.kind==="path"&&x.path.segments.length===1&&reader.locals.get(x.path.segments[0]);
  return v&&!v.mutable&&!v.assign&&/^[a-zA-Z$_][\w$]*$/.test(v.ts);
}
function source(m:ReturnType<RecordScope["macro"]>){
  return m?.name==="find_attr"&&m.owner.id==="rustc_attr_ir"&&m.owner.local&&!m.owner.parent?.();
}

export class AttributeCalls{
  private binding?:string;
  private readonly helpers=new Map<string,string>();
  private readonly tags=new Map<string,number>();
  constructor(readonly space:StandardBindings){}
  register(u:Use){
    const scope=this.space.ctx.scope;
    if(u.vis||u.glob||u.extern||u.local==="_"||u.path.at(-1)!=="find_attr")return false;
    const macro=scope.macro(u.path);
    if(!macro||!source(macro))return false;
    const b=scope.find(u.path);
    ensure(b?.kind==="macro"&&b.owner===macro.owner&&sameBinding(scope.find([u.local]),b)&&
      !this.binding&&!this.space.local.has(u.local)&&scope.macro([u.local])?.owner===b.owner,
      "ambiguous attribute macro import");
    this.binding=u.local;
    return true;
  }
  private helper(name:string,reader:BodyExpressions){
    let local=this.helpers.get(name);
    if(local){
      ensure(!reader.names.has(local),"shadowed attribute helper");
      return local;
    }
    if(this.binding&&!this.helpers.size)local=ident(this.binding);
    else{
      local=name;
      while(this.space.used.has(local)||reader.names.has(local))local="$"+local;
      this.space.used.add(local);
    }
    ensure(!reader.names.has(local),"shadowed attribute helper");
    this.helpers.set(name,local);
    return local;
  }
  publish(){
    ensure(!this.binding||this.helpers.size,"unused attribute macro import");
    if(!this.helpers.size)return;
    const names=Array.from(this.helpers,([name,alias])=>name+(name===alias?"":" as "+alias));
    return 'import { '+names.join(", ")+' } from "@rc2ts/compat";';
  }
  discriminants(){
    return Array.from(this.tags,([key,tag])=>"const "+key+" = "+tag+";");
  }
  call(path:Path,args:Row,reader:BodyExpressions){
    const name=path.segments[0],scope=this.space.ctx.scope;
    if(path.segments.length!==1||name!=="find_attr"&&name!==this.binding)return;
    const m=scope.macro(path.segments);
    if(!m||!source(m))return;
    ensure(!path.qualifier&&path.args.every(a=>!a.length)&&!reader.locals.has(name),"shadowed attribute macro");
    const items=parts(args,true),list=items.length===2;
    ensure(list||items.length===3,"unsupported attribute arguments");
    const raw=items.at(-1)!,key=raw[0],cx=items[0].join(" "),id=items[1].join(" "),pattern=raw.join(" ");
    ensure(raw.length===1||raw.length===4&&["(..)","(_)","{..}"].includes(raw.slice(1).join("")),
      "unsupported attribute pattern");
    const tag=ident(key);
    ensure(!scope.find([key])&&!reader.names.has(tag)&&(this.tags.has(tag)||!this.space.used.has(tag)),
      "shadowed attribute "+key);
    const all=list?listedPatterns(scope,name,args,cx,pattern,"()"):
      attributePatterns(scope,name,args,cx,id,pattern);
    const v=all.get(key),data=raw.length>1;
    ensure(v&&(data?(raw[1]==="{"?v.fields:v.tuple&&(raw[2]===".."||v.tuple.length===1)):!v.fields&&!v.tuple),
      "unexpected attribute shape "+key);
    const n=[...all.keys()].indexOf(key),setup:Row=[];
    const context=parseArg(items[0]),input=list||id==="crate"?undefined:parseArg(items[1]);
    // HasAttrs takes the id first. Only exchange argument order when one
    // operand is an immutable local with no observable read.
    const ordered=input&&!stableLocal(input,reader)&&!stableLocal(context,reader);
    const arg=input&&reader.expr(input,setup),first=reader.expr(context,setup);
    ensure(!setup.length&&!arg?.lease&&!first.lease,"non-local attribute expression");
    const helper=(name:string)=>this.helper(name,reader);
    ensure(!this.tags.has(tag)||this.tags.get(tag)===n,"ambiguous attribute ordinal");
    this.tags.set(tag,n);
    this.space.used.add(tag);
    const scan=(items:string)=>value(bool,data?
      "("+helper("find_list_attr")+"("+items+", a => a.tag === "+tag+" ? true : null) !== null)":
      helper("has_list_attr")+"("+items+", "+tag+")");
    if(list){
      this.space.attributeInput(attributeList(m.owner,first.type));
      return scan(first.ts);
    }
    if(!arg){
      const fn=this.space.inputMethod(first.type,"hir_krate_attrs",false);
      ensure(!data&&fn&&!fn.path&&!fn.traitGuard&&!fn.args.length&&!fn.fn.params.length&&fn.fn.receiver?.kind==="owned",
        "unverified crate attributes");
      fn.verify?.(new Map(),[]);
      this.space.attributeInput(attributeList(m.owner,fn.result));
      return value(bool,helper("find_crate_attr")+"("+first.ts+', "crate", '+tag+")");
    }
    hasAttrs(this.space,m.owner,first.type,arg.type);
    if(ordered)return scan("("+arg.ts+").get_attrs("+first.ts+")");
    return value(bool,helper(data?"find_data_attr":"find_attr")+"("+first.ts+", "+arg.ts+", "+
      (data?"a => a.tag === ":"")+tag+")");
  }
}
