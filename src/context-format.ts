// Structural Debug implementations in different declaring modules may
// switch write! arguments based on a flag from the current session.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {stdFormat} from "./body-format-inputs";
import {bind,inside,print,read} from "./choice-head";
import {storageKind} from "./collection-types";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {decl} from "./receiver-types";
import {stringToken} from "./record-code";
import {recordFields,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex,RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {need} from "./traversal-model";

type Input={
  b:RecordBinding;
  namespace:string;
  name:string;
  head:string;
  params:string;
  args:string;
  out:string;
  body:Row;
  notes:Row;
};

function members(item:Input){
  const {row,start,vis}=decl(item.b);
  const head=read(row.slice(start),"struct "+item.b.name+"<'@l"+(item.params?",@T":"")+"> @@body");
  const fields=recordFields(inside(head.body),r=>!!shape(r,"type_foldable(identity)")||!!shape(r,"type_visitable(ignore)"));
  need(vis==="pub"&&[...fields.values()].every(f=>f.vis==="pub"&&!f.initial),"public Debug inputs");
  return {fields,head};
}

function writer(item:Input,tokens:Row,call="write"){
  const m=read(tokens,"write!@@args"),[out,literal,...args]=parts(inside(m.args,"("));
  need(out?.length===1&&out[0]===item.out&&literal?.length===1,"write! target");
  const text=stringToken(literal[0]);
  need(text!==undefined,"write! string");
  const {fields}=members(item),values:Row=[];
  const rest=text.replace(/\{(:\?)?\}/g,(_,debug)=>{
    const a=read(args[values.length]??[],"self.@field"),key=a.field[0],f=fields.get(key);
    need(f&&!!debug!==!!shape(f.type,"usize"),"Debug or decimal placeholder for "+key);
    values.push(print(a,"self.@field"));return "";
  });
  need(values.length===args.length&&!/[{}]/.test(rest),"format arguments in declaration order");
  return "return "+call+"("+[item.out,JSON.stringify(text),...values].join(", ")+");";
}

function inputs(ctx:RecordIndex,direct:Input,conditional:Input,plain:Input){
  const owner=conditional.b.owner,project=direct.b.owner;
  need(project===plain.b.owner&&owner!==project&&sameBinding(owner.find([plain.b.name]),plain.b),"project reexport");
  const a=members(direct),b=members(conditional),c=members(plain);
  const pair=[...a.fields.values()],record=[...b.fields.values()],single=[...c.fields.values()];
  need(pair.length===2&&record.length===4&&single.length===1,"Debug record layouts");
  const alias=read(pair[1].type,"@many<'@l>",a.head).many[0];
  const values=binding(project,alias,"type");
  need(values.owner===owner&&shape(pair[0].type,a.head.T[0]),"generic and nested inputs");
  const body=(x:RecordBinding)=>decl(x).row.slice(decl(x).start);
  const list=read(body(values),"type "+alias+"<'@l> = ThinVec<@one<'@l>>;");
  const thin=owner.find(["ThinVec"]),one=binding(owner,list.one[0],"type");
  need(thin&&storageKind(thin)==="ThinVec"&&one.owner===owner,"obligation list type");
  read(body(one),"type "+one.name+"<'@l> = "+conditional.b.name+"<'@l,ty::Predicate<'@l>>;");
  const l=b.head.l[0],cause=read(record[0].type,"@cause<'"+l+">").cause;
  need(owner.find(cause)?.kind==="struct"&&shape(record[1].type,"ty::ParamEnv<'"+l+">")&&
    owner.find(["ty","ParamEnv"])&&shape(record[2].type,b.head.T[0])&&shape(record[3].type,"usize")&&
    owner.primitive("usize")&&shape(single[0].type,"ty::error::TypeError<'"+c.head.l[0]+">")&&
    project.find(["ty","error","TypeError"]),"external formatted fields");
  const imports='import type { debug_fmt as fmt } from "@rc2ts/collections";';
  ctx.provide(owner,"fmt",[imports,'export { debug_fmt as fmt, write_debug as write, write_record } from "@rc2ts/collections";',
    'export type '+conditional.b.name+'<tcx, T> = {',
    ...record.map((v,i)=>"    "+v.name+": "+["fmt.Debug","fmt.Debug","T","number | bigint"][i]+";"),
    '};','export type { '+plain.b.name+' } from "'+ctx.relative(project,"fmt")+'";',""].join("\n"));
  ctx.provide(project,"fmt",['import type { debug_fmt as fmt, ThinVec } from "@rc2ts/collections";',
    'import type { '+conditional.name+' } from "./'+basename(ctx.scope.file,".rs")+'";',
    'export type '+direct.b.name+'<tcx, T> = { '+pair[0].name+': T; '+pair[1].name+': ThinVec<'+conditional.name+'<tcx, fmt.Debug>> };',
    'export type '+plain.b.name+'<tcx> = { '+single[0].name+': fmt.Debug };',""].join("\n"));
}

function context(ctx:RecordIndex,module:string,condition:Row){
  const q=read(condition,"if "+module+"::@local::@access(|@tcx|@tcx.sess.@flag()) @@yes else @@no");
  const scope=ctx.scope,b=scope.find([module,q.local[0],q.access[0]]);
  need(b?.kind==="fn"&&b.owner.local&&b.owner.id.split("::").at(-1)===q.local[0],"session callback");
  const method=decl(b);
  need(method.vis==="pub"&&shape(method.row.slice(method.start),
    "fn "+b.name+"<F,R>(f:F)->R where F:for<'@l> FnOnce(TyCtxt<'@l>)->R,{@with(|@arg|f(@arg.tcx))}"),
    "non-optional type context access");
  const ty=binding(b.owner,"TyCtxt","struct"),session=binding(ty.owner,"Session","struct");
  signature(ty.owner,"impl<'tcx> Deref for TyCtxt<'tcx>{type Target=&'tcx GlobalCtxt<'tcx>;#[inline(always)] fn deref(&self)->&Self::Target{&self.gcx}}");
  need(q.flag[0]==="verbose_internals"&&session.owner.id==="rustc_session::session","verified Session method");
  signature(session.owner,"pub fn verbose_internals(&self)->bool{self.opts.unstable_opts.verbose_internals}");
  const provider=ctx.load(b.owner);
  need(provider?.includes("export const "+q.local[0]+" = {")&&provider.includes("    "+q.access[0]+"<F, R>("),"translated thread-local provider");
  return {spec:ctx.link(b.owner),test:module+print(q,".@local.@access(@tcx => @tcx.gcx.sess.@flag())"),yes:inside(q.yes),no:inside(q.no)};
}

export function contextFormat(tokens:Row,get?:()=>RecordIndex){
  if(!get||!tokens.includes("Debug")||!tokens.includes("write")||!tokens.includes("if"))return;
  const p=implementationItems(tokens,["impl"]);
  if(!p||p.groups.length!==4||p.groups.some(g=>g.length!==1)||p.items.some(i=>!i.d.row.includes("Debug")))return;
  const [fmt,ty,ns,value]=p.groups.flat();
  if(fmt.local!=="fmt"||!["std::fmt","core::fmt"].includes(fmt.path.join("::"))||ns.path[0]!=="crate"||value.path[0]!=="crate")return;
  const ctx=get(),{scope}=ctx;
  need(["Debug","Formatter","Result"].every(k=>stdFormat(scope,["fmt",k],k))&&scope.prelude("write")&&
    [ty,ns,value].every(u=>u.local===u.path.at(-1)&&!u.glob&&sameBinding(scope.find(u.path),binding(scope,u.local))),"resolved structural formatting imports");
  const lead=p.notes(p.items[0].at),plans:Input[]=[];
  for(const {d,at} of p.items){
    const a=bind(d.row,"impl<'@l,@T:fmt::Debug> fmt::Debug for @ns::@id<'@l,@T> @@body")??
      bind(d.row,"impl<'@l,@T:fmt::Debug> fmt::Debug for @id<'@l,@T> @@body")??
      read(d.row,"impl<'@l> fmt::Debug for @ns::@id<'@l> @@body");
    const qualified=!!a.ns,namespace=qualified?ns.local+".":"",id=typeName(a.id[0]),name=qualified?id:"DebugFor"+id;
    const b=scope.find(qualified?[ns.local,id]:[id]);
    need(b?.kind==="struct"&&b.name===id&&(qualified?a.ns[0]===ns.local:id===value.local),"Debug receiver");
    const f=read(inside(a.body),"fn fmt(&self,@out:&mut fmt::Formatter<'_>)->fmt::Result @@body");
    const out=typeName(f.out[0]),args=typeName(a.l[0]),param=a.T?typeName(a.T[0]):"";
    need(!["self","write","write_record","fmt",ty.local].includes(out)&&param!==args,"formatter name");
    const params=param?", "+param+" extends fmt.Debug":"";
    const head=namespace+id+"<"+args+(param?", "+param:"")+">";
    plans.push({b,namespace,name,head,params,args,out,body:inside(f.body),notes:p.notes(at+d.row.length)});
  }
  const direct=plans.find(v=>!v.namespace),conditional=plans.find(v=>v.body[0]==="if"),plain=plans.find(v=>!v.params);
  need(plans.length===3&&direct?.params&&conditional?.params&&conditional.namespace&&plain?.namespace,"nested structural Debug family");
  const dep=context(ctx,ty.local,conditional.body);
  const code=plans.flatMap(v=>{
    const body=v===conditional?["if ("+dep.test+") {","    "+writer(v,dep.yes,"write_record"),"} else {","    "+writer(v,dep.no,"write_record"),"}"]:[writer(v,v.body)];
    return ["",...v.notes,"export class "+v.name+"<"+v.args+v.params+"> extends fmt.For<"+v.head+"> {",
      "    fmt(self: this[\"Self\"], "+v.out+": fmt.Formatter<'_'>): fmt.Result {",...body.map(s=>"        "+s),"    }","}"];
  });
  inputs(ctx,direct,conditional,plain);
  const view=JSON.stringify(ctx.relative(conditional.b.owner,"fmt"));
  return [...lead,'import { fmt, write, write_record } from '+view+';', 'import * as '+ty.local+' from "'+dep.spec+'";',
    'import * as '+ns.local+' from '+view+';','import { '+value.local+' } from "'+ctx.relative(direct.b.owner,"fmt")+'";',
    ...code,...p.notes(Infinity),""].join("\n");
}
