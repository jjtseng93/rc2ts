// An SCC walk can collect records via TypeVisitor and process them in
// dependency order. The comparisons in the iterator chain and every
// boolean-pair arm are parsed separately, including the failure branch.
import {bind,inside,print,read,type Captures} from "./choice-head";
import {parts,top} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {regionInputs} from "./region-inputs";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

const quote=(s:string)=>JSON.stringify(s);
function message(t:Row){
  const value=stringToken(t[0]);
  need(value!==undefined&&t.length===1&&!/[{}]/.test(value),"static comparison message");
  return quote(value);
}
function unique(a:Captures,keys:string){
  const xs=keys.split(" ").map(k=>typeName(a[k][0]));
  const reserved=["self","input","Context","TypeVisitor","TypeFlags","Variance","IndexValues","FxHashMap","debug",
    "instrument","bug","i","items","Error","Math","kind_","exit"];
  need(new Set(xs).size===xs.length&&xs.every(x=>!reserved.includes(x)),"shadow in comparison");
}
function compare(t:Row,a:Captures,locals:string[]):string{
  for(const op of ["||","&&"]){
    const pos=top(t,op);
    if(pos>=0&&pos<t.length)return compare(t.slice(0,pos),a,locals)+" "+op+" "+compare(t.slice(pos+1),a,locals);
  }
  const p=read(t,"@cx.universal_region_relations.outlives(@left,@right)",a);
  for(const key of ["left","right"])need(locals.some(name=>a[name][0]===p[key][0]),"outlives argument");
  return print(p,"@cx.universal_region_relations.outlives(@left, @right)");
}
function outcome(t:Row,a:Captures){
  const [x,y]=[a.first[0],a.second[0]];
  if(t.length===1&&[x,y].includes(t[0]))return t[0];
  const m=bind(t,"@left.min(@right)");
  if(m&&[x,y].includes(m.left[0])&&[x,y].includes(m.right[0]))return print(m,"min(@left, @right)");
  return "bug("+message(read(t,"bug!(@@msg)").msg)+")";
}
function decision(t:Row,a:Captures){
  const values=new Map<string,string>();
  for(const row of parts(inside(t))){
    if(!row.length)continue;
    const b=read(row,"(@x,@y)=>@@@value");
    const key=b.x[0]+","+b.y[0];
    need(!values.has(key)&&[b.x[0],b.y[0]].every(v=>v==="true"||v==="false"),"boolean arm");
    values.set(key,outcome(b.value,a));
  }
  need(values.size===4,"incomplete boolean match");
  return print(a,`if (@ab && @ba) return ${values.get("true,true")};
            if (@ab) return ${values.get("true,false")};
            if (@ba) return ${values.get("false,true")};
            return ${values.get("false,false")};`);
}
function grammar(row:Row){
  const p=read(row,`
    pub(super) fn @walk<'tcx>(@rcx:&mut RegionCtxt<'_,'tcx>,@uses:&[DefiningUse<'tcx>],) @@body
    #[instrument(level="debug",skip(@cx))]
    fn @choose<'tcx>(@cx:&mut RegionCtxt<'_,'tcx>,@member:ConstraintSccIndex,@choices:&[RegionVid],) @@select
    struct @record<'a,'b,'tcx>{
      @rcx:&'a RegionCtxt<'a,'tcx>,@use:&'b DefiningUse<'tcx>,
      @table:&'a mut FxHashMap<ConstraintSccIndex,Vec<&'b DefiningUse<'tcx>>>,
    }
    impl<'tcx>@record<'_,'_,'tcx> @@inherent
    impl<'tcx>TypeVisitor<TyCtxt<'tcx>> for @record<'_,'_,'tcx> @@methods
  `);
  const f=read(p.body,`{
    let mut @table=Default::default();
    for @use in @uses {
      let mut @visitor=@record{@rcx,@use,@table:&mut @table,};
      @use.hidden_type.ty.visit_with(&mut @visitor);
    }
    debug!(?@table);
    for @to in @rcx.constraint_sccs.all_sccs(){
      debug!(?@to);
      for &@from in @rcx.constraint_sccs.successors(@to){
        debug!(?@from);
        @rcx.scc_values.add_region(@to,@from);
      }
      for @use in @table.get(&@to).into_flat_iter(){@choose(@rcx,@to,&@use.arg_regions);}
    }
  }`,p);
  unique(f,"walk choose record rcx uses table use visitor to from");
  const g=read(f.select,`{
    if !@cx.max_placeholder_universe_reached(@member).is_root(){debug!(@@bail);return;}
    let mut @valid=@choices.iter().copied().map(|@r|@cx.representative(@r).rvid())
      .filter(|&@candidate|{@cx.scc_values.universal_regions_outlived_by(@member).all(|@bound|@@lower)})
      .collect::<Vec<_>>();
    debug!(?@valid,@@afterLower);
    for @ub in @cx.rev_scc_graph.upper_bounds(@member){
      @valid.retain(|&@other|@@@upper);
    }
    debug!(?@valid,@@afterUpper);
    let @ordered=@valid.iter().copied().filter(|&@r1|{@valid.iter().all(|&@r2|@@every)});
    let Some(@min)=@ordered.reduce(|@first,@second|{
      let @ab=@@@exprA;
      let @ba=@@@exprB;
      match (@ab,@ba) @@arms
    })else{debug!(@@missing);return;};
    debug!(?@min);
    let @target=@cx.constraint_sccs.scc(@min);
    @cx.scc_values.add_region(@member,@target);
  }`,f);
  for(const names of ["r","candidate bound","ub other","r1 r2","first second ab ba"])
    unique(g,"cx member choices valid ordered min target "+names);
  const h=read(g.inherent,`{
    fn @context(&self)->TyCtxt<'tcx>{self.@rcx.infcx.tcx}
    fn @closure(&mut self,@did:DefId,@args:GenericArgs<'tcx>){
      let @generics=self.@context().generics_of(@did);
      for @arg in @args.iter().skip(@generics.parent_count){@arg.visit_with(self);}
    }
  }`,g);
  const a=read(h.methods,`{
    fn visit_region(&mut self,@region:Region<'tcx>){
      match @region.kind(){
        ty::ReBound(..)=>{}
        ty::ReVar(@vid)=>{
          let @scc=self.@rcx.constraint_sccs.scc(@vid);
          self.@table.entry(@scc).or_default().push(self.@use);
        }
        _=>unreachable!(),
      }
    }
    fn visit_ty(&mut self,@ty:Ty<'tcx>){
      if !@ty.flags().intersects(ty::TypeFlags::@bit){return;}
      match @ty.kind(){
        @@@closures=>self.@closure(@id,@fields),
        ty::Alias(_,ty::AliasTy{kind,args,..})if let Some(@vs)=self.@context().opt_alias_variances(kind)=>{
          for (&@v,@item) in std::iter::zip(@vs,args.iter()){
            if @v!=ty::Bivariant{@item.visit_with(self)}
          }
        }
        _=>@ty.super_visit_with(self),
      }
    }
  }`,h);
  unique(a,"context closure did args generics arg");unique(a,"region vid scc");unique(a,"ty id fields");
  unique(a,"ty vs v item");
  need([a.vs[0],a.v[0],a.item[0]].every(v=>v!=="args"&&v!=="kind"),"alias field shadow");
  const methods=[a.context[0],a.closure[0]];
  need(methods.every(k=>!["visit_region","visit_ty","visit_const","visit_binder","visit_predicate","visit_clauses","visit_error","constructor","Result"].includes(k)),"visitor method");
  const tags=parts(a.closures,"|").map(row=>read(row,"ty::@variant(@id,@fields)",a).variant[0]);
  need(tags.length&&tags.every(t=>["Closure","Coroutine","CoroutineClosure"].includes(t))&&new Set(tags).size===tags.length,"closure pattern");
  return {a,tags};
}

