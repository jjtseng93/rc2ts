// Foreign items derive their lookup keys from TyCtxt::symbol_name. Keep
// both conversions of the owner and the two different bindings introduced
// by the Rust shadowing let in their original evaluation order.
import {argumentBuilders} from "./argument-builder";
import type {Row} from "./item-syntax";
import {listedPatterns} from "./lint-find";
import {MethodSyntax} from "./method-syntax";
import type {collect} from "./query-chain";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

export function setRecord(row:Row,table:string,report:string){
  const c=new MethodSyntax(row);
  c.need("fn");
  const fn=typeName(c.take()),p=shape(c.group("("),"@cx:TyCtxt<'_>,@items:&mut "+table+",@key:Symbol,@id:DefId,");
  need(p,"symbol parameters");
  const {cx,items,key,id}=p;
  c.need("{","if","let","Some","(");
  const old=typeName(c.take());
  c.need(")","=",items,".","set","(",key,",",id,")","{",report,"(",cx,",",key,",",old,",",id,")",";","}","}");
  c.done();
  need(new Set([...Object.values(p).map(typeName),old,report]).size===6,"update bindings");
  return {fn,field:"",lines:[
    `function ${fn}<tcx>(`,`    ${cx}: TyCtxt<tcx>,`,`    ${items}: ${table},`,`    ${key}: Symbol,`,`    ${id}: DefId,`,") {",
    `    let ${old} = ${items}.set(${key}, ${id});`,
    `    if (${old} !== null) {`,`        ${report}(${cx}, ${key}, ${old}, ${id});`,"    }","}"]};
}

export function observeInstance(row:Row,ctx:RecordIndex,query:RecordScope,table:string,register:string,
  refs:{generic:RecordBinding;inst:RecordBinding}){
  const c=new MethodSyntax(row);
  c.need("fn");
  const fn=typeName(c.take());
  c.need("<","'");
  const lt=typeName(c.take());c.need(">");
  const p=shape(c.group("("),"@cx:TyCtxt<'"+lt+">,@items:&mut "+table+",@fid:ForeignItemId,");
  need(p,"foreign item input");
  const {cx,items,fid}=p;
  c.need("{","let");
  const attrs=typeName(c.take());
  c.need("=",cx,".","hir_attrs","(",fid,".","owner_id",".","into","(",")",")",";","if","find_attr","!");
  const args=c.group("("),capture=shape(args,attrs+",@variant");
  need(capture&&!ctx.scope.find([capture.variant]),"attribute capture");
  const variant=typeName(capture.variant),kinds=listedPatterns(ctx.scope,"find_attr",args,attrs,variant,"()");
  const data=kinds.get(variant),tag=[...kinds.keys()].indexOf(variant);
  need(data&&!data.tuple&&!data.fields,"expected unit attribute");
  c.need("{","let");
  const id=typeName(c.take());
  c.need("=",fid,".","owner_id",".","def_id",";","let");
  const instance=typeName(c.take());
  c.need("=","Instance","::");
  const ctor=typeName(c.take());
  c.need("(",id,".","to_def_id","(",")",",","GenericArgs","::");
  const builder=typeName(c.take());
  c.need("(",cx,",",id,")",")",";","let");
  const symbol=typeName(c.take());
  c.need("=",cx,".","symbol_name","(",instance,")",";","let");
  const key=typeName(c.take()),raw=symbol===key?symbol+"_":symbol;
  c.need("=","Symbol","::","intern","(",symbol,".","name",")",";",register,"(",cx,",",items,",",key,",",fid,".","owner_id",".","to_def_id","(",")",")",";","}","}");
  c.done();
  const vars=[...Object.values(p).map(typeName),attrs,variant,id,instance,key,raw,register,"find_attr","Symbol","Instance","GenericArgs"];
  need(new Set(vars).size===vars.length,"shadowed instance inputs");
  const api=argumentBuilders(ctx,query,refs.generic,refs.inst,builder,ctor);
  const types=ctx.relative(refs.generic.owner).replace(/\/([^/]+)$/,"/@$1");
  return {fn,tag,variant,others:"",api:{...api,types},lines:[
    `function ${fn}<tcx>(`,`    ${cx}: TyCtxt<tcx>,`,`    ${items}: ${table},`,`    ${fid}: ForeignItemId,`,") {",
    `    let ${attrs} = ${cx}.hir_attrs(${fid}.owner_id.into());`,
    `    if (find_attr(${attrs}, ${variant})) {`,
    `        let ${id} = ${fid}.owner_id.def_id;`,
    `        let ${instance} = Instance.${ctor}(${id}.to_def_id(), GenericArgs.${builder}(${cx}, ${id}));`,
    `        let ${raw} = ${cx}.symbol_name(${instance});`,
    `        let ${key} = Symbol.intern(${raw}.name);`,
    `        ${register}(${cx}, ${items}, ${key}, ${fid}.owner_id.to_def_id());`,"    }","}"]};
}

export function chainRecords(a:ReturnType<typeof collect>,source:string,register:string){
  const {cx,vec,c,lines}=a;
  c.need("for");
  const item=typeName(c.take());
  c.need("in",cx,".","crates","(","(",")",")",".","iter","(",")",".","copied","(",")",".","chain","(","std","::","iter","::","once","(","LOCAL_CRATE",")",")","{","for");
  const pair=typeName(c.take());
  c.need("in",cx,".",source,"(",item,")",".","iter","(",")","{",register,"(",cx,",","&","mut",vec,",",pair,".","symbol",",",pair,".","def_id",")",";","}","}",vec,"}");
  c.done();
  need(new Set([cx,vec,item,pair,"LOCAL_CRATE","iter",register]).size===7,"record shadowing");
  lines.push("",`    for (let ${item} of ${cx}.crates().iter().copied().chain(iter.once(LOCAL_CRATE))) {`,
    `        for (let ${pair} of ${cx}.${source}(${item}).iter()) {`,
    `            ${register}(${cx}, ${vec}, ${pair}.symbol, ${pair}.def_id);`,
    "        }","    }","",`    return ${vec};`,"}");
}
