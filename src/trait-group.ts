// Assemble mixed parser modules in source order. A shared constant can
// be referenced before its initializer in Rust; use an accessor in TS
// for just those forward references.
import {read} from "./choice-head";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {declaration,type RecordIndex} from "./record-index";
import {itemEnd} from "./rust";
import {associatedType,constantImplementation,type Implementation} from "./trait-constants";
import {GroupMethods} from "./trait-group-methods";
import {mappingFamily} from "./trait-mapping-contract";
import {TraitProjections} from "./trait-projections";
import {Values} from "./trait-values";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

type Entry={key:string;docs:Row;row:Row;kind:string;plan?:Implementation;exported:boolean};
const comment=(t:string)=>t.startsWith("//");
export function parserGroup(tokens:Row,ctx:RecordIndex){
  const entries:Entry[]=[],structs=new Map<string,Entry>(),directives:Directives={uses:[],modules:[]};
  const constants=new Map<string,Row>(),plans:Implementation[]=[];
  let docs:Row=[];
  for(let pos=0;pos<tokens.length;){
    if(comment(tokens[pos])){docs.push(tokens[pos++]);continue;}
    if(!entries.length&&tokens[pos]==="use"){
      const end=readDirective(tokens,pos,directives);
      need(end>pos,"invalid import");pos=end;continue;
    }
    const end=itemEnd(tokens,pos);
    need(end>pos,"group item");
    const row=tokens.slice(pos,end),d=declaration(row.filter(t=>!comment(t)));
    const r=d.row.slice(d.start),kind=r[0],key=typeName(r[1]);
    const entry:Entry={key,kind,row,docs,exported:!!d.vis};
    if(kind==="struct"){
      need(!structs.has(key)&&(!d.attrs.length&&r.length===3&&r[2]===";"||
        d.attrs.length===1&&d.attrs[0].join("")==="derive(Default)"&&r[2]==="{"),"parser state shape");
      structs.set(key,entry);
    }else if(kind==="impl"){
      const item=structs.get(r[3]);
      need(item&&!item.plan&&!d.attrs.length,"associated parser impl");
      const plan=constantImplementation(ctx.scope,d,item.row.includes("{"));
      need(plan&&!plan.types.size&&plan.path.length===1,"associated parser");
      entry.plan=item.plan=plan;
      plans.push(plan);
    }else if(kind==="const"){
      need(!d.vis&&!d.attrs.length&&!constants.has(key),"shared parser constant");
      constants.set(key,row);
    }else need(kind==="fn"&&!d.attrs.length,"unexpected parser group item");
    entries.push(entry);pos=end;docs=[];
  }
  const owners=plans.filter(p=>p.trait.head.includes("Default"));
  need(owners.length===1&&plans.length===structs.size&&directives.uses.every(u=>!u.vis&&!u.extern),"mixed parser group");
  const graph=new TraitProjections(ctx),v=new Values(graph,ctx,true);
  const mapping=mappingFamily(graph,owners[0].trait);
  v.namedUnits=true;v.factories=new Map();v.symbols=new Map();
  const methods=v.groupMethods=new GroupMethods(v,mapping,directives.uses);
  for(const [key,row] of constants){
    const p=read(row,"const @name:@@@type=@@@expr;",{name:[key]});
    v.constants.set(key,associatedType(ctx.scope,p.type,true));v.forwards.add(key);
  }
  const lines:Row=[];
  for(const entry of entries){
    const {key,kind,plan,row}=entry;
    if(kind==="struct")continue;
    if(kind==="const"){
      const p=read(row,"const @name:@@@type=@@@expr;");
      const t=v.constants.get(key)!;
      v.constants.delete(key);
      lines.push(...entry.docs,"const "+key+": "+v.type(t)+" = "+v.expression(p.expr,t)+";","");
      v.constants.set(key,t);v.forwards.delete(key);
    }else if(kind==="fn"){
      lines.push(...entry.docs,methods.guard(key,row),"");
    }else if(plan){
      const def=structs.get(plan.name)!;
      const unit={docs:[...def.docs,...entry.docs],name:plan.name,exported:def.exported,body:row};
      if(plan===owners[0])lines.push(...unit.docs,methods.state(plan,def.row,row,def.exported),"");
      else lines.push(...v.implementation(plan,unit));
    }
  }
  lines.push(...docs);
  const imports=methods.imports();
  graph.publish();
  return [imports,"",...lines].join("\n");
}
