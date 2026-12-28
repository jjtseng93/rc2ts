// Keep the trait bounds on independent implementations, not on the record.
// A value can be dereferenced even when the inner type has no comparison
// or hash methods. No operation traverses any unobserved field.
import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {parametersAt,parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse,Use} from "./use";

function opaque(name:string,path:string){
  return "export type "+name+' = { readonly [$rust]: '+JSON.stringify(path)+" };";
}
function contracts(ctx:RecordIndex,uses:Use[],resolver:ResolveUse,name:string,local:Set<string>){
  const {scope}=ctx,seen=new Set<string>(),core:Row=[],stable:Row=[],stored:Row=[],extra:Row=[];
  const markers=new Map([["Ordering","core::cmp::Ordering"],["Hash","core::hash::Hash"],["Hasher","core::hash::Hasher"],["Deref","core::ops::deref::Deref"]]);
  let derive="";
  for(const u of uses){
    const k=typeName(u.local),b=scope.find(u.path);
    need(b&&!u.glob&&!u.selfImport&&k===u.path.at(-1)&&sameBinding(scope.find([k]),b)&&!seen.has(k),"trait dependency "+k);
    seen.add(k);
    if(markers.has(k)){
      need(b.external===markers.get(k),"core trait or ordering "+k);
      markers.delete(k);core.push(k);
    }else if(b.kind==="macro"){
      const origin=resolver.deriveType?.(u);
      need(!derive&&origin&&!origin.attribute&&origin.name===k&&k==="GenericTypeVisitable"&&
        b.owner.id==="rustc_type_ir_macros"&&resolver.isDerive?.(k,[]),"verified derive");
      derive='import type { '+k+' } from '+JSON.stringify(origin.spec)+';';
    }else if(k==="StableHasher"){
      need(b.kind==="type"&&b.fixedAlias&&b.owner.registry&&b.owner.id==="rustc_stable_hash::hashers"&&
        b.name==="StableSipHasher128","resolved stable hasher alias");
      stable.push(k);extra.push(opaque(k,b.owner.id+"::"+b.name));
    }else if(b.kind==="trait"){
      need(b.owner.id==="rustc_data_structures::stable_hash"&&["StableHash","StableHashCtxt"].includes(k),"stable traits");
      stable.push(k);
      if(k==="StableHash"){
        signature(b.owner,"pub trait StableHash {fn stable_hash<Hcx:StableHashCtxt>(&self,hcx:&mut Hcx,hasher:&mut StableHasher);}");
        for(const t of ["StableHashCtxt","StableHasher"]){
          const def=b.owner.find([t]);
          need(def&&sameBinding(scope.find([t]),def),"same inner "+t);
        }
      }else extra.push(opaque(k,b.owner.id+"::"+k));
    }else{
      need(local.delete(k)&&b.owner.local&&b.kind==="struct"&&b.name===k&&u.path[0]==="crate","opaque stored type");
      stored.push(k);extra.push(opaque(k,b.owner.id+"::"+k));
    }
  }
  need(!local.size&&!markers.size&&derive&&(!stable.length||stable.length===3)&&
    ["Some","Option","Ord","Eq","PartialEq","PartialOrd","Copy","Clone","Debug"].every(k=>scope.prelude(k))&&scope.primitive("bool"),
    "complete trait imports");
  const spec=ctx.inputs(scope,[
    'export type { bool, Option } from "@rc2ts/host";',
    'declare const $rust: unique symbol;',...extra,'export type Ordering = -1 | 0 | 1;',
    'export interface PartialEq { eq(other: this): boolean }',
    'export interface Eq extends PartialEq { readonly eqMarker: true }',
    'export interface Ord extends Eq { cmp(other: this): Ordering }',
    'export interface Hasher { finish(): bigint; write(bytes: Uint8Array): void }',
    'export interface Hash { hash<H extends Hasher>(s: H): void }',
    'export interface Deref<T> { deref(self: import("'+ctx.relative(scope)+'").'+name+'<T>): T }',
    ...stable.length?['export interface StableHash { stable_hash<Hcx extends StableHashCtxt>(hcx: Hcx, hasher: StableHasher): void }']:[],
    ""
  ].join("\n"));
  const load=(keys:Row)=>'import type { '+keys.join(", ")+' } from "'+spec+'";';
  return {stable:!!stable.length,imports:[load([...core,"PartialEq","Eq","Ord","bool","Option"]),...stable.length?[load(stable)]:[],derive,load(stored),
    'import { Some } from "@rc2ts/host";']};
}

