import {close,parts,type Row} from "./item-syntax";
import {pathAt,structure,typeName,variants,type Field,type Variant} from "./record-fields";
import {attributes,declaration,type Declaration,type RecordBinding,type RecordScope} from "./record-index";
import {groupEnd,identifierToken,itemEnd} from "./rust";
import {visibility} from "./use";
import {metadataAttribute} from "./item-attributes";
import type {FunctionItem} from "./record-functions";

export type Ref={name:string;args:Ref[];def?:Definition;staticStr?:boolean};
export type TypedField=Field&{ref:Ref};
export type Payload=Variant&{args:Ref[]};
export type Definition=RecordBinding&{
  description?:{name:string;method:string};
  decl?:Declaration;source:string;flagClass?:boolean;fields?:Map<string,TypedField>;choices?:Map<string,Payload>;
  alias?:Ref;params?:string[];scalar?:Ref;
  constants?:Map<string,Declaration>;unavailable?:Map<string,SyntaxError>;
};
export const scalar=/^(?:bool|[ui](?:8|16|32|64|size)|str)$/;
const containers=new Map([
  ["std::borrow::Cow","Cow"],["alloc::borrow::Cow","Cow"],
  ["std::num::NonZero","NonZero"],["core::num::NonZero","NonZero"],["core::num::nonzero::NonZero","NonZero"],
  ["std::collections::BTreeMap","BTreeMap"],["alloc::collections::btree::map::BTreeMap","BTreeMap"],
]);
export function builtin(b:RecordBinding){
  return b.external&&containers.get(b.external);
}
export function ref(name:string,args:Ref[]=[],def?:Definition):Ref{return {name,args,def};}
// Bun infers one element type for destructured arrays. A tuple containing
// records needs separate slots so primitive siblings cannot enter a record
// method or field access. Use the same layout for types, values and patterns.
export function tupleText(t:Ref,items:string[]){
  if(t.name!=="()"||items.length!==t.args.length)throw SyntaxError("invalid tuple layout");
  return t.args.some(arg=>underlying(arg).def?.fields)?
    "{ "+items.map((item,i)=>"v"+i+": "+item).join(", ")+" }":"["+items.join(", ")+"]";
}
export function typeText(t:Ref):string{
  if(t.name==="[]")return "readonly "+typeText(t.args[0])+"[]";
  if(t.name==="()")return tupleText(t,t.args.map(typeText));
  const args=t.args.map(typeText).join(", ");
  return t.name+(args?"<"+args+">":"");
}
export function underlying(t:Ref):Ref{
  const seen=new Set<Definition>();
  while(t.def?.alias){
    const {def,args}=t;
    if(seen.has(def))throw SyntaxError("cyclic type alias "+def.name);
    seen.add(def);
    const subst=(a:Ref):Ref=>args[def.params!.indexOf(a.name)]??ref(a.name,a.args.map(subst),a.def);
    t=subst(def.alias!);
  }
  return t;
}
export function sameType(a:Ref,b:Ref):boolean{
  const x=underlying(a),y=underlying(b);
  return (x.def||y.def?x.def===y.def:x.name===y.name)&&x.args.length===y.args.length&&
    x.args.every((p,i)=>sameType(p,y.args[i]));
}
export function derives(def:Definition,trait:string){
  return (def.decl??def.expandedDeclaration)?.attrs.some(a=>a[0]==="derive"&&a[1]==="("&&a.at(-1)===")"&&
    parts(a.slice(2,-1)).some(p=>p.length===1&&p[0]===trait))??false;
}

export function scalarVariants(def:Definition){
  return !!def.choices&&[...def.choices.values()].every(v=>v.tuple&&v.args.length===1&&
    !v.args[0].def&&scalar.test(v.args[0].name));
}

export function enumAttribute(attr:Row,debug=false){
  if(metadataAttribute(attr))return true;
  if(attr[0]!=="derive"||attr[1]!=="("||attr.at(-1)!==")")return false;
  return parts(attr.slice(2,-1)).every(p=>p.length===1&&
    (["Copy","Clone","PartialEq","Eq"].includes(p[0])||debug&&p[0]==="Debug"));
}
// The native map can represent a typed empty map without Ord. Entry
// operations additionally need proof of the default discriminant order.
export function orderedKey(type:Ref,requireOrd=false):boolean{
  const t=underlying(type);
  if(!t.def)return scalar.test(t.name)||t.name==="Cow"&&sameType(t.args[0],ref("str"));
  const def=t.def;
  if(!def.choices||requireOrd&&!derives(def,"Ord"))return false;
  for(const item of def.choices.values()){
    if(item.fields||item.tuple&&(!item.args.length||item.args.length>2))return false;
    for(const arg of item.args){
      const nested=underlying(arg).def;
      if(!nested?.choices||[...nested.choices.values()].some(v=>v.fields||v.tuple)||
          requireOrd&&!derives(nested,"Ord"))return false;
    }
  }
  return true;
}
function aliasArgs(row:Row,start:number){
  if(row[start]!=="<")return {args:[],end:start};
  const end=close(row,start)+1;
  const args=parts(row.slice(start+1,end-1));
  return {args,end};
}

