// Arena-backed recursive terms with an externally supplied item query.
// Match each field, binding and use across the enum and helper functions.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import {parts,type Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {MethodSyntax} from "./method-syntax";
import {termContract,termInputs} from "./query-term-inputs";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

function distinct(...names:Row){
  need(names.every(n=>typeName(n)===n&&n!=="__proto__")&&new Set(names).size===names.length,"ambiguous term binding");
}

function tree(items:Entry[]){
  const names:Capture={};
  requireShape(items[0].d.row,"pub(crate) type @ptr<'@life>=&'@life @term<'@life>;",names);
  requireShape(items[1].d.row,"#[derive(Copy,Clone,Debug)] pub(crate) struct @index(pub usize);",names);
  requireShape(items[2].d.row,`#[derive(Copy,Clone)] pub(crate) enum @term<'@life>{
    @constant(ty::@param), @branch(@ptr<'@life>,@ptr<'@life>), @leaf(@index),
  }`,names);
  const {ptr,term,index,constant,branch,leaf,param}=names;
  distinct(constant,branch,leaf);
  return {names,lines:[
    `export type ${ptr} = ${term};`,`export type ${index} = usize;`,`export const ${index} = usize;`,
    `export type ${term} =`,`    | { ${constant}: ty.${param} }`,
    `    | { ${branch}: [${ptr}, ${ptr}] }`,`    | { ${leaf}: ${index} };`]};
}

function printer(row:Row,names:Capture){
  const c=new MethodSyntax(row),{term,constant,branch,leaf,index}=names;
  c.need("impl","<","'",names.life,">","fmt","::","Debug","for",term,"<","'",names.life,">","{","fn","fmt");
  const p=shape(c.group("("),"&self,@f:&mut fmt::Formatter<'_>");
  need(p,"term writer");
  const f=typeName(p.f);
  c.need("->","fmt","::","Result","{","match","*","self","{",constant,"(");
  const lit=c.take();
  c.need(")","=>","write","!","(",f,",");
  need(stringToken(c.take())==="{"+lit+":?}","constant debug");
  c.need(")",",",branch,"(");
  const a=typeName(c.take());c.need(",");const b=typeName(c.take());
  c.need(")","=>","write","!","(",f,",");
  const text=stringToken(c.take()),x="{"+a+":?}",y="{"+b+":?}";
  need(text&&text.indexOf(x)>=0&&text.indexOf(y)>text.indexOf(x)&&!/[{}]/.test(text.replace(x,"").replace(y,"")),
    "recursive debug format");
  const pair=text.replace(x,"{:?}").replace(y,"{:?}");
  c.need(")",",",leaf,"(");const id=typeName(c.take());
  c.need(")","=>","write","!","(",f,",");
  const number=stringToken(c.take());
  need(number&&number.includes("{}")&&!/[{}]/.test(number.replace("{}","")),"index display");
  c.need(",","{","let",index,"(");
  const i=typeName(c.take());c.need(")","=",id,";",i,"}",")",",","}","}","}");c.done();
  distinct(f,"self",a,b,"ty","write2","fmt_debug");distinct(f,i,"self","write");
  return [`export function fmt_debug(self: ${term}, ${f}: fmt.Formatter): fmt.Result {`,
    `    if ("${constant}" in self) return ty.Debug.fmt(self.${constant}, ${f});`,
    `    if ("${branch}" in self) {`,`        let [${a}, ${b}] = self.${branch};`,
    `        return write2(${f}, ${JSON.stringify(pair)}, fmt_debug, ${a}, ${b});`,"    }",
    `    let ${i} = self.${leaf};`,`    return write(${f}, ${JSON.stringify(number)}, ${i});`,"}"];
}

function contextFields(row:Row,names:Capture){
  requireShape(row,`pub(crate) struct @context<'@life,'@region>{
    pub @cx:TyCtxt<'@region>,pub @arena:&'@life DroplessArena,
    pub @lang:Vec<(LocalDefId,Vec<ty::@param>)>,
    pub @starts:LocalDefIdMap<@index>,pub @terms:Vec<@ptr<'@life>>,
  }`,names);
  const {context,cx,arena,lang,starts,terms,index,ptr,param}=names;
  distinct(cx,arena,lang,starts,terms);
  return [`export interface ${context}<T extends TyCtxt = TyCtxt> {`,
    `    ${cx}: T,`,`    ${arena}: DroplessArena,`,
    `    ${lang}: Vec<{ id: LocalDefId, variances: Vec<ty.${param}> }>,`,`    ${starts}: LocalDefIdMap<${index}, LocalDefId>,`,
    `    ${terms}: AppendVec<${ptr}>,`,"}"];
}

type Inputs=ReturnType<typeof termInputs>;

