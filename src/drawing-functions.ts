import {implementationItems} from "./associated-impl-syntax";
import {Drawing,expect} from "./drawing-expressions";
import {drawingInputs,graphConstructors} from "./drawing-inputs";
import {outside,type Row} from "./item-syntax";
import {method,type Method} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {bindingParts,forParts,statements} from "./visitor-syntax";

type Env=Parameters<Drawing["bind"]>[0];
function parameter(row:Row,life:string){
  const name=row.join("");
  if(["bool","DefId","BasicBlock"].includes(name))return {type:name,ts:name};
  if(life&&name==="TyCtxt<'"+life+">")return {type:"TyCtxt",ts:"TyCtxt<$"+life+">"};
  if(name==="&Body<'_>")return {type:"Body",ts:"Body<unknown>"};
  throw SyntaxError("unsupported drawing input "+name);
}
function signature(fn:Method){
  need(fn.body&&!fn.receiver&&!fn.predicates.length&&fn.generics.length<=1&&
    fn.generics.every(r=>r.length===2&&r[0]==="'")&&!fn.decl.attrs.length&&fn.decl.row[fn.decl.start]==="fn",
    "expected graph function");
  const life=fn.generics.length?typeName(fn.generics[0][1]):"";
  const result=fn.result.join(""),params=fn.params.map(p=>({...parameter(p.type,life),name:p.name}));
  need(["String","Graph","Node","Edge"].includes(result)&&(!life||params.some(p=>p.type==="TyCtxt")),"drawing signature");
  const name=typeName(fn.name),args=params.map(p=>p.name+": "+p.ts);
  const header=(fn.decl.vis?"export ":"")+"function "+name+(life?"<$"+life+">":"")+"("+args.join(", ")+"): "+
    (result==="String"?"string":result)+" {";
  return {name,header,params,result,body:fn.body};
}
function body(d:Drawing,env:Env,row:Row,offset:number,notes:(i:number)=>Row,result?:string){
  const out:Row=[];
  let returned=false;
  for(const stmt of statements(row)){
    const {head,kind,at,block}=stmt;
    out.push(...notes(offset+at+1));
    if(kind==="let"){
      const {mut,pattern,value}=bindingParts(head),v=d.expr(value,env);
      const i=outside(pattern,":"),annotation=pattern.slice(i+1).join("");
      need(i===pattern.length||annotation===v.type,"drawing annotation");
      let local:string;
      if(i===1){
        local=pattern[0];
        if(!result&&env.has(local)&&!row.slice(0,at).includes(local)&&!value.some((t,i)=>t===local&&value[i-1]!=="."))env.delete(local);
        need(!["unit","written","pair"].includes(v.type),"unsupported stored value");
        d.bind(env,local,{type:v.type,code:local,mut});
      }else{
        need(!mut&&i===5&&pattern[0]==="("&&pattern[2]===","&&pattern[4]===")"&&v.type==="pair","expected string pair");
        for(const k of [pattern[1],pattern[3]])d.bind(env,k,{type:"String",code:k});
        local="["+pattern[1]+", "+pattern[3]+"]";
      }
      const ts=annotation||v.code==="[]" ? ": "+v.type.replace("String","string"):"";
      out.push("let "+local+ts+" = "+v.code+";");
    }else if(kind==="for"&&block){
      const {pattern,value}=forParts(head),it=d.expr(value,env);
      need((it.type==="BlocksIter"||it.type==="Edges")&&pattern.length===5&&pattern[0]==="("&&
        pattern[2]===","&&pattern[4]===")","expected enumerated or zipped pairs");
      const locals=new Map(env),slots=it.type==="BlocksIter"?["BasicBlock","Data"]:["BasicBlock","String"];
      const ids=[pattern[1],pattern[3]].map((k,j)=>{
        if(k==="_")return "";
        d.bind(locals,k,{type:slots[j],code:k});
        return k;
      });
      let patternText:string;
      if(it.type==="BlocksIter"){
        need(ids[0]&&!ids[1],"expected index-only enumeration");
        patternText=ids[0];
      }else{
        const pair=ids.flatMap((id,i)=>{
          const field=i===0?"target":"label";
          return id?[id===field?id:field+": "+id]:[];
        });
        patternText="{ "+pair.join(", ")+" }";
      }
      out.push("for (let "+patternText+" of "+it.code+") {",
        indent(body(d,locals,block,offset+at+head.length+2,notes)),"}");
    }else{
      need(kind==="expression","unsupported drawing statement");
      const tail=stmt.tail&&result;
      out.push((tail?"return ":"")+expect(d.expr(head,env),tail||"unit")+";");
      if(tail)returned=true;
    }
  }
  need(!result||returned,"missing drawing return value");
  return out.join("\n");
}

export function drawingFunctions(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("gsgdt"))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan)return;
  const {groups,items,notes}=plan,names=groups[0]?.map(u=>u.local);
  if(!names||names.slice().sort().join()!=="Edge,Graph,Node,NodeStyle"||groups.length!==2||
     groups[0].some(u=>u.path.join(".")!=="gsgdt."+u.local||u.glob)||groups[1].length!==1||
     !groups[1][0].glob||groups[1][0].path.join(".")!=="crate.mir")return;
  const ctx=index(),d=new Drawing();
  graphConstructors(ctx.scope);
  const fns=items.map(({d:decl,at})=>{
    const fn=method(decl);
    need(fn,"invalid function");
    const h=signature(fn);
    need(!d.functions.has(h.name)&&![...names,"FmtBuf","enumerated_rows","zip_labels","Array","String","Vec","Default","Some","format"].includes(h.name),
      "duplicate or reserved drawing function");
    d.functions.set(h.name,{args:h.params.map(p=>p.type),result:h.result});
    return {...h,offset:at+decl.row.length-h.body.length-1};
  });
  const out:Row=[];
  for(const f of fns){
    const env:Env=new Map();
    for(const p of f.params)d.bind(env,p.name,{type:p.type,code:p.name});
    out.push("",...notes(f.offset),f.header,indent(body(d,env,f.body,f.offset,notes,f.result)),"}");
  }
  const dep=drawingInputs(ctx,d.options);
  return [
    'import { '+names.join(", ")+', FmtBuf, enumerated_rows, zip_labels, type bool, type Vec } from "@rc2ts/collections";',
    'import type { Body, TyCtxt, BasicBlock, DefId } from '+JSON.stringify(dep)+';',
    ...out,...notes(Infinity),"",
  ].join("\n");
}
