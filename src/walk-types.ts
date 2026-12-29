// Resolve the types of immutable visitor inputs from each definition's
// own scope. Only field reads and exhaustive matches open new records.
// Uninspected fields keep their nominal upstream types.
import {storageKind} from "./collection-types";
import {sameBinding} from "./input-shapes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {implementations} from "./receiver-inputs";
import {decl,formals,members,region} from "./receiver-types";
import {pathAt,recordFields,typeName,variants,type Variant} from "./record-fields";
import {attributes,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {need} from "./traversal-model";
import type {Walk} from "./walk-setup";

export type Type={name:string;args:Type[];binding?:RecordBinding};
export type Value={code:string;t:Type;tuple?:string;range?:string};
export type Env=Map<string,Value>;
export const ty=(name:string,...args:Type[]):Type=>({name,args});
export const value=(code:string,t:Type):Value=>({code,t});
export function args(a:Type[]):string{return a.length?"<"+a.map(show).join(", ")+">":"";}
export function show(t:Type):string{
  if(t.name==="tuple")return "["+t.args.map(show).join(", ")+"]";
  if(t.name==="slice")return "readonly "+show(t.args[0])+"[]";
  return t.name+args(t.args);
}
export function clean(r:Row){
  const {attrs,end}=attributes(r);
  need(attrs.every(metadata),"unexpected type attribute");return r.slice(end);
}
export const metadata=(a:Row)=>["type_foldable","type_visitable","stable_hasher","stable_hash"].includes(a[0]);
function fields(b:RecordBinding){
  const {row}=decl(b),start=formals(b).end;
  need(row[start]==="{"&&groupEnd(row,start)===row.length,"visitor record expected "+b.name);
  return row.slice(start+1,-1);
}
export function enumChoices(b:RecordBinding){return variants(fields(b),metadata);}
// A shared payload property would mix a scalar, an object and an
// indexed tuple. Use keyed payloads when a variant contains a nested
// tuple or a tuple-only enum can discriminate by different arities.
export function keyed(choices:Map<string,Variant>){
  const rows=[...choices.values()];
  // A payload shared by both scalar and indexed cases otherwise aliases
  // unrelated context.data fields in a whole-visitor compilation.
  return tupleGuard(choices)||rows.every(v=>!v.fields)&&rows.some(v=>!v.tuple)&&
    rows.some(v=>v.tuple?.length===1)&&rows.some(v=>(v.tuple?.length??0)>1);
}
// Retain the runtime object check for nested and distinct-arity tuples.
export function tupleGuard(choices:Map<string,Variant>){
  const rows=[...choices.values()];
  return rows.some(v=>v.tuple?.some(t=>t[0]==="("||t.slice(0,3).join("")==="Box<("))||
    rows.length>1&&rows.every(v=>v.tuple)&&new Set(rows.map(v=>v.tuple!.length)).size===rows.length;
}
// Keep scalar tuple payloads independent of tuple arrays; Bun's
// native compiler can otherwise merge their slots at shared callers.
export function unary(choices:Map<string,Variant>){
  return [...choices.values()].every(v=>v.tuple?.length===1);
}
export function unit(b:RecordBinding,k:string){
  const choices=enumChoices(b),v=choices.get(k);
  need(v&&!v.tuple&&!v.fields,"not a unit variant "+k);
  const mixed=[...choices.values()].some(v=>v.tuple||v.fields);
  return b.name+(mixed?"Kind":"")+"."+k;
}
export function slots(b:RecordBinding){return recordFields(fields(b),metadata);}
export function actual(t:Type):RecordBinding{
  need(t.binding,"unknown input "+show(t));return t.binding;
}
export function member(b:RecordBinding,k:string){
  const matches=[...implementations(b)].flatMap(({trait,row,open})=>trait.length?[]:[...members(row,open)].filter(d=>d.row[d.start]==="fn"&&d.row[d.start+1]===k));
  need(matches.length===1&&matches[0].vis==="pub","unknown public method "+k);
  const d=matches[0];return d.row.slice(d.start);
}
export class WalkTypes {
  readonly scope:RecordScope;
  readonly names=new Map<string,{b:RecordBinding;owner:RecordScope;path:Row}>();
  readonly roles=new Map<string,"struct"|"enum"|"type"|"slice"|"wrapper"|"context">();
  readonly used=new Map<string,Set<string>>();
  readonly keys=new Set<string>();
  readonly cases=new Map<string,Map<string,Variant>>();
  readonly primitives=new Set<string>();
  readonly extras:{source:string;ts:string}[]=[];
  constructor(readonly ctx:RecordIndex,readonly w:Walk){
    this.scope=w.trait.owner;
    for(const [name,path] of w.schema.imports){
      const b=this.scope.find(path);
      need(b,"unknown base import "+name);
      this.names.set(name,{b,owner:this.scope,path});
    }
    for(const [name,b] of w.schema.defs)this.names.set(name,{b,owner:w.root,path:[name]});
  }
  scalar(k:string){this.primitives.add(k);return ty(k);}
  read(owner:RecordScope,row:Row,vars=new Map<string,Type>()):Type{
    const r=clean(row),k=r[0];
    if(k==="&"){
      const start=r[1]==="'"?3:1;
      need(r[start]!=="mut","mutable visitor input");
      return this.read(owner,r.slice(start),vars);
    }
    if(k==="'"&&r.length===2)return ty(region(r));
    if(k==="("&&groupEnd(r,0)===r.length)return ty("tuple",...parts(r.slice(1,-1)).map(a=>this.read(owner,a,vars)));
    if(k==="["&&groupEnd(r,0)===r.length)return ty("slice",this.read(owner,r.slice(1,-1),vars));
    if(vars.has(k)&&r.length===1)return vars.get(k)!;
    const {path,end}=pathAt(r),params=parametersAt(r,end);
    need(params.end===r.length,"unsupported input type "+r.join(""));
    const args=params.params.map(a=>this.read(owner,a,vars));
    if(path.length===1){
      if(!args.length&&/^(bool|usize|u(8|16|32|64))$/.test(k)&&owner.primitive(k))return this.scalar(k);
      if(args.length===1&&["Vec","Box","Option"].includes(k)&&owner.prelude(k)){
        if(k==="Box")return args[0];
        this.primitives.add(k);
        return ty(k,...args);
      }
    }
    const b=owner.find(path);
    need(b,"missing type "+path.join("::")+" from "+owner.id);
    if((b.external||!b.owner.local)&&storageKind(b)==="ThinVec"){
      need(args.length===1,"invalid vector");return ty("slice",args[0]);
    }
    need(b.owner.local,"external visitor input "+path.join("::"));
    for(const [name,item] of this.names)if(sameBinding(b,item.b))return {binding:b,name,args};
    const name=typeName(b.name);
    need(!this.names.has(name),"ambiguous input "+name+" from "+b.owner.id+" vs "+this.names.get(name)?.b.owner.id+" on "+path.join("::"));
    this.names.set(name,{b,owner,path});
    return {name,args,binding:b};
  }
  type(row:Row){return this.read(this.scope,row);}
  form(t:Type){
    const b=actual(t),p=formals(b).params;
    need(t.args.length===p.length,"wrong input arity "+show(t));
    return new Map(p.map((r,i)=>[region(r),t.args[i]]));
  }
  sub(t:Type,row:Row){return this.read(actual(t).owner,row,this.form(t));}
  select(t:Type,role:"struct"|"enum"|"type"|"slice"|"wrapper"|"context"){
    const b=actual(t),prev=this.roles.get(t.name);
    need(!prev||prev===role,"inconsistent visitor type "+t.name);
    need(decl(b).vis==="pub","nonpublic visitor type "+t.name);
    this.roles.set(t.name,role);
    return b;
  }
  resolve(t:Type,depth=0):Type{
    if(t.binding?.kind!=="type")return t;
    need(depth<12,"recursive type alias");
    const b=this.select(t,"type"),d=decl(b),start=formals(b).end;
    need(d.row[start]==="=","invalid visitor alias");
    return this.resolve(this.sub(t,d.row.slice(start+1,-1)),depth+1);
  }
  check(v:Value,t:Type):Value{
    if(show(t)!==show(v.t))need(show(this.resolve(t))===show(this.resolve(v.t)),"visitor expected "+show(t)+", got "+show(v.t));
    return v;
  }
  field(v:Value,k:string):Value{
    const t=this.resolve(v.t),b=this.select(t,"struct"),f=slots(b).get(k);
    need(f?.vis==="pub"&&!f.initial,"missing public field "+t.name+"."+k);
    const used=this.used.get(t.name)??new Set<string>();
    this.used.set(t.name,used.add(k));return value(v.code+"."+k,this.sub(t,f.type));
  }
  choices(t:Type){
    t=this.resolve(t);
    let choices=this.cases.get(t.name);
    if(!choices){
      const b=this.select(t,"enum");
      need(b.kind==="enum","expected enum "+t.name);
      choices=enumChoices(b);this.cases.set(t.name,choices);
    }
    return {t,choices};
  }
  sequence(t:Type):Type{
    const x=this.resolve(t);
    if(x.name===this.w.a.vector){
      need(x.args.length===2&&x.args[0].binding?.indexType,"invalid vector index");
      return x;
    }
    if(["slice","Vec"].includes(x.name))return x;
    const b=actual(x);
    const deref=[...implementations(b)].filter(i=>{
      if(!i.trait.length)return false;
      const {path,end}=pathAt(i.trait);
      return end===i.trait.length&&/^(?:std|core)::ops::(?:deref::)?Deref$/.test(b.owner.find(path)?.external??"");
    });
    need(deref.length===1,"expected slice deref "+x.name);
    const [target,fn,...rest]=members(deref[0].row,deref[0].open);
    need(target&&fn&&!rest.length,"unsupported slice deref");
    const r=target.row.slice(target.start),body=fn.row.slice(fn.start);
    need(r.slice(0,3).join("")==="typeTarget=","missing deref target");
    const type=this.sub(x,r.slice(3,-1));
    if(type.name==="slice"){
      const cap=shape(body,"fn deref(&self)->&Self::Target{self.@method()}");
      need(cap,"unexpected shared slice");
      const method=member(b,cap.method);
      requireShape(method,"fn @method(&self)->&[@item<'@life>]{match &self.0{ None=>&[],Some(@v)=>@outline(move || @v.as_slice()), }}",cap);
      const call=b.owner.find([cap.outline]);
      need(call?.kind==="fn"&&call.owner.local,"unknown slice thunk");
      const d=decl(call);
      requireShape(d.row.slice(d.start),"fn @outline<@F:FnOnce()->@R,@R>(@arg:@F)->@R{@arg()}",cap);
      need(call.owner.prelude("FnOnce")&&b.owner.prelude("Option")&&b.owner.prelude("Some")&&b.owner.prelude("None"),"shadowed slice thunk");
      const storage=decl(b).row.slice(formals(b).end);
      requireShape(storage,"(Option<@vec<@item<'@life>>>);",cap);
      const slot=this.sub(x,storage.slice(3,-3));
      need(slot.name==="slice"&&show(slot)===show(type),"inconsistent slice storage");
      this.select(x,"slice");return type;
    }
    const cap=shape(body,"fn deref(&self)->&@slice<@k,@v<'@life>>{&self.@data}");
    need(cap&&cap.slice===type.name&&type.args.length===2,"unsupported shared index");
    const field=slots(b).get(cap.data);
    need(field,"missing indexed storage");
    const vec=this.sub(x,field.type);
    need(vec.name===this.w.a.vector&&args(vec.args)===args(type.args)&&sameBinding(this.w.root.find([vec.name]),actual(vec)),"inconsistent indexed wrapper");
    this.select(x,"wrapper");return vec;
  }
}
