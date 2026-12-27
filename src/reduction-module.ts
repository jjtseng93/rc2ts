import {reductionTests} from "./reduction-tests";
import {collections} from "./collection-types";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {ty} from "./ordered-types";
import type {Method} from "./receiver-types";
import {indent} from "./record-code";
import type {RecordIndex} from "./record-index";
import {ReductionBody} from "./reduction-body";
import {graphBody} from "./reduction-graph";
import {inputs,type Inputs,type Layout} from "./reduction-inputs";
import {address,indexedType,keyType,show} from "./reduction-types";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

function render(c:Inputs,fn:Method,at:number,debug:boolean,rec?:Layout){
  const offset=at+fn.decl.row.length-fn.body!.length-1;
  const pre=c.notes(offset+1),pub=fn.decl.vis?"export ":"";
  if(fn.predicates.length||fn.generics.some(p=>p.includes("::")))
    return [...pre,pub+graphBody(c,fn,offset)].join("\n");
  need(rec||fn.generics.length===1,"missing indexed generic");
  const key=keyType(rec?.key??fn.generics[0][0]),body=new ReductionBody(c,key,rec);
  const generic=rec?rec.key+" extends Idx":address(fn.generics[0],c,key);
  if(fn.receiver&&rec)body.env.set("self",{t:ty(rec.name,key),code:"self",mut:fn.receiver==="mut"});
  const args=fn.params.map(p=>{
    const t=indexedType(p.type,c,key,rec);
    return body.bind(p.name,t,p.mutable)+": "+show(t);
  });
  const result=indexedType(fn.result,c,key,rec),code=body.block(fn.body!,result,offset,debug);
  const header=(!rec?pub+"function ":fn.receiver?"":"static ")+fn.name+(fn.receiver?"":"<"+generic+">")+
    "("+args.join(", ")+")"+(result.name==="void"||result.name===rec?.name?"":": "+show(result));
  const self=body.usesSelf?"const { self } = this;\n":"";
  return [...pre,header+" {",indent(self+code),"}"].join("\n");
}

export function reductionModule(tokens:Row,ctx:RecordIndex,debug:boolean){
  const c=inputs(tokens,ctx),{notes,items,api,graph,uf,p}=c;
  const top=notes(items[0].at),lines:Row=[];
  for(const {d,kind,at} of items){
    const {row,start}=d,id=row[start+1];
    lines.push(...notes(at+1),...d.attrs.map(a=>attributeComment(["#","[",...a,"]"])));
    if(kind==="fn")lines.push(render(c,c.fns.get(id)!,at,debug));
    else if(kind==="struct"){
      const rec=c.records.get(id)!,key=keyType(rec.key);
      need(!rec.methods||!c.names.has(id+"Data"),"indexed storage name collision");
      const type=id+(rec.methods?"Data":"")+"<"+key.name+(rec.bound?" extends Idx":"")+">";
      lines.push((d.vis?"export ":"")+"interface "+type+" {");
      let pos=at+row.indexOf("{")+1;
      for(const field of rec.fields.values()){
        const t=indexedType(field.type,c,key,rec);
        while(pos<at+row.length&&row[pos-at]!==field.name)pos++;
        lines.push(...notes(pos+1).map(indent),"    "+field.name+": "+show(t)+",");
        pos+=field.type.length+2;
      }
      lines.push("}");
    }else{
      const rec=c.methods.get(at)!;
      lines.push("class "+rec.name+"<"+rec.key+" extends Idx> {",
        "    constructor(private self: "+rec.name+"Data<"+rec.key+">) {}");
      let pos=at+row.indexOf("{")+1;
      for(const fn of rec.methods!.values()){
        lines.push("",indent(render(c,fn,pos,debug,rec)));
        pos+=fn.decl.row.length;
      }
      lines.push("}");
    }
    lines.push(...notes(at+row.length),"");
  }
  const names=["DenseBitSet","Idx","IndexView as IndexSlice","Vec","bool","Some","None","assert","expect","index","Rows","Slots","iter_nodes"];
  if(debug)names.push("debug_assert","debug_assert_eq");
  const data=p.a.name;
  p.publish(ctx);
  return [...top,'import type * as '+graph+' from "'+api.publish()+'";',
    'import { '+uf.name+' } from "'+ctx.link(uf.owner,uf.owner.id)+'";',
    'import { '+names.join(", ")+' } from "'+collections+'";',
    ...(c.groups.flat().some(u=>u.vis)?['export type { '+data+' } from "'+p.spec+'";']:[]),
    'import { '+data+', '+p.op+' } from "'+p.spec+'";',"",...lines,...notes(Infinity)].join("\n").trimEnd()+"\n";
}

export function reductions(tokens:Row,resolve:ResolveUse){
  if(resolve.recordIndex&&resolve.cfg?.has("test")&&tokens.includes("sort_by_key")&&tokens.includes("join")&&tokens.includes("Successors")){
    try{return reductionTests(tokens,resolve.recordIndex());}catch(e){if(!(e instanceof SyntaxError))throw e;}
  }
  if(!resolve.recordIndex||!tokens.includes("reduce")||!tokens.includes("IndexVec")||!tokens.includes("DenseBitSet"))return;
  try{return reductionModule(tokens,resolve.recordIndex(),resolve.cfg?.has("debug_assertions")??true);}
  catch(e){if(!(e instanceof SyntaxError))throw e;}
}
