import {outside,type Row} from "./item-syntax";
import {ty} from "./ordered-types";
import type {Method} from "./receiver-types";
import {indent,stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {shape} from "./record-repetitions";
import {ReductionExpr,nameOf} from "./reduction-expr";
import type {Inputs} from "./reduction-inputs";
import {need} from "./traversal-model";

// Generic map/collect pipelines can borrow another table while reducing
// successors. Look up every operation in the actual indexed implementation,
// keeping the closure and its receiver at the Rust call site.
export function graphBody(c:Inputs,fn:Method,at:number){
  const {graph,model:m}=c,slot="Node",{generics,predicates,params,result}=fn;
  const g=generics[0]?.[0],param=params[0];
  need(generics.length===1&&params.length===1&&!param.mutable&&param.type.join("")===g&&
      (generics[0].length===1&&predicates.length===1||generics[0].length>1&&!predicates.length)&&
      shape(predicates[0]??generics[0],"@g:@graph::Successors",{graph,g})&&
      shape(result,"@data<@g::@slot>",{data:c.p.a.name,g,slot}),"unsupported graph reduction signature");
  const id=typeName(param.name),key={...ty(typeName(g)+'["'+slot+'"]'),key:true};
  const state=new ReductionExpr(c,key),vars=new Set([id]),body=fn.body!,lines:Row=[];
  const table=(name:string)=>{
    const v=state.get(name);need(v.t.name===m.name&&v.mut,"missing mutable indexed receiver");return v.code;
  };
  function operation(name:string,receiver:boolean,args:Row,res:string){
    const f=m.methods.get(name);
    need(f&&!!f.receiver===receiver&&f.params.length===args.length&&f.params.every((v,i)=>m.ty(v.type)===args[i])&&m.ty(f.result)===res,
      "unknown indexed method "+name);
    return name;
  }
  function project(i:number,r:Row){
    const entry=shape(r,"@struct::<@g::@slot>::@ctor(@graph.num_nodes())",{g,slot,struct:m.name,graph:id});
    if(entry){
      const method=operation(entry.ctor,false,["usize"],m.name);
      return {t:ty(m.name,key),code:m.name+"."+method+"<"+key.name+">("+id+".num_nodes())"};
    }
    const collect=shape(r,"@receiver.@method()");
    if(collect){
      const method=operation(collect.method,true,[],m.snapshot);
      return {t:ty("IndexVec",key,key),code:table(collect.receiver)+"."+method+"().raw"};
    }
    const lookup=shape(r,"@xs.into_iter().map(|@x| @ys[@x]).collect()");
    if(lookup){
      const xs=state.get(lookup.xs),ys=state.get(lookup.ys),x=nameOf(lookup.x);
      need(!vars.has(x)&&xs.t.name==="IndexVec"&&ys.t.name==="IndexVec","invalid scalar map");
      return {t:xs.t,code:xs.code+".map("+x+" => index("+ys.code+", "+x+"))"};
    }
    const msg=r.findIndex(t=>t.startsWith('"')||t.startsWith('r"'));
    const str=msg>=0?stringToken(r[msg]):undefined;
    need(str!==undefined,"unsupported collection pipeline");
    const src=r.slice();src[msg]="message";
    const h=shape(src,"@graph.iter_nodes().map(|@node| { @graph.successors(@node).reduce(|@a,@b| @table.@method(@a,@b)).expect(message) }).collect::<IndexVec<@g::@slot,@g::@slot>>()",{g,slot,graph:id});
    need(h&&new Set([h.node,h.a,h.b]).size===3&&[h.node,h.a,h.b].every(k=>!vars.has(k)),"unsupported reduction closure");
    const method=operation(h.method,true,[m.key,m.key],m.key),a=nameOf(h.a),b=nameOf(h.b),n=nameOf(h.node);
    const code=table(h.table)+"."+method+"("+a+", "+b+")";
    const expr=id+".successors("+n+").reduce(("+a+", "+b+") => "+code+")";
    return {t:ty("IndexVec",key,key),code:"iter_nodes<"+g+">("+id+").map("+n+" => {\n"+
      indent([...c.notes(i+r.length),"return expect("+expr+", "+JSON.stringify(str)+");"].join("\n"))+"\n})"};
  }
  let ret=false;
  for(let i=0;i<body.length;){
    lines.push(...c.notes(at+i+1));
    const j=outside(body,";",i);
    if(j===body.length){
      lines.push("return "+state.check(body.slice(i),ty(c.p.a.name,key))+";");
      ret=true;break;
    }
    const mut=body[i+1]==="mut",k=i+(mut?2:1),name=body[k];
    need(body[i]==="let"&&body[k+1]==="="&&name!==id,"unsupported indexed binding");
    const {t,code}=project(at+k+2,body.slice(k+2,j));
    const local=state.bind(name,t,mut,true);vars.add(local);
    lines.push("let "+local+" = "+code+";");
    i=j+1;
  }
  need(ret,"missing indexed result");
  return "function "+fn.name+"<"+g+" extends "+graph+".Successors>("+id+": "+g+"): "+c.p.a.name+"<"+key.name+"> {\n"+indent(lines.join("\n"))+"\n}";
}