function kindArms(c:MethodSyntax,m:Inputs,seen:Set<string>){
  const rows:Row=[];
  do{
    c.need("DefKind","::");
    const k=typeName(c.take()),v=m.kinds.get(k);
    need(v&&!v.tuple&&!v.fields&&!seen.has(k),"unit DefKind");
    seen.add(k);rows.push('            case '+JSON.stringify(k)+':');
  }while(c.accept("|"));
  return rows;
}
function collect(row:Row,names:Capture,ctx:RecordIndex,m:Inputs){
  const {life,region,cx,arena,context,starts,terms,lang}=names;
  const c=new MethodSyntax(row);
  c.need("pub","(","crate",")","fn");
  const fn=names.fn=typeName(c.take());
  c.need("<","'",life,",","'",region,">");
  requireShape(c.group("("),"@cx:TyCtxt<'@region>,@arena:&'@life DroplessArena,",names);
  c.need("->",context,"<","'",life,",","'",region,">","{","let","mut");
  const target=typeName(c.take());
  c.need("=",context);
  requireShape(c.group("{"),"@cx,@arena,@starts:Default::default(),@terms:vec![],@lang:@items(@cx),",names);
  c.need(";","let");
  const list=typeName(c.take());c.need("=",cx,".","hir_crate_items","(","(",")",")",";","for");
  const id=typeName(c.take());
  c.need("in",list,".","definitions","(",")","{","debug","!");
  const log=c.group("("),pattern=stringToken(log[0]);
  need(log.length===3&&log[1]===","&&log[2]===id&&pattern?.includes("{:?}")&&!/[{}]/.test(pattern.replace("{:?}","")),
    "item trace");
  verifyEvent(ctx.scope,"debug",log);
  c.need(";","let");
  const kind=typeName(c.take());c.need("=",cx,".","def_kind","(",id,")",";","match",kind,"{");
  const used=new Set<string>(),first=kindArms(c,m,used);
  c.need("=>","{",target,".");
  const add=names.add=typeName(c.take());
  c.need("(",id,")",";","let");
  const adt=typeName(c.take());c.need("=",cx,".","adt_def","(",id,")",";","for");
  const v=typeName(c.take());c.need("in",adt,".","variants","(",")","{","if","let","Some","(");
  const ctor=typeName(c.take());
  c.need(")","=",v,".","ctor_def_id","(",")","{",target,".",add,"(",ctor,".","expect_local","(",")",")",";","}","}","}");
  const second=kindArms(c,m,used);
  c.need("=>",target,".",add,"(",id,")",",","_","=>","{","}","}","}",target,"}");c.done();
  distinct(cx,arena,target,list,id,kind,adt,v,ctor,names.items,add,"debug","AppendVec","LocalDefIdMap");
  return [`export function ${fn}<T extends TyCtxt>(${cx}: T, ${arena}: DroplessArena): ${context}<T> {`,
    `    let ${target}: ${context}<T> = {`,`        ${cx},`,`        ${arena},`,
    `        ${starts}: new LocalDefIdMap(),`,`        ${terms}: new AppendVec(),`,
    `        ${lang}: ${names.items}(${cx}),`,"    };","",
    `    let ${list} = ${cx}.hir_crate_items();`,`    for (let ${id} of ${list}.definitions()) {`,
    `        debug(${JSON.stringify(pattern)})?.(${id});`,`        let ${kind} = ${cx}.def_kind(${id});`,
    `        switch (${kind}) {`,...first,`                ${add}(${target}, ${id});`,
    `                let ${adt} = ${cx}.adt_def(${id});`,`                for (let ${v} of ${adt}.variants()) {`,
    `                    let ${ctor} = ${v}.ctor_def_id();`,`                    if (${ctor} !== null) {`,
    `                        ${add}(${target}, ${ctor}.expect_local());`,
    "                    }","                }","                break;",...second,
    `                ${add}(${target}, ${id});`,"                break;","            default: break;","        }",
    "    }",`    return ${target};`,"}"];
}
function languageItems(row:Row,names:Capture,ctx:RecordIndex,m:Inputs){
  const {items,param}=names;
  const c=new MethodSyntax(row);
  c.need("fn",items,"(");const cx=typeName(c.take());
  c.need(":","TyCtxt","<","'","_",">",")","->","Vec","<","(","LocalDefId",",","Vec","<","ty","::",param,">",")",">","{","let");
  const lang=typeName(c.take());c.need("=",cx,".","lang_items","(",")",";","let");
  const all=typeName(c.take());c.need("=");
  const methods=new Set<string>();
  const choices=parts(c.group("[")).map(entry=>{
    const r=shape(entry,"(@lang.@getter(),vec![ty::@kind])",{lang});
    need(r&&m.getters.has(r.getter)&&m.writer.keys.has(r.kind),"language item");
    const v=ctx.scope.variant(["ty",r.kind]);
    need(v?.owner===m.variance.owner&&v.name===param&&v.variant===r.kind,"language item variance");
    methods.add(typeName(r.getter));
    return `        [${lang}.${r.getter}(), [ty.${param}.${r.kind}]],`;
  });
  need(choices.length,"empty language item input");
  const values=shape(c.rest(),`; @all.into_iter().filter_map(|(@d,@v)| {
    let @id=@d?.as_local()?; Some((@id,@v))
  }).collect() }`,{all});
  need(values,"language item filter");
  const {d,v,id}=values;
  distinct(cx,lang,all,d,v,id,"ty");
  return {methods,lines:[
    `function ${items}(${cx}: TyCtxt): Vec<{ id: LocalDefId, variances: Vec<ty.${param}> }> {`,
    `    let ${lang} = ${cx}.lang_items();`,`    let ${all} = [`,...choices,"    ] as const;",
    `    return ${all}.flatMap(([${d}, ${v}]) => {`,
    `        let ${id} = ${d}?.as_local();`,`        if (${id} == null) return [];`,
    `        return [{ id: ${id}, variances: [...${v}] }];`,"    });","}"]};
}

