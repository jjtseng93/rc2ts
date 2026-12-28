// Only accept From<S> implementations whose signature proves that S can
// reach the borrowed receiver's Into<T> parameter. The receiver performs
// the conversion, so its caller still passes the original value.
import {readDirective,type Directives} from "./use";
import {metadataAttribute} from "./item-attributes";
import {functionHeader} from "./item-syntax";
import {typeName} from "./record-fields";
import {type RecordBinding} from "./record-index";
import {type ReceiverGraph} from "./receiver-contract";
import {Factories} from "./receiver-factory";
import {projectConversions} from "./payload-products";
import {id,implementations,type Input} from "./receiver-inputs";
import {bind,decl,equal,formals,members,method,resolve,scalar,ty,type Method,type Type} from "./receiver-types";

function fromSources(target:RecordBinding){
  const s=target.owner,types:Type[]=[];
  if(target.kind!=="struct"||formals(target).params.length||!s.prelude("From"))
    throw SyntaxError("unsupported conversion target "+target.name);
  for(const {trait,row,open} of implementations(target)){
    if(trait[0]!=="From"||trait[1]!=="<"||trait.at(-1)!==">")continue;
    const slot=resolve(s,trait.slice(2,-1),new Map());
    if(!slot.binding||slot.binding.kind!=="struct"||!slot.binding.owner.local||
       slot.args.length||slot.borrow||types.some(t=>equal(t,slot)))throw SyntaxError("invalid From argument");
    const all=[...members(row,open)],fn=all.length===1&&method(all[0]);
    const result=ty(target.name,[],target);
    if(!fn||fn.receiver||!fn.body?.length||fn.name!=="from"||fn.params.length!==1||fn.generics.length||fn.predicates.length||
       fn.decl.vis||fn.decl.attrs.some(a=>!metadataAttribute(a))||
       !equal(resolve(s,fn.params[0].type,new Map()),slot)||
       !equal(resolve(s,fn.result,new Map([["Self",result]])),result))throw SyntaxError("invalid From implementation");
    types.push(slot);
  }
  if(!types.length)throw SyntaxError("unverified conversion sources");
  return types;
}

function intoReceiver(input:Input,fn:Method){
  const {owner}=input.b,g=fn.generics[0];
  function owned(name:string){
    const b=owner.find([name]);
    return b?.kind==="struct"&&b.owner===owner&&decl(b).vis==="pub"&&!formals(b).params.length;
  }
  if(!g||g[1]!==":"||g[2]!=="Into"||g[3]!=="<"||g.at(-1)!==">"||fn.generics.length!==1||
     !fn.params.length||fn.params[0].type.join("")!==g[0]||fn.predicates.length||!fn.body||
     fn.params.slice(1).some(p=>p.type.length!==1||!scalar(p.type[0])&&!owned(p.type[0]))||
     fn.result.length||fn.receiver!=="mut"||fn.decl.attrs.some(a=>!metadataAttribute(a)))return;
  bind(fn.generics,undefined,bind(input.params));
  const target=resolve(owner,g.slice(4,-1),new Map());
  if(!target.binding||target.binding.owner!==owner||target.borrow||target.args.length||!owner.prelude("Into"))
    throw SyntaxError("unresolved Into bound");
  const param=ty(typeName(g[0]));
  return {fn,params:[param,...fn.params.slice(1).map(p=>resolve(owner,p.type,new Map()))],result:ty("()"),bounds:new Map<string,Type>(),into:fromSources(target.binding),target:target.binding};
}

// Use the visible re-export when it resolves to the exact same item.
// A private implementation module should not leak into the public path.
function importedPath(owner:RecordBinding["owner"],b:RecordBinding){
  for(const row of owner.source().uses){
    const d:Directives={uses:[],modules:[]};
    if(readDirective(row,0,d)!==row.length)continue;
    for(const use of d.uses){
      if(use.glob||use.local!==b.name||use.path[0]!==b.owner.id.split("::")[0])continue;
      const actual=owner.find(use.path);
      if(actual&&actual.owner===b.owner&&actual.name===b.name)return "@/"+use.path.join("/");
    }
  }
}

export function collectFactories(graph:ReceiverGraph){
  const factories=new Factories(graph);
  for(const input of graph.inputs.shapes.values()){
    if(input.b.owner!==graph.api.b.owner)continue;
    const order=new Map<string,number>();
    for(const {trait,row,open,params} of implementations(input.b)){
      if(trait.length||params.some((p,i)=>p.join(" ")!==input.params[i].join(" ")))continue;
      for(const d of members(row,open)){
        if(d.vis!=="pub")continue;
        const h=functionHeader(d.row,d.start+Number(d.row[d.start]==="const"));
        if(h)order.set(h.name,order.size);
        if(!d.row.includes("Into"))continue;
        if(!h||h.generics.length!==1||h.params.length<2||h.result.length||h.params[0].join(" ")!=="& mut self")continue;
        const fn=method(d),op=fn&&intoReceiver(input,fn);
        if(!fn||!op)continue;
        if(input.ops.has(fn.name))throw SyntaxError("conflicting method "+fn.name);
        input.ops.set(fn.name,op);
        for(const t of op.into)if(!factories.models.has(id(t.binding!)))factories.prepare(t.binding!);
      }
    }
    input.ops=new Map([...input.ops].sort(([a],[b])=>order.get(a)!-order.get(b)!));
  }
  for(const model of factories.models.values()){
    if(model.b.owner!==graph.api.b.owner)graph.section(model.b.owner,importedPath(graph.api.b.owner,model.b));
    factories.project(model);
    if(model.b.owner!==graph.api.b.owner){
      const local=graph.api.b.owner.find([model.b.name]);
      if(local&&id(local)===id(model.b)){
        graph.text(graph.base,ty(model.b.name,[],model.b));
        graph.base.forward.add(model.b.name);
        // A constructor's field type is often imported alongside the
        // product by the parent and reused by its private children.
        for(const type of model.fields.values()){
          const target=type.binding;
          if(!target||target.owner!==model.b.owner||target.kind!=="enum")continue;
          const item=graph.api.b.owner.find([target.name]);
          if(item&&id(item)===id(target)){
            graph.text(graph.base,type);
            graph.base.forward.add(target.name);
          }
        }
      }
    }
  }
  const targets=new Map<string,RecordBinding>();
  for(const input of graph.inputs.shapes.values())for(const op of input.ops.values())
    if(op.target)targets.set(id(op.target),op.target);
  const converted=projectConversions(factories,targets.values());
  for(const input of graph.inputs.shapes.values())for(const op of input.ops.values())
    if(op.target&&converted.has(id(op.target)))op.into!.push(ty(op.target.name,[],op.target));
  return factories;
}
