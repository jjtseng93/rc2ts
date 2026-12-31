// An implementation for every implementor of another context trait.
// Check the public contract, the impl, and the delegated method separately.
import {bodyDeclaration,type ImplItem,type TypeItem} from "./body-declarations";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import {ident} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import {ProtocolEvidence} from "./protocol-evidence";
import {equivalent,forwarding,signature} from "./protocol-methods";
import type {ProtocolTypes} from "./protocol-types";
import {decl} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordScope} from "./record-index";

function member(m:TypeItem){
  ensure(!m.vis&&!m.modifiers.length&&!m.predicates.length&&m.attrs.every(a=>metadataAttribute(a,"member")),
    "unsupported protocol slot "+m.name);
}
function slot(types:ProtocolTypes,proof:ProtocolEvidence,scope:RecordScope,self:string,m:TypeItem,
  contract:TypeItem,projected:boolean){
  member(m);
  member(contract);
  const t=m.target;
  ensure(t&&!contract.target&&!m.bounds.length&&m.params.length===contract.params.length&&m.params.length<=1,
    "unexpected slot declaration "+m.name);
  const env=types.environment(self);
  const params=types.generics(m,env);
  ensure(sameRow(params,types.generics(contract,types.environment(self,scope))),"slot argument mismatch "+m.name);
  proof.associated(t,contract.bounds,scope);
  const result=types.type(t,env);
  if(projected||m.params.length){
    ensure(t.kind==="path"&&t.path.segments.length===2&&t.path.segments[0]===self&&t.path.segments[1]===m.name&&
      t.path.args[1].every((a,i)=>a.row.length===1&&a.row[0]===m.params[i].name),"non-identity slot forwarding");
    const source=types.slots.get(m.name);
    ensure(source&&sameRow(params,types.generics(source,types.environment(self))),"unequal type family "+m.name);
  }
  return "readonly "+ident(m.name)+": "+(m.params.length?self+"["+JSON.stringify(m.name)+"]":result)+";";
}

export function protocolForward(types:ProtocolTypes,impl:ImplItem){
  const p=impl.params[0],t=impl.trait;
  ensure(!impl.vis&&!impl.negative&&!impl.modifiers.length&&!impl.predicates.length&&impl.params.length===1&&
    p.kind==="type"&&!p.attrs.length&&!p.default&&p.bounds.length===1&&p.bounds[0].row.length===1&&
    p.bounds[0].row[0]===types.trait.name&&impl.attrs.every(a=>metadataAttribute(a))&&impl.self.row.length===1&&
    impl.self.row[0]===p.name&&t?.kind==="path"&&!t.path.call&&!t.path.qualifier&&t.path.args.every(a=>!a.length),
    "expected a blanket context implementation");
  const b=types.inputs.binding(t.path.segments);
  ensure(b.kind==="trait"&&b.owner.local&&b.owner!==types.scope,"invalid forwarded trait");
  const d=bodyDeclaration(decl(b));
  ensure(d.kind==="trait"&&!d.alias&&!d.params.length&&!d.predicates.length&&!d.modifiers.length&&d.vis==="pub"&&
    d.attrs.every(a=>metadataAttribute(a))&&d.items.length===impl.items.length,"unsupported forwarded contract");
  const self=ident(p.name),name=ident(d.name),param=self+" extends "+types.trait.name+"<"+self+">";
  ensure(self===p.name&&self!=="Self"&&!types.inputs.local.has(name),"conflicting forwarded symbol");
  const proof=new ProtocolEvidence(types,self),seen=new Set<string>(),projected=new Set<string>();
  proof.verify(d,b.owner);
  for(const m of d.items)if(m.kind==="fn")for(let i=0;i<m.row.length;i++){
    if(m.row[i]==="Self"&&m.row[i+1]==="::")projected.add(m.row[i+2]);
  }
  const fields:string[]=[],methods:string[]=[];
  for(const m of impl.items){
    ensure((m.kind==="type"||m.kind==="fn")&&!seen.has(m.name),"duplicate protocol implementation");
    seen.add(m.name);
    const expected=d.items.find(a=>(a.kind==="type"||a.kind==="fn")&&a.name===m.name);
    if(m.kind==="type"){
      ensure(expected?.kind==="type","unknown protocol type "+m.name);
      fields.push(...m.notes,slot(types,proof,b.owner,self,m,expected,projected.has(m.name)));
    }else{
      ensure(expected?.kind==="fn"&&!expected.body&&equivalent(types.method(m,self,types.scope,true),
        types.method(expected,self,b.owner,true)),"mismatched method "+m.name);
      const sig=types.method(m,self);
      methods.push(...m.notes,"static "+signature(sig,param,true)+" {\n"+indent(forwarding(types,m,sig,self))+"\n}");
    }
  }
  return ["export type "+name+"<"+param+"> = {",indent(fields.join("\n")),"};",
    "export class impl"+name+" {",indent(methods.join("\n")),"}"].join("\n");
}