function append(row:Row,names:Capture){
  requireShape(row,`impl<'@life,'@region> @context<'@life,'@region>{
    fn @add(&mut self,@id:LocalDefId){
      let @query=self.@cx; let @count=@query.generics_of(@id).count();
      if @count==0{return;}
      let @start=self.@terms.len();
      let @fresh=self.@starts.insert(@id,@index(@start)).is_none();
      assert!(@fresh);
      let @pool=self.@arena;
      self.@terms.extend((@start..(@start+@count)).map(|@i|&*@pool.alloc(@leaf(@index(@i)))),);
    }
  }`,names);
  const {add,context,id,query,cx,count,start,terms,starts,fresh,index,pool,arena,leaf,i}=names;
  distinct(id,query,count,start,fresh,pool,i,"self","assert","interval",index);
  return [`function ${add}(self: ${context}, ${id}: LocalDefId) {`,
    `    let ${query} = self.${cx};`,`    let ${count} = ${query}.generics_of(${id}).count();`,
    `    if (${count} === 0) return;`,`    let ${start} = self.${terms}.len();`,
    `    let ${fresh} = self.${starts}.insert(${id}, ${index}(${start})) === null;`,
    `    assert(${fresh});`,`    let ${pool} = self.${arena};`,
    `    self.${terms}.extend(interval(${start}, ${start} + ${count}).map(${i} => ${pool}.alloc({ ${leaf}: ${index}(${i}) })));`,"}"];
}

export function termQuery(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!tokens.includes("DroplessArena")||!tokens.includes("LocalDefIdMap")||!tokens.includes("filter_map"))return;
  const plan=implementationItems(tokens,["type","struct","enum","impl","fn"]);
  if(plan?.items.map(i=>i.kind).join()!=="type,struct,enum,impl,struct,fn,fn,impl")return;
  const {items,notes}=plan,{names,lines}=tree(items),ctx=get();
  const {term,param,ptr,index}=names;
  const m=termInputs(ctx,plan.groups.flat(),term,param);
  for(const key of [names.constant,names.branch,names.leaf]){
    const v=ctx.scope.variant([key]);
    need(v?.owner===ctx.scope&&v.name===term&&v.variant===key,"term variant");
  }
  const format=printer(items[3].d.row,names),fields=contextFields(items[4].d.row,names);
  const walk=collect(items[5].d.row,names,ctx,m),lang=languageItems(items[6].d.row,names,ctx,m);
  const extend=append(items[7].d.row,names);
  distinct("T",term,ptr,index,names.context,names.fn,names.items,names.add,"fmt_debug","fmt","write","write2","assert","debug",
    "AppendVec","interval","Vec","usize","LocalDefIdMap","DroplessArena","LocalDefId","TyCtxt","ty");
  const spec=ctx.provide(m.variance.owner,param,m.writer.ts);
  const input=ctx.inputs(ctx.scope,termContract(ctx.relative(ctx.scope),term,lang.methods,m.kinds.keys()));
  const emitted=[lines.slice(0,1),lines.slice(1,3),lines.slice(3),format,fields,walk,lang.lines,extend];
  return [...notes(1),'import { fmt, write, write2, assert, debug, AppendVec, interval, Vec } from "@rc2ts/host";',
    'import { usize, LocalDefIdMap } from "@rc2ts/collections";',
    `import type { DroplessArena, LocalDefId, TyCtxt } from "${input}";`,
    `import * as ty from "${spec}";`,"",...items.flatMap((item,i)=>[
      ...notes(item.at+item.d.row.length),...emitted[i],""]
    ),...notes(Infinity)].join("\n").trimEnd()+"\n";
}
