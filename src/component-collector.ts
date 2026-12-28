// TypeVisitor implementations that collect a recursive component enum.
// Check variant payloads and exhaustiveness before splitting visitor arms.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {collectorContext,collectorInputs} from "./component-types";
import {distinct} from "./expansion-bridge";
import {parts,type Row} from "./item-syntax";
import {arms} from "./query-patterns";
import {members} from "./receiver-types";
import {typeName} from "./record-fields";
import {requireShape,shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";
import {substitute} from "./visitor-walker";

type Notes=(at:number)=>Row;
function fields(row:Row,a:Capture,at:number,notes:Notes){
  const open=row.indexOf("{");
  requireShape(row.slice(0,open),"#[derive_where(Debug;I:Interner)] pub enum @component<I:Interner>",a);
  const shapes=[
    ["Region","Region<I>","Region<I>"],["Param","I::ParamTy",'I["ParamTy"]'],
    ["Placeholder","ty::PlaceholderType<I>","ty.PlaceholderType<I>"],
    ["UnresolvedInferenceVariable","ty::InferTy","ty.InferTy"],
    ["Alias","ty::IsRigid,ty::AliasTy<I>","[ty.IsRigid, ty.AliasTy<I>]"],
    ["EscapingAlias","Vec<@component<I>>","Vec<@component<I>>"]
  ];
  const types:Row=[],constructors:Row=[];
  let offset=open+1;
  for(const part of parts(row.slice(offset,-1),true)){
    const name=typeName(part[0]),idx=shapes.findIndex(([t])=>t===name);
    need(idx>=0,"component payload "+name);
    const [,rust,ts]=shapes.splice(idx,1)[0];
    requireShape(part,name+"("+rust+")",a);
    types.push(...notes(at+offset+1).map(n=>"    "+n),"    "+name+": "+substitute(ts,a)+",");
    const field=name[0].toLowerCase()+name.slice(1);
    constructors.push(name==="Alias"?
      '    Alias<T>(a: ty.IsRigid, b: T) { return { tag: "Alias" as const, alias: [a,b] as [ty.IsRigid,T] } },':
      '    '+name+'<T>(node: T) { return { tag: "'+name+'" as const, '+field+': node } },');
    offset+=part.length+1;
  }
  need(!shapes.length,"complete component variants");
  return {types,constructors};
}

function visitCases(body:Row,kinds:Map<string,Row>,a:Capture,at:number,notes:Notes){
  const pending=new Set(kinds.keys()),lines:Row=[];
  const handled=["FnDef","Closure","CoroutineClosure","Coroutine","Param","Placeholder","Alias","Infer"];
  let offset=0;
  for(const arm of arms(body)){
    const first=arm.patterns[0][2];
    while(offset<body.length&&!(body[offset]==="ty"&&body[offset+1]==="::"&&body[offset+2]===first))offset++;
    need(offset<body.length,"component arm");
    lines.push(...notes(at+offset+1).map(n=>"            "+n));
    const b:Capture={...a};
    const labels=arm.patterns.map(pattern=>{
      const name=pattern[2],def=kinds.get(name);
      need(def&&pending.delete(name),"type pattern "+name);
      const arity=def.length===1?0:parts(def.slice(2,-1)).length;
      if(handled.includes(name)){
        need(arm.patterns.length===1,"unique collecting arm");
        const patternArgs=name==="Alias"?"@is_rigid,@alias":name==="Infer"?"@infer_ty":arity===2?"_,@args":"@p";
        requireShape(pattern,"ty::"+name+"("+patternArgs+")",b);
      }else{
        const args=arity?"("+Array(arity).fill("_").join(",")+")":"";
        need(shape(pattern,"ty::"+name+args)||arity&&shape(pattern,"ty::"+name+"(..)"),"unbound type pattern");
      }
      return "case ty."+name+":";
    });
    offset+=arm.patterns.reduce((n,p)=>n+p.length+1,-1)+1;
    const end=offset+arm.body.length+Number(body[offset]==="{")*2;
    const inline=notes(at+end);
    offset=end;
    let output:string;
    if(first==="FnDef"){
      requireShape(arm.body,`let @args=@args.no_bound_vars().unwrap();
        for @child in @args.iter(){match @child.kind(){
          ty::GenericArgKind::Lifetime(_)=>{}
          ty::GenericArgKind::Type(_)|ty::GenericArgKind::Const(_)=>{@child.visit_with(self);}
        }}`,b);
      const bound=b.args==="b"?"v":"b";
      output=`let {args: ${bound}} = kind;
                let @args = ${bound}.no_bound_vars().unwrap();
                for (let @child of @args.iter()) {
                    switch (@child.kind().tag) {
                        case ty.GenericArgKind.Lifetime: break
                        case ty.GenericArgKind.Type: case ty.GenericArgKind.Const: {
                            @child.visit_with(self);
                        }
                    }
                }`;
    }else if(["Closure","CoroutineClosure","Coroutine"].includes(first)){
      const op=first==="Closure"?"as_closure":first==="Coroutine"?"as_coroutine":"as_coroutine_closure";
      const accessors=first==="Coroutine"?["tupled_upvars_ty","resume_ty"]:["tupled_upvars_ty"];
      requireShape(arm.body,accessors.map(k=>"@args."+op+"()."+k+"().visit_with(self);").join(""),b);
      const read=b.args==="args"?"args":"args: "+b.args;
      output="let {"+read+"} = kind;\n                "+accessors.map(k=>"@args."+op+"()."+k+"().visit_with(self);").join("\n                ");
    }else if(["Param","Placeholder","Infer"].includes(first)){
      const key=first==="Infer"?"infer_ty":"p",tag=first==="Infer"?"UnresolvedInferenceVariable":first;
      const code="self.@out.push(@component::"+tag+"(@"+key+"));";
      requireShape(arm.body,code,b);
      const read=b[key]===key?key:key+": "+b[key];
      output="let {"+read+"} = kind;\n                "+code.replace("::",".");
    }else if(first==="Alias"){
      requireShape(arm.body,`if !@alias.has_escaping_bound_vars(){
        self.@out.push(@component::Alias(@is_rigid,@alias));
      }else{
        let mut @sub=smallvec![];
        @recursive(self.@cx,@alias,&mut @sub);
        self.@out.push(@component::EscapingAlias(@sub.into_iter().collect()));}`,b);
      const pair=[["is_rigid",b.is_rigid],["alias_ty",b.alias]].map(([k,v])=>k===v?k:k+": "+v);
      output=`let {${pair.join(", ")}} = kind;
                if (!@alias.has_escaping_bound_vars()) {
                    self.@out.push(@component.Alias(@is_rigid, @alias));
                } else {
                    let @sub = smallvec<@component<I>>();
                    @recursive(self.@cx, @alias, @sub);
                    self.@out.push(@component.EscapingAlias(@sub.into_iter().collect()));
                }`;
    }else if(arm.body.length){
      requireShape(arm.body,"@t.super_visit_with(self);",b);
      output="t.super_visit_with(self);";
    }else output="";
    distinct([b.args,b.child,b.p,b.infer_ty,b.is_rigid,b.alias,b.sub].filter(Boolean).concat(["ty","self","kind","t","smallvec",a.component,a.recursive]));
    const label="            "+labels.join(" ");
    lines.push(...inline.map(n=>"            "+n));
    if(!output)lines.push(label+" break");
    else lines.push(label+" {","                "+substitute(output,b),...(pending.size?["                break"]:[]),"            }");
  }
  need(!pending.size,"complete visitor dispatch");
  return lines.join("\n");
}

export function componentCollector(tokens:Row,resolve:ResolveUse){
  if(!resolve.recordIndex||!["SsoHashSet","TypeVisitor","EscapingAlias","opt_alias_variances","item_self_bounds"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["enum","fn","struct","impl"]);
  need(plan?.items.map(i=>i.kind).join()==="enum,fn,struct,impl,fn,fn","collector implementation");
  const {groups,notes,items:[head,entry,collector,impl,recurse,bounds]}=plan;
  const imports=groups.flat(),ctx=resolve.recordIndex(),s=ctx.scope,module=basename(s.file,".rs");
  const paths=["derive_where::derive_where","smallvec::SmallVec","smallvec::smallvec","crate::data_structures::SsoHashSet","crate::inherent",
    ...["TypeSuperVisitable","TypeVisitable","TypeVisitableExt","TypeVisitor"].map(t=>"crate::visit::"+t),
    "crate",...["AliasTy","Interner","OutlivesClause","Region","Unnormalized"].map(t=>"crate::"+t)];
  need(paths.length===imports.length&&imports.every((u,i)=>u.path.join("::")===paths[i]&&u.glob===(i===4)&&
    u.local===(i===9?"ty":i===7?"_":i===4?"":u.path.at(-1)))&&["Some","Vec","Default","Iterator"].every(t=>s.prelude(t)),"collector imports");
  const a:Capture={},lead=notes(head.at+1),{types,constructors}=fields(head.d.row,a,head.at,notes);
  requireShape(entry.d.row,`pub fn @push<I:Interner>(@cx:I,@t:I::Ty,@out:&mut SmallVec<[@component<I>;4]>,){
    @t.visit_with(&mut @collector{@cx,@out,@seen:Default::default()});}`,a);
  requireShape(collector.d.row,`struct @collector<'@life,I:Interner>{@cx:I,@out:&'@life mut SmallVec<[@component<I>;4]>,@seen:SsoHashSet<I::Ty>,}`,a);
  requireShape(recurse.d.row,`pub fn @recursive<I:Interner>(@cx:I,@alias:ty::AliasTy<I>,@out:&mut SmallVec<[@component<I>;4]>,){
    let @vars=@cx.opt_alias_variances(@alias.kind);
    let mut @visitor=@collector{@cx,@out,@seen:Default::default()};
    for (@index,@child) in @alias.args.iter().enumerate(){
      if @vars.and_then(|@variances|@variances.get(@index))==Some(ty::Bivariant){continue;}
      @child.visit_with(&mut @visitor);
    }}`,a);
  const row=impl.d.row,open=row.indexOf("{"),fn=[...members(row,open)];
  requireShape(row.slice(0,open),"impl<I:Interner>TypeVisitor<I> for @collector<'_,I>",a);
  need(fn.length===2,"visitor overrides");
  const visit=fn[0].row,start=visit.indexOf("match"),at=impl.at+open+1;
  requireShape(visit.slice(0,start+7),`fn visit_ty(&mut self,@t:I::Ty)->Self::Result{
    if !self.@seen.insert(@t){return;} match @t.kind(){`,a);
  need(visit.at(-1)==="}"&&visit.at(-2)==="}","type dispatch");
  requireShape(fn[1].row,"fn visit_region(&mut self,@lt:Region<I>)->Self::Result{if !@lt.is_bound(){self.@out.push(@component::Region(@lt));}}",a);

  const last=bounds.d.row,m=last.indexOf("match"),end=last.indexOf(";",m);
  requireShape(last.slice(0,m+5),`pub fn @bounds<I:Interner>(@cx:I,@alias:AliasTy<I>,)->impl Iterator<Item=Region<I>>{
    let @def=match @alias.kind{`,a);
  need(last[end-1]==="}","alias kind match");
  const tags=new Set(["Projection","Inherent","Opaque","Free"]),calls:Row=[];
  for(const arm of arms(last.slice(m+5,end-1))){
    const name=arm.patterns[0][4];
    need(tags.delete(name)&&arm.patterns.length===1,"alias definition variant");
    requireShape(arm.patterns[0],"ty::AliasTyKind::"+name+"{def_id}",a);
    requireShape(arm.body,"def_id.into()",a);
    calls.push("        case ty.AliasTyKind."+name+": "+a.def+" = kind.def_id.into(); break");
  }
  need(!tags.size,"complete alias definitions");
  requireShape(last.slice(end),`;let @list=@cx.item_self_bounds(@def);
    @list.iter_instantiated(@cx,@alias.args).map(Unnormalized::skip_norm_wip)
      .filter_map(|@clause|@clause.as_type_outlives_clause())
      .filter_map(|@clause|@clause.no_bound_vars()).map(|OutlivesClause(_,@r)|@r)}`,a);
  distinct([module]);
  distinct([a.push,a.collector,a.component,a.recursive,a.bounds,a.cx,a.out,a.seen,a.alias,a.visitor,a.vars,a.index,a.child,
    a.def,a.list,a.clause,a.lt,"ty","kind","self","TypeVisitor","Interner","SmallVec","smallvec","SsoHashSet","AliasTy","Region","Ty","Vec","C","Variant","Iterator"]);
  distinct([a.t,a.cx,a.out,a.collector,"SsoHashSet"]);
  distinct([a.r]);
  const c=collectorContext(ctx);
  const prefix=notes(entry.at+1),record=notes(collector.at+1),method=notes(at+start+8);
  const dispatch=visitCases(visit.slice(start+7,-2),c.kinds,a,at+start+7,notes);
  const region=notes(at+visit.length+1),rec=notes(recurse.at+1),tail=notes(bounds.at+1);
  ctx.provide(s,"types",collectorInputs(c,constructors));
  // Both filter_map calls discard None and only inspect a binder after
  // a successful downcast. A single lazy filter_map preserves that order.
  return [...lead,'import { SmallVec, smallvec, SsoHashSet, TypeVisitor, ty, AliasTy, Interner, Ty, Region, Vec, Component as C, Variant, Iterator } from "./'+module+'.types";',"",
    substitute("export type @component<I extends Interner<I>> = Variant<{",a),...types,"}>;",
    substitute("export const @component = C;",a),"",...prefix,substitute(`export function @push<I extends Interner<I>>(
    @cx: I,
    @t: Ty<I>,
    @out: SmallVec<@component<I>>,
) {
    @t.visit_with(new @collector(@cx, @out, SsoHashSet.default()))
}`,a),"",...record,substitute(`class @collector<I extends Interner<I>> extends TypeVisitor<I> {
    constructor(
        readonly @cx: I,
        readonly @out: SmallVec<@component<I>>,
        readonly @seen: SsoHashSet<Ty<I>>,
    ) { super() }

    visit_ty(t: Ty<I>) {
        let self = this;
        if (!self.@seen.insert(t)) {
            return;
        }`,a),...method.map(n=>"        "+n),"        let kind = t.kind();","        switch (kind.tag) {",dispatch,"        }","    }",
    ...region,substitute(`    visit_region(@lt: Region<I>) {
        let self = this;
        if (!@lt.is_bound()) {
            self.@out.push(@component.Region(@lt));
        }
    }
}`,a),"",...rec,substitute(`export function @recursive<I extends Interner<I>>(
    @cx: I,
    @alias: ty.AliasTy<I>,
    @out: SmallVec<@component<I>>,
) {
    let @vars = @cx.opt_alias_variances(@alias.kind);
    let @visitor = new @collector(@cx, @out, SsoHashSet.default());
    for (let [@index, @child] of @alias.args.iter().entries()) {
        if (@vars?.get(@index) === ty.Bivariant) {
            continue;
        }
        @child.visit_with(@visitor);
    }
}`,a),"",...tail,substitute(`export function @bounds<I extends Interner<I>>(
    @cx: I,
    @alias: AliasTy<I>,
): Iterator<Region<I>> {
    let @def;
    let kind = @alias.kind;
    switch (kind.tag) {`,a),...calls,substitute(`    }
    let @list = @cx.item_self_bounds(@def);
    return @list
        .iter_instantiated(@cx, @alias.args)
        .map(@clause => @clause.value)
        .filter_map(@clause => @clause.as_type_outlives_clause()?.no_bound_vars() ?? null)
        .map(({${a.r==="r"?"r":"r: "+a.r}}) => @r)
}`,a),...notes(Infinity),""].join("\n");
}