export function regionWalk(tokens:Row,get:()=>RecordIndex){
  if(!["TypeVisitor","ConstraintSccIndex","into_flat_iter","outlives","opt_alias_variances","reduce"].every(k=>tokens.includes(k)))return;
  const row:Row=[],comments:{at:number;text:string}[]=[],d:Directives={uses:[],modules:[]};
  for(const t of tokens){
    if(t.startsWith("//"))comments.push({at:row.length,text:t});
    else row.push(t);
  }
  let pos=0;
  while(row[pos]==="use"){
    const end=readDirective(row,pos,d);
    need(end>pos,"missing use");pos=end;
  }
  const {a,tags}=grammar(row.slice(pos));
  const {spec,variance,visitor,flags,regions}=regionInputs(get(),d,a.bit[0]);
  let cursor=0;
  const notes=(level:number,...ts:string[])=>{
    const at=ts.length?row.findIndex((_,i)=>i>=cursor&&ts.every((x,j)=>row[i+j]===(a[x]?.[0]??x))):row.length;
    need(at>=0,"visitor comment anchor");
    cursor=at+1;
    let out="";
    while(comments.length&&comments[0].at<=at)out+=" ".repeat(level)+comments.shift()!.text+"\n";
    return out;
  };
  const emit=(code:TemplateStringsArray,...args:string[])=>code.map((part,i)=>print(a,part)+(args[i]??"")).join("");
  return `import { RecordVecMap as FxHashMap, RecordVec as Vec, IndexValues, min } from "@rc2ts/collections";
import { bug, debug, instrument } from "@rc2ts/host";
import type { DefId, GenericArgs, Region, RegionVid, Ty, TyCtxt, Context, DefiningUse, RegionCtxt, ConstraintSccIndex } from ${quote(spec)};
import { TypeVisitor } from ${quote(visitor)};
import { TypeFlags } from ${quote(flags)};
import { Variance } from ${quote(variance)};

`+emit`export function @walk<tcx>(
    @rcx: RegionCtxt<tcx>,
    @uses: readonly DefiningUse<tcx>[],
) {
${notes(4,"let","mut","table")}    let @table = FxHashMap.default<ConstraintSccIndex, Vec<DefiningUse<tcx>>>();
    for (let @use of @uses) {
        let @visitor = new @record({
            @rcx,
            @use,
            @table: @table,
        });
        @use.hidden_type.ty.visit_with(@visitor);
    }
${notes(4,"debug")}    debug("@table")?.(@table);
    for (let @to of @rcx.constraint_sccs.all_sccs()) {
        debug("@to")?.(@to);
${notes(8,"for","&","from")}        for (let @from of @rcx.constraint_sccs.successors(@to)) {
            debug("@from")?.(@from);
            @rcx.scc_values.add_region(@to, @from);
        }
        for (let @use of @table.get(@to).into_flat_iter()) {
            @choose(@rcx, @to, @use.arg_regions);
        }
    }
}

function @choose<tcx>(
    @cx: RegionCtxt<tcx>,
    @member: ConstraintSccIndex,
    @choices: IndexValues<RegionVid>,
) {
    let exit = instrument("@choose", { @member, @choices });
    try {
${notes(8,"if","!","cx")}        if (!@cx.max_placeholder_universe_reached(@member).is_root()) {
            debug(${message(a.bail)})?.(null);
            return;
        }
${notes(8,"let","mut","valid")}        let @valid = @choices
            .iter()
            .copied()
            .map(@r => @cx.representative(@r).rvid())
            .filter(@candidate => {
                return @cx.scc_values.universal_regions_outlived_by(@member).all(@bound => {
                    return ${compare(inside(a.lower),a,["candidate","bound"])}
                })
            })
            .collect();
        debug(${message(a.afterLower)})?.(@valid);
${notes(8,"for","ub")}        for (let @ub of @cx.rev_scc_graph.upper_bounds(@member)) {
            @valid.retain(@other => ${compare(a.upper,a,["ub","other"])});
        }
        debug(${message(a.afterUpper)})?.(@valid);
${notes(8,"let","ordered")}        let @ordered = @valid.iter().copied().filter(@r1 => {
            return @valid.iter().all(@r2 => {
                return ${compare(inside(a.every),a,["r1","r2"])}
            })
        });
${notes(8,"let","Some")}        let @min = @ordered.reduce((@first, @second) => {
            let @ab = ${compare(a.exprA,a,["first","second"])};
            let @ba = ${compare(a.exprB,a,["first","second"])};
            ${decision(a.arms,a)}
        });
        if (@min === null) {
            debug(${message(a.missing)})?.(null);
            return;
        }
        debug("@min")?.(@min);
${notes(8,"let","target")}        let @target = @cx.constraint_sccs.scc(@min);
        @cx.scc_values.add_region(@member, @target);
    } finally {
        exit();
    }
}

interface @record${"Data"}<tcx> {
    @rcx: RegionCtxt<tcx>,
    @use: DefiningUse<tcx>,
    @table: FxHashMap<ConstraintSccIndex, Vec<DefiningUse<tcx>>>,
}
class @record<tcx> extends TypeVisitor<Context<tcx>> {
    constructor(private self: @record${"Data"}<tcx>) { super(); }
    @context(): TyCtxt<tcx> {
        return this.self.@rcx.infcx.tcx
    }
    @closure(@did: DefId, @args: GenericArgs<tcx>) {
        let @generics = this.@context().generics_of(@did);
        for (let i = @generics.parent_count, items = @args.iter(); i < items.length; i++) {
            let @arg = items.at(i)!;
            @arg.visit_with(this);
        }
    }
    visit_region(@region: Region<tcx>) {
        let self = this.self;
        let kind_ = @region.kind();
        switch (kind_.tag) {
            case ${String(regions.indexOf("ReBound"))}: break;
            case ${String(regions.indexOf("ReVar"))}: {
                let @vid = kind_.node;
                let @scc = self.@rcx.constraint_sccs.scc(@vid);
                self.@table.entry(@scc).or_default().push(self.@use);
                break;
            }
            default: throw Error("internal error: entered unreachable code");
        }
    }
    visit_ty(@ty: Ty<tcx>) {
        if (!(@ty.flags() & TypeFlags.@bit)) {
            return;
        }
        let kind_ = @ty.kind();
        switch (kind_.tag) {
${tags.map(t=>"            case "+quote(t)+":").join("\n")} {
                let {def_id: @id, args: @fields} = kind_;
                return this.@closure(@id, @fields);
            }
            case "Alias": {
                let {kind, args} = kind_;
                let @vs = this.@context().opt_alias_variances(kind);
                if (@vs !== null) {
${notes(20,"for","(","&","v")}                    for (let i = 0, items = args.iter(); i < Math.min(@vs.length, items.length); i++) {
                        let @v = @vs.at(i)!, @item = items.at(i)!;
                        if (@v !== Variance.Bivariant) {
                            @item.visit_with(this)
                        }
                    }
                    return;
                }
            }
        }
        @ty.super_visit_with(this);
    }
}
${notes(0)}`;
}