export class RecordSchema{
  constructor(readonly explicitStatic=false){}
  readonly modules=new Map<RecordScope,Map<string,Definition>>();
  readonly sliceMacros=new Map<RecordScope,Map<string,Row>>();
  readonly procedures=new Map<RecordScope,Map<string,FunctionItem>>();
  readonly orderedEnums=new Set<Definition>();
  // orderedKey has checked every payload before the enum enters this set.
  // Keep all of its keys on a single object layout, even unit variants.
  orderedSlots(def:Definition){
    if(!this.orderedEnums.has(def)||!def.choices)return 0;
    let slots=0;
    for(const v of def.choices.values())slots=Math.max(slots,v.args.length);
    return slots;
  }
  sealed=false;
  private bindings=new Map<RecordScope,Map<string,RecordBinding|undefined>>();
  // Each dependent module may declare additional enums of its own. Keep
  // their nominal identities out of the cached, shared record family.
  fork(){
    const out=new RecordSchema(this.explicitStatic);
    for(const [owner,defs] of this.modules)out.modules.set(owner,new Map(defs));
    for(const [owner,macros] of this.sliceMacros)out.sliceMacros.set(owner,new Map(macros));
    for(const [owner,fns] of this.procedures)out.procedures.set(owner,fns);
    for(const d of this.orderedEnums)out.orderedEnums.add(d);
    out.bindings=this.bindings;
    out.sealed=this.sealed;
    return out;
  }
  unitEnum(scope:RecordScope,name:string){
    const binding=this.find(scope,[name]),decl=scope.source().items.get(name);
    if(!binding||binding.owner!==scope||binding.name!==name||binding.kind!=="enum"||
       !decl||decl.row[decl.start+2]!=="{"||!decl.attrs.every(a=>enumAttribute(a)))
      throw SyntaxError("expected local enum "+name);
    let types=this.modules.get(scope);
    if(!types)this.modules.set(scope,types=new Map());
    const cached=types.get(name);
    if(cached){
      if(!cached.choices||[...cached.choices.values()].some(v=>v.fields||v.tuple))throw SyntaxError("expected unit enum "+name);
      return cached;
    }
    const choices=new Map<string,Payload>();
    for(const v of variants(decl.row.slice(decl.start+3,-1)).values()){
      if(v.tuple||v.fields)throw SyntaxError("expected unit variant "+v.name);
      choices.set(v.name,{...v,args:[]});
    }
    const d:Definition={...binding,name:typeName(name),decl,source:decl.row.join(" "),choices};
    types.set(name,d);
    return d;
  }
  find(scope:RecordScope,path:Row){
    let cache=this.bindings.get(scope);
    if(!cache)this.bindings.set(scope,cache=new Map());
    const id=path.join("::");
    if(!cache.has(id))cache.set(id,scope.find(path));
    return cache.get(id);
  }
  *members(def:RecordBinding,expanded=false){
    const scopes=new Set([def.owner,...def.owner.implementations(def.name)]);
    for(const scope of scopes)for(const decl of expanded?
        [...scope.source().implementations,...scope.expandedImpls()]:scope.source().implementations){
      const {row,start}=decl;
      if(decl.attrs.some(a=>!metadataAttribute(a))||!identifierToken(row[start+1]))continue;
      const target=pathAt(row,start+1);
      if(row[target.end]!=="{")continue;
      const receiver=this.find(scope,target.path);
      if(receiver?.owner!==def.owner||receiver.name!==def.name)continue;
      for(let i=target.end+1;i<row.length-1;){
        const k=visibility(row,attributes(row,i).end).end;
        let end=itemEnd(row,k);
        if(row[k]==="const"&&row[k+1]!=="fn"&&row[end]===";")end++;
        if(end<=i)throw SyntaxError("invalid impl item "+def.name);
        if(row[k]==="fn"||row[k]==="const"){
          const member=declaration(row.slice(i,end));
          if(member.attrs.every(a=>metadataAttribute(a)))yield {...member,scope,receiver:target.path};
        }
        i=end;
      }
    }
  }
  type(owner:RecordScope,row:Row,params:Row=[]):Ref{
    if(row[0]==="&"){
      const i=row[1]==="'"&&row[2]==="static"?3:1;
      if(row[i]!=="["&&row[i]!=="str")throw SyntaxError("unsupported record borrow "+row.join(" "));
      const inner=this.type(owner,row.slice(i),params);
      return this.explicitStatic&&i===3&&inner.name==="str"&&!inner.def?{...inner,staticStr:true}:inner;
    }
    if((row[0]==="["||row[0]==="(")&&groupEnd(row,0)===row.length){
      const types=parts(row.slice(1,-1)).map(p=>this.type(owner,p,params));
      if(row[0]==="["&&types.length!==1)throw SyntaxError("unsupported record slice");
      return ref(row[0]+row.at(-1),types);
    }
    const {path,end}=pathAt(row),name=path.at(-1)!;
    const app=aliasArgs(row,end);
    if(app.end!==row.length)throw SyntaxError("unsupported field type "+row.join(" "));
    if(path.length===1&&!app.args.length&&(params.includes(name)||scalar.test(name)&&owner.prelude(name)))return ref(name);
    const prelude=path.length===1&&["Option","Vec","Result"].includes(name)&&owner.prelude(name);
    const b=prelude?undefined:this.find(owner,path);
    const native=prelude?name:b&&builtin(b);
    if(native==="Cow"&&app.args[0]?.join(" ")==="' static")app.args.shift();
    const args=app.args.map(p=>this.type(owner,p,params));
    if(b?.symbolType&&!args.length)return ref("Symbol");
    if(native){
      if(args.length!==(native==="BTreeMap"||native==="Result"?2:1))throw SyntaxError("incorrect type arity "+name);
      if(native==="NonZero"&&(args[0].def||!["u8","u16","u32","u64"].includes(args[0].name)))
        throw SyntaxError("unsupported NonZero width "+name);
      if(native==="BTreeMap"){
        if(!orderedKey(args[0]))throw SyntaxError("unsupported ordered key "+typeText(args[0]));
        const key=underlying(args[0]).def;
        if(key)this.orderedEnums.add(key);
      }
      return ref(native,args);
    }
    if(!b?.owner.local)throw SyntaxError("unresolved record type "+owner.id+" "+path.join("::"));
    const def=this.include(b);
    if(args.length!==(def.params?.length??0))throw SyntaxError("unexpected record type arguments "+name);
    return ref(name,args,def);
  }
  include(binding:RecordBinding):Definition{
    const {owner,name,kind,expanded,flags}=binding;
    let map=this.modules.get(owner);
    if(!map)this.modules.set(owner,map=new Map());
    const cached=map.get(name);
    if(cached)return cached;
    if(this.sealed)throw SyntaxError("type outside the current record family "+name);
    const decl=owner.source().items.get(name);
    if(!decl&&!expanded&&!flags)throw SyntaxError("missing record declaration "+owner.id+"::"+name);
    typeName(name);
    const source=expanded?"pub enum "+name+" { "+expanded.join(" ")+" }":
      [(decl?.row??[]).join(" "),flags?.source].filter(Boolean).join("\n");
    const def:Definition={...binding,decl,source};
    map.set(name,def);
    if(flags)return def;
    const row=decl?.row??[],at=decl?.start??0;
    if(!expanded&&row[at]!==kind)throw SyntaxError("declaration mismatch "+name);
    if(kind==="type"){
      const app=aliasArgs(row,at+2);
      def.params=app.args.map(p=>{
        if(p.length!==1)throw SyntaxError("unsupported alias parameters "+name);
        return typeName(p[0]);
      });
      if(row[app.end]!=="="||row.at(-1)!==";")throw SyntaxError("unsupported alias "+name);
      def.alias=this.type(owner,row.slice(app.end+1,-1),def.params);
    }else if(kind==="struct"&&decl){
      const fields=structure(decl);
      if(fields){
        def.fields=new Map();
        for(const f of fields.values())def.fields.set(f.name,{...f,ref:this.type(owner,f.type)});
      }else if(row[at+2]==="("&&row[at+3]==="pub"&&scalar.test(row[at+4])&&row.slice(at+5).join("")===");"){
        def.scalar=this.type(owner,[row[at+4]]);
        def.constants=new Map();
        for(const member of this.members(def)){
          const value=member.row.slice(member.start);
          if(value[0]==="const"&&value[2]===":"&&value[3]==="Self"&&value[4]==="="&&
              [name,"Self"].includes(value[5])&&value[6]==="("&&value.slice(8).join("")===");"){
            def.constants.set(typeName(value[1]),member);
          }
        }
      }else throw SyntaxError("unsupported record shape "+name);
    }else if(kind==="enum"&&(expanded||row[at+2]==="{")){
      def.choices=new Map();
      for(const v of variants(expanded??row.slice(at+3,-1)).values()){
        const types=v.tuple??[...v.fields?.values()??[]].map(f=>f.type);
        def.choices.set(v.name,{...v,args:types.map(t=>this.type(owner,t))});
      }
    }else throw SyntaxError("unsupported record dependency "+name);
    return def;
  }
  // A parent record and its by-value fields share one set of declarations.
  // Discover incoming edges too, so importing either end produces exactly
  // the same provider regardless of translation order or incremental runs.
  connect(binding:RecordBinding){
    const {owner}=binding;
    const root=this.include(binding);
    if(!root.fields)throw SyntaxError("expected named record "+root.name);
    const defs=this.modules.get(owner)!;
    let count=0;
    while(count!==defs.size){
      count=defs.size;
      for(const [name,decl] of owner.source().items){
        if(defs.has(name)||decl.row[decl.start]!=="struct")continue;
        let fields;
        try{fields=structure(decl);}catch(error){if(error instanceof SyntaxError)continue;throw error;}
        if(!fields||![...fields.values()].some(f=>f.type.length===1&&defs.get(f.type[0])?.fields))continue;
        const parent=this.find(owner,[name]);
        if(parent?.owner===owner)this.include(parent);
      }
    }
    return root;
  }
}