function method(name:string,param:string,trait:string,body:Row,field:string){
  const self="Self<"+param+">",record=name+"<"+param+">";
  const inner=body[0]==="#"&&shape(body.slice(0,4),"#[inline]")?body.slice(4):body;
  if(trait==="Eq"){
    need(!body.length,"empty marker");
    return ["export type EqFor"+name+"<"+param+" extends Eq> = "+self+";"];
  }
  let head:string,call:string;
  if(trait==="Deref"){
    need(shape(body,"type Target="+param+";#[inline]fn deref(&self)->&"+param+"{&self."+field+"}"),"borrowed field");
    head="deref(self: "+self+"): "+param;
    call="return self."+field;
  }else if(trait==="Hash"||trait==="StableHash"){
    const stable=trait==="StableHash",fn=stable?"stable_hash":"hash";
    const args=shape(inner,stable?
      "fn stable_hash<@g:StableHashCtxt>(&self,@a:&mut @g,@b:&mut StableHasher){self."+field+".stable_hash(@a,@b);}":
      "fn hash<@g:Hasher>(&self,@a:&mut @g){self."+field+".hash(@a)}");
    need(args&&Object.values(args).every(v=>typeName(v)===v)&&args.g!==param&&args.g!=="Self"&&args.a!==args.b,"forwarded hash");
    const bound=stable?"StableHashCtxt":"Hasher",rest=stable?", "+args.b:"";
    head=fn+"<"+args.g+" extends "+bound+">(self: "+self+", "+args.a+": "+args.g+(stable?rest+": StableHasher":"")+")";
    call="self."+field+"."+fn+"("+args.a+rest+")"+(stable?";":"");
  }else{
    const eq=trait==="PartialEq",partial=trait==="PartialOrd",fn=eq?"eq":partial?"partial_cmp":"cmp";
    const result=eq?"bool":partial?"Option<Ordering>":"Ordering",op=eq?"eq":"cmp";
    const invoke="self."+field+"."+op+"(&@other."+field+")";
    const p=shape(inner,"fn "+fn+"(&self,@other:&"+(eq?"Self":record)+")->"+result+"{"+(partial?"Some("+invoke+")":invoke)+"}");
    need(p&&typeName(p.other)===p.other&&p.other!=="Some","field comparison");
    head=fn+"(self: "+self+", "+p.other+": "+(eq?self:record)+"): "+result;
    const expr="self."+field+"."+op+"("+p.other+"."+field+")";
    call="return "+(partial?"Some("+expr+")":expr);
  }
  const suffix=trait==="Deref"?" implements Deref<"+param+">":"";
  return ["export class "+trait+"For"+name+"<"+param+(trait==="Deref"?"":" extends "+(trait==="PartialOrd"?"Ord":trait))+">"+suffix+" {",
    "    "+head+" {","        "+call,"    }","}"];
}

export function fieldDelegates(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!tokens.includes("PartialOrd")||!tokens.includes("Deref")||!tokens.includes("Hasher"))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items[0]?.kind!=="struct"||plan.items.slice(1).some(e=>e.kind!=="impl"))return;
  const ctx=resolve.recordIndex(),{items,notes,groups}=plan,[record,...methods]=items;
  const {row,start,attrs,vis}=record.d,name=typeName(row[start+1]),{params,end}=parametersAt(row,start+2);
  need(vis==="pub"&&params.length===1&&params[0].length===1&&row[end]==="{"&&row.at(-1)==="}"&&
    ctx.scope.find([name])?.owner===ctx.scope&&attrs.length===1&&shape(attrs[0],"derive(Copy,Clone,Debug,GenericTypeVisitable)"),"generic record");
  const param=typeName(params[0][0]),head=notes(record.at+1),fields=new Set<string>(),types=new Set<string>();
  const out=[attributeComment(["#","[",...attrs[0],"]"]),"export type "+name+"<"+param+"> = {"];
  let field="",cursor=end+1;
  for(const entry of parts(row.slice(end+1,-1))){
    const pair=shape(entry,"pub @key:@type");
    need(pair&&typeName(pair.key)===pair.key&&!fields.has(pair.key),"named field");
    fields.add(pair.key);
    if(pair.type===param){need(!field,"one projected field");field=pair.key;}
    else types.add(typeName(pair.type));
    cursor+=entry.length+1;
    out.push(...notes(record.at+cursor).map(t=>"    "+t),"    "+pair.key+": "+pair.type+",");
  }
  const api=contracts(ctx,groups.flat(),resolve,name,types);
  const remaining=new Set(["PartialEq","Eq","PartialOrd","Ord","Deref","Hash",...api.stable?["StableHash"]:[]]);
  need(field&&![name,param].some(k=>remaining.has(k)||["Self","StableHasher","Ordering","Some","Option"].includes(k)),"distinct receiver");
  out.push("}","", "type Self<"+param+"> = "+name+"<"+param+">;","");
  for(const {at,d} of methods){
    const r=d.row,i=r.indexOf("{"),signature=r.slice(0,i),trait=signature[signature.indexOf("for")-1];
    need(remaining.delete(trait)&&shape(signature,"impl<"+param+(trait==="Deref"?"":":"+(trait==="PartialOrd"?"Ord":trait))+">"+
      trait+" for "+name+"<"+param+">"),"exact bound and receiver");
    out.push(...notes(at+d.row.length),...method(name,param,trait,r.slice(i+1,-1),field),"");
  }
  need(!remaining.size,"missing delegate");
  return [...api.imports,"",...head,...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
