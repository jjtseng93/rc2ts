// A projected record can supply both the field types and the enum constructors
// used as map keys. Use the record emitter's own layouts: an ordered payload
// is always an object, even for unit cases. Ordinary unit cases are numbers.
import {orderedKey,ref,underlying,type Definition} from "./record-schema";
import {recordFamily} from "./record-modules";
import {bodyDeclarations} from "./body-declarations";
import {metadataAttribute} from "./item-attributes";
import {derivedEnumInput,type NumericCases} from "./body-enum-input";
import {derivesInput} from "./body-derive-input";
import {orderedMap} from "./body-hash-type";
import {cowTarget,recordCow,recordCowTarget} from "./body-cow";
import {ensure} from "./body-inputs";
import {sameBinding} from "./input-shapes";
import {bool,ident,plain,term,value,type BodyValues,type Value,type Term} from "./body-values";
import {exact} from "./body-iter";
import type {RecordBinding,RecordIndex} from "./record-index";
import type {BodyInference} from "./body-inference";
type Family=ReturnType<typeof recordFamily>;
export type RecordEnum={spec:string;local:string;ordered:boolean;mixed?:NumericCases;definition:Definition};
function maps(t:Term){
  if(!t.binding?.owner.local||t.def?.kind!=="struct"||t.args.length)return false;
  const scope=t.binding.owner;
  for(const field of t.def.fields){
    const ty=field.type;
    if(ty.kind!=="path")continue;
    const b=scope.find(ty.path.segments);
    if(orderedMap(b))return true;
    if(!b?.owner.local||b.kind!=="type")continue;
    const raw=b.owner.source().items.get(b.name);
    if(!raw)continue;
    const d=bodyDeclarations(raw.row)[0];
    if(d?.kind==="type"&&d.target?.kind==="path"&&orderedMap(b.owner.find(d.target.path.segments)))return true;
  }
  return false;
}
export class RecordEnums{
  private readonly seen=new Set<NonNullable<Term["def"]>>();
  private family?:Family;
  private candidate?:{root:RecordBinding;receiver:RecordBinding};
  private required=false;
  constructor(private readonly ctx:RecordIndex,private readonly infer:BodyInference){}
  observe(root:Term,receiver:Term){
    if(this.family||this.candidate||!root.binding?.owner.local||root.args.length||root.def?.kind!=="struct"||
      !receiver.def||!receiver.binding||this.seen.has(receiver.def))return;
    this.seen.add(receiver.def);
    try{
      if(maps(receiver))this.candidate={root:root.binding,receiver:receiver.binding};
    }catch(error){
      if(!(error instanceof SyntaxError))throw error;
    }
  }
  private definition(b?:RecordBinding){
    if(!b||b.kind!=="type"&&b.kind!=="enum")return;
    if(this.candidate){
      const {root,receiver}=this.candidate;
      this.candidate=undefined;
      if(this.ctx.load(root.owner)!==undefined)return;
      let family:Family;
      try{family=recordFamily(this.ctx,root);}
      catch(error){
        // A field elsewhere on the receiver may use a BTreeMap. A
        // missing schema there cannot invalidate an independent field
        // with its own checked type. Never consume a partial family.
        if(error instanceof SyntaxError)return;
        throw error;
      }
      const input=family.schema.modules.get(receiver.owner)?.get(receiver.name);
      if(input?.fields&&sameBinding(input,receiver)&&family.schema.orderedEnums.size)this.family=family;
    }
    const d=this.family?.schema.modules.get(b.owner)?.get(b.name);
    if(d&&sameBinding(d,b))return d;
  }
  layout(t:Term,local=ident(t.name)):RecordEnum|undefined{
    const b=t.binding,d=this.definition(b),family=this.family;
    if(!family||!b||!d?.choices||t.qualifiedName)return;
    const spec=family.groups.get(b.owner)?.spec,source=derivedEnumInput(t,"PartialEq");
    if(!spec||!source)return;
    const members=[...d.choices.values()],ordered=!!family.schema.orderedSlots(d);
    ensure(source.cases.length===members.length&&source.cases.every((c,i)=>{
      const v=members[i];
      return c.name===v.name&&!c.discriminant&&!v.fields&&c.form===(v.tuple?"tuple":"unit")&&
        c.fields.length===v.args.length;
    }),"unverified record variant "+b.name);
    if(ordered||source.cases.every(c=>c.form==="unit"))return {spec,local,definition:d,ordered};
    const last=members.at(-1)!;
    if(!last.tuple||last.args.length!==1||members.slice(0,-1).some(v=>v.tuple))return;
    const payload=underlying(last.args[0]);
    if(payload.def||payload.name!=="Cow"||payload.args[0]?.name!=="str"||payload.args[0].def)return;
    return {spec,local,definition:d,ordered,mixed:{name:local,tag:members.length-1,payload:last.name}};
  }
  ordered(t:Term){
    const layout=this.layout(t),d=layout?.definition;
    if(!d||layout?.mixed||t.borrow||!orderedKey(ref(d.name,[],d),true))return false;
    const types=new Set([t]);
    for(const choice of d.choices!.values())for(const arg of choice.args){
      const item=underlying(arg).def!;
      types.add(this.infer.external(item,[],d.owner));
    }
    for(const item of types){
      const decl=derivedEnumInput(item,"PartialEq"),scope=item.binding!.owner;
      // An &key pattern in a borrowed map can copy only if every slot
      // (and the key itself) is Copy. Its projected data is immutable.
      if(!decl||!["Eq","PartialOrd","Ord","Clone","Copy"].every(trait=>derivesInput(scope,decl,trait)))return false;
    }
    return true;
  }
  // Only the record projection uses untagged immutable Cow values. Ordinary
  // body inputs continue to use the tag-preserving standard library adapter.
  alias(t:Term):Term|undefined{
    const d=this.definition(t.binding);
    if(!d?.alias||t.borrow||t.def?.kind!=="type"||t.def.modifiers.length||t.def.predicates.length||
      t.def.bounds.length||!t.def.attrs.every(a=>metadataAttribute(a)))return;
    const base=underlying(ref(d.name,[],d));
    if(base.name==="Cow"&&!base.def&&t.args.length===1){
      const item=t.args[0],target=t.def.target;
      if(target?.kind!=="path"||target.path.args.at(-1)?.[0]?.row.join(" ")!=="' static"||
        d.alias.name!=="Cow"||d.alias.args[0]?.name!==d.params?.[0]||t.args[0].borrow)return;
      if(item.name==="str"&&!item.binding&&!item.parameter&&!item.def)return recordCow(item);
      if(item.name==="slice"&&item.args.length===1&&this.ordered(item.args[0])&&
        this.layout(item.args[0])?.ordered===false)return recordCow(item);
    }
    if(d.alias.name!=="BTreeMap"||d.alias.def||t.args.length)return;
    const map=this.infer.representation(t);
    ensure(orderedMap(map.binding)&&map.args.length===2,"unverified map alias "+t.name);
    const [key,v]=map.args;
    if(v.name==="Vec"&&!v.binding&&v.args.length===1){
      const item=v.args[0],raw=cowTarget(item);
      const alias=raw?.name==="str"?recordCow(raw):this.alias(item);
      if(alias)return {...map,args:[key,term("Vec",alias)]};
    }
    return map;
  }
  require(){this.required=true;}
  publish(){
    const family=this.family;
    if(!family||!this.required)return;
    for(const dep of family.full.keys())this.ctx.link(dep);
    for(const g of family.groups.values())this.ctx.provide(g.scope,g.key,g.ts,undefined,!!g.directory);
  }
}

export function recordComparison(space:BodyValues,left:Value,op:string,right:Value){
  const t=left.type;
  if(t.pointee||t.borrow==="mut")return;
  const equality=op==="=="||op==="!=";
  const call=(key:string)=>space.helper(key)+"("+left.ts+", "+right.ts+")";
  const compare=(key:string)=>{
    exact(t,right.type);
    return value(bool,call(key)+" "+op+(equality?"=":"")+" 0");
  };
  if(space.recordCases?.(t)?.ordered&&space.orderedInput?.(plain(t)))return compare("cmp_key");
  const raw=recordCowTarget(t);
  if(raw?.name==="slice"&&space.orderedInput?.(raw.args[0]))return compare("cmp_ordinals");
  if(equality&&!t.binding&&!t.def&&t.name==="Option"&&!t.borrow){
    const v=t.args[0];
    if(v.name==="Vec"&&!v.def&&!v.binding&&v.borrow==="shared"&&v.args.length===1&&
       recordCowTarget(v.args[0])?.name==="str"){
      exact(t,right.type);
      return value(bool,(op==="!="?"!":"")+call("equal_strings"));
    }
  }
}
