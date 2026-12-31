// Resolve an associated type in the impl's scope. Follow aliases in their
// declaration scope, retaining the type arguments supplied by the caller.
// A bound on a generic receiver is not evidence about an arbitrary field.
import {bodyDeclaration,type TraitItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {parseBodyParam,type BodyBound,type BodyParam,type BodyType} from "./body-type";
import {sameBinding} from "./input-shapes";
import {metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import type {ProtocolTypes} from "./protocol-types";
import {decl} from "./receiver-types";
import type {RecordBinding,RecordScope} from "./record-index";

type Proof={type:BodyType;scope:RecordScope;args:Map<string,Proof>};
const standard=new Map([
  ["Copy","core::marker::Copy"],["Clone","core::clone::Clone"],["Debug","core::fmt::Debug"],
  ["Hash","core::hash::Hash"],["Eq","core::cmp::Eq"],["PartialEq","core::cmp::PartialEq"]
]);
function builtin(s:RecordScope,name:string){
  const b=s.find([name]),id=standard.get(name);
  return id&&(b?b.external===id&&b.kind==="trait":s.prelude(name));
}
function simple(b:BodyBound){
  return b.kind==="trait"&&b.row.length===1&&b.row[0];
}
function listed(row:Row,name:string){
  return parts(row).some(p=>p.length===1&&p[0]===name);
}
export class ProtocolEvidence{
  private readonly context:RecordBinding;
  constructor(private readonly types:ProtocolTypes,private readonly self:string,imported?:RecordBinding){
    const b=types.scope.find([types.trait.name]);
    ensure(b?.kind==="trait"&&(imported?sameBinding(b,imported):b.owner===types.scope),"missing protocol declaration");
    this.context=b;
  }
  private required(s:RecordScope,b:BodyBound){
    const name=simple(b);
    ensure(name,"unsupported protocol obligation "+b.row.join(""));
    if(sameBinding(s.find([name]),this.context))return this.context.name;
    ensure(builtin(s,name),"unverified protocol obligation "+name);
    return name;
  }
  private direct(bounds:BodyBound[],s:RecordScope,name:string){
    return bounds.some(b=>simple(b)===name&&builtin(s,name));
  }
  private params(ps:BodyParam[],s:RecordScope,args:Map<string,Proof>,depth:number,fallback?:string){
    return ps.every(p=>{
      const v=args.get(p.name);
      if(!v||p.kind!=="type"||p.attrs.length||p.default)return false;
      if(!p.bounds.length&&fallback)return this.prove(v,fallback,depth+1);
      return p.bounds.every(b=>this.prove(v,this.required(s,b),depth+1));
    });
  }
  private derive(b:RecordBinding,attrs:Row[],args:Map<string,Proof>,name:string,depth:number){
    if(!builtin(b.owner,name))return false;
    for(const a of attrs){
      if(a[1]!=="("||a.at(-1)!==")")continue;
      const body=a.slice(2,-1),sep=body.indexOf(";");
      if(a[0]==="derive"&&sep<0&&listed(body,name)){
        const macro=b.owner.macro([name]);
        if(macro&&macro.owner.local)return false;
        if(!args.size)return true;
        return [...args.values()].every(v=>this.prove(v,name,depth+1));
      }
      if(a[0]!=="derive_where"||sep<1||!listed(body.slice(0,sep),name))continue;
      const m=b.owner.macro([a[0]]);
      ensure(m?.attribute&&m.name==="derive_where"&&/^derive-where-\d/.test(m.owner.registry??""),
        "unexpected derive_where resolution");
      const ps=parts(body.slice(sep+1)).map(parseBodyParam);
      if(ps.length&&this.params(ps,b.owner,args,depth,name))return true;
    }
    return false;
  }
  private eq(b:RecordBinding,names:string[],args:Map<string,Proof>,depth:number){
    const s=b.owner;
    if(!builtin(s,"Eq"))return false;
    for(const d of s.source().implementations){
      const head=d.row.slice(d.start,d.row.indexOf("{",d.start));
      if(!head.includes("Eq")||!head.includes(b.name))continue;
      const impl=bodyDeclaration(d,{signaturesOnly:true});
      if(impl.kind!=="impl"||impl.vis||impl.negative||impl.modifiers.length||impl.items.length||impl.predicates.length||
        !impl.attrs.every(a=>metadataAttribute(a))||impl.trait?.row.join("")!=="Eq"||impl.self.kind!=="path"||
        impl.self.path.segments.length!==1||!sameBinding(s.find(impl.self.path.segments),b))continue;
      const actual=impl.self.path.args[0];
      if(actual.length!==names.length||impl.params.length!==names.length||
        !actual.every((a,i)=>a.kind==="type"&&a.row.length===1&&a.row[0]===names[i]&&impl.params[i].name===names[i]))
        continue;
      if(this.params(impl.params,s,args,depth))return true;
    }
    return false;
  }
  private prove(v:Proof,name:string,depth:number):boolean{
    ensure(depth<24,"cyclic protocol evidence");
    const {type:t,scope:s,args}=v;
    if(t.kind==="tuple")return standard.has(name)&&t.items.length<=12&&t.items.every(type=>
      this.prove({...v,type},name,depth+1));
    if(t.kind!=="path"||t.path.call||t.path.qualifier||t.path.args.slice(0,-1).some(a=>a.length))return false;
    const p=t.path.segments,a=t.path.args.at(-1)!;
    const outer=args.get(p[0]);
    if(outer)return !a.length&&p.length===1&&this.prove(outer,name,depth+1);
    if(s===this.types.scope&&p[0]===this.self){
      if(p.length===1&&!a.length)return name===this.context.name||this.direct(this.types.trait.bounds,s,name);
      const slot=p.length===2&&this.types.slots.get(p[1]);
      return !!slot&&a.length===slot.params.length&&this.direct(slot.bounds,s,name);
    }
    const actual=a.map(arg=>{
      ensure(arg.kind==="type","non-type protocol argument");
      return {type:arg.type,scope:s,args};
    });
    if(p.length===1&&p[0]==="Result"&&s.prelude("Result")&&actual.length===2)
      return standard.has(name)&&actual.every(item=>this.prove(item,name,depth+1));
    const b=s.find(p);
    if(!b?.owner.local||!["struct","type","enum"].includes(b.kind))return false;
    const d=bodyDeclaration(decl(b),{signaturesOnly:true});
    if(d.kind!=="struct"&&d.kind!=="enum"&&d.kind!=="type")return false;
    if(d.params.length!==actual.length||d.predicates.length)return false;
    const vars=new Map(d.params.map((param,i)=>[param.name,actual[i]]));
    if(!this.params(d.params,b.owner,vars,depth))return false;
    if(d.kind==="type")return !!d.target&&this.prove({scope:b.owner,type:d.target,args:vars},name,depth+1);
    if(name==="Copy"&&!this.derive(b,d.attrs,vars,"Clone",depth)||
       name==="Eq"&&!this.derive(b,d.attrs,vars,"PartialEq",depth))return false;
    return standard.has(name)&&(this.derive(b,d.attrs,vars,name,depth)||
      name==="Eq"&&this.eq(b,d.params.map(p=>p.name),vars,depth));
  }
  verify(d:TraitItem,scope:RecordScope){
    const present=new Set<string>();
    for(const b of d.bounds){
      const name=this.required(scope,b);
      ensure(!present.has(name)&&this.direct(this.types.trait.bounds,this.types.scope,name),"missing supertrait "+name);
      present.add(name);
    }
  }
  associated(t:BodyType,bounds:BodyBound[],scope:RecordScope){
    for(const b of bounds){
      const name=this.required(scope,b);
      ensure(this.prove({type:t,scope:this.types.scope,args:new Map()},name,0),
        "unsupported protocol evidence "+name+" for "+t.row.join(""));
    }
  }
}
