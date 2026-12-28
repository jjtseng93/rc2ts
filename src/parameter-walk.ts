// A fixed point over projection clauses. Keep the caller's mutable slice,
// precompute the iteration range once per pass, and preserve the order of
// short-circuiting guards before assigning a projection's parameters.
import {argVisitor} from "./arg-visitation";
import {print,read,type Captures} from "./choice-head";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {itemEnd} from "./rust";
import {need} from "./traversal-model";
import {visitorSource} from "./visitor-source";

const quote=(s:string)=>JSON.stringify(s);
function literal(row:Row,arity:number){
  const text=stringToken(row[0]);
  need(text!==undefined&&row.length===1&&!/[{}]/.test(text.replace(/\{(?::\?)?\}/g,""))&&
    (text.match(/\{(?::\?)?\}/g)?.length??0)===arity,"visitor trace format");
  return quote(text);
}
function distinct(a:Captures,vars:string){
  const names=vars.split(" ").map(k=>typeName(a[k][0]));
  need(names.length===new Set(names).size&&names.every(n=>!["self","kind_","debug","bug","Option","None","U32","FxHashSet","swap_slice","slice_iter","Pair",
    "limit","first","TypeVisitor","Context","Span","Ty","TyCtxt","TypeFoldable","ty","tcx$"].includes(n)),"parameter visitor bindings");
}
// All the From implementations use the same data field. Generate overloads
// for their distinct input types and a single implementation of the body.
function conversions(row:Row){
  const fields:Captures[]=[];
  for(let i=0;i<row.length;){
    const end=itemEnd(row,i);
    need(end>i,"conversion impl");
    fields.push(read(row.slice(i,end),`
      impl From<ty::@ty>for @key{
        fn from(@arg:ty::@ty)->Self{@key(@arg.index)}
      }`));
    i=end;
  }
  const [first]=fields;
  need(first&&fields.every(f=>f.key[0]===first.key[0]),"same newtype");
  for(const f of fields)distinct(f,"key arg");
  return {key:first.key,types:fields.map(f=>f.ty[0]),code:fields.map(f=>print(f,
    "    static from(@arg: ty.@ty): @key;")).join("\n")+"\n"+
    print(first,"    static from(@arg: "+fields.map(f=>"ty."+f.ty[0]).join(" | ")+") {\n        return new @key(@arg.index)\n    }")};
}
function grammar(row:Row){
  const p=read(row,`
    #[derive(Clone,Debug,PartialEq,Eq,Hash,PartialOrd,Ord)]
    pub(crate) struct @key(pub u32);
    @@@conversions
    pub(crate) fn @header<'tcx>(@cx:TyCtxt<'tcx>,@tyArg:Ty<'tcx>,@tr:Option<ty::TraitRef<'tcx>>,) ->FxHashSet<@key>@@impl
    pub(crate) fn @parameters<'tcx>(@cx:TyCtxt<'tcx>,@value:impl TypeFoldable<TyCtxt<'tcx>>,@include:bool,) ->Vec<@key>@@run
    struct @collector{@values:Vec<@key>,@include:bool,}
    impl<'tcx> TypeVisitor<TyCtxt<'tcx>>for @collector @@methods
    pub(crate) fn @identify<'tcx>(@cx:TyCtxt<'tcx>,@gen:ty::GenericClauses<'tcx>,@tr:Option<ty::TraitRef<'tcx>>,@input:&mut FxHashSet<@key>,)@@init
    pub(crate) fn @setup<'tcx>(@cx:TyCtxt<'tcx>,@clauses:&mut[(ty::Clause<'tcx>,Span)],@tr:Option<ty::TraitRef<'tcx>>,@input:&mut FxHashSet<@key>,)@@loop
  `);
  const from=conversions(p.conversions);
  need(from.key[0]===p.key[0],"tuple target");
  const h=read(p.impl,`{
    let @vec=match @tr{Some(@trait)=>@parameters(@cx,@trait,false),None=>@parameters(@cx,@tyArg,false),};
    @vec.into_iter().collect()
  }`,p);
  const run=read(h.run,`{
    let mut @local=@collector{@values:vec![],@include};
    let @value=if !@include{@cx.expand_free_alias_tys(@value)}else{@value};
    @value.visit_with(&mut @local);
    @local.@values
  }`,h);
  const methods=read(run.methods,`{
    fn visit_ty(&mut self,@t:Ty<'tcx>){
      match @t.kind(){
        ty::Alias(_,ty::AliasTy{kind:@@@ignored,..},)if !self.@include=>{return;}
        ty::Alias(_,ty::AliasTy{kind:ty::@reject{..},..})if !self.@include=>{bug!(@@msg)}
        ty::Param(@param)=>self.@values.push(@key::from(@param)),
        _=>{}
      }
      @t.super_visit_with(self)
    }
    fn visit_region(&mut self,@r:ty::Region<'tcx>){
      if let ty::ReEarlyParam(@data)=@r.kind(){self.@values.push(@key::from(@data));}
    }
    fn visit_const(&mut self,@c:ty::Const<'tcx>){
      match @c.kind(){
        ty::ConstKind::Alias(..)if !self.@include=>{return;}
        ty::ConstKind::Param(@v)=>{self.@values.push(@key::from(@v));}
        _=>{}
      }
      @c.super_visit_with(self)
    }
  }`,run);
  const ignored=parts(methods.ignored,"|").map(t=>read(t,"ty::@variant{..}").variant[0]);
  const kinds=[...ignored,methods.reject[0]];
  need(kinds.length===new Set(kinds).size&&kinds.every(t=>["Projection","Inherent","Opaque","Free"].includes(t)),"alias patterns");
  const init=read(methods.init,`{
    let mut @clauses=@gen.clauses.to_vec();
    @setup(@cx,&mut @clauses,@tr,@input);
  }`,methods);
  const a=read(init.loop,`{
    debug!(@@initial,@clauses,@tr,@input);
    let mut @i=0;
    let mut @changed=true;
    while @changed{
      @changed=false;
      for @j in @i..@clauses.len(){
        if let ty::ClauseKind::Projection(@projection)=@clauses[@j].0.kind().skip_binder()&&
          !@tr.is_some_and(|@check|@check==@projection.projection_term.trait_ref(@cx))&&
          @parameters(@cx,@projection.projection_term,@consume).iter().all(|@p|@input.contains(@p)){
            @input.extend(@parameters(@cx,@projection.term,@supply));
            @clauses.swap(@i,@j);
            @i+=1;
            @changed=true;
          }
      }
      debug!(@@final,@clauses,@i,@tr,@input);
    }
  }`,init);
  need([a.consume,a.supply].every(t=>["true","false"].includes(t[0])),"collector flags");
  const names="key parameters setup identify header collector ";
  for(const set of ["cx tyArg tr trait vec","cx value include local","include values","t param","r data","c v",
    "cx gen clauses tr input","cx clauses tr input i j projection changed check p"])distinct(a,names+set);
  need(!["constructor","visit_ty","visit_region","visit_const","Result"].includes(a.values[0]),"field name");
  return {a,ignored,from};
}

export function parameterWalk(tokens:Row,get:()=>RecordIndex){
  if(!["TypeVisitor","GenericClauses","FxHashSet","expand_free_alias_tys","projection_term","swap"].every(k=>tokens.includes(k)))return;
  const {a,ignored,from,d,notes,emit}=visitorSource(tokens,grammar);
  const {spec,visitor,early}=argVisitor(get(),d,from.types);
  return `import { IndexSet as FxHashSet, U32, swap_slice, slice_iter } from "@rc2ts/collections";
import type { ty, Ty, TyCtxt, TypeFoldable, Context, Span } from ${quote(spec)};
import { TypeVisitor } from ${quote(visitor)};
import { bug, debug } from "@rc2ts/host";
import { Option, None, u32, bool, Pair } from "@rc2ts/compat";

`+emit`export class @key {
    readonly _0: u32;
    constructor(index: u32) { this._0 = U32.new(index); }
${from.code}
}

${notes(0,"fn","header")}export function @header<tcx>(
    @cx: TyCtxt<tcx>,
    @tyArg: Ty<tcx>,
    @tr: Option<ty.TraitRef<tcx>>,
): FxHashSet<@key> {
    let @vec = @tr !== None ?
        @parameters(@cx, @tr, false) :
        @parameters(@cx, @tyArg, false);
    return FxHashSet.collect(@vec, p => p._0);
}

${notes(0,"fn","parameters")}export function @parameters<tcx>(
    @cx: TyCtxt<tcx>,
    @value: TypeFoldable<tcx>,
    @include: bool,
): @key[] {
    let @local = new @collector<tcx>({ @values: [], @include });
    @value = !@include ? @cx.expand_free_alias_tys(@value) : @value;
    @value.visit_with(@local);
    return @local.@values;
}

interface @collector${"Data"} {
    @values: @key[],
    @include: bool,
}
class @collector<tcx> extends TypeVisitor<Context<tcx>> {
    constructor(private self: @collector${"Data"}) { super(); }
    get @values() { return this.self.@values; }
    visit_ty(@t: Ty<tcx>) {
        let self = this.self;
        let kind_ = @t.kind();
${notes(8,"ty","::","Alias")}        if (kind_.tag === "Alias" && !self.@include) {
            switch (kind_.kind.tag) {
${ignored.map(k=>"                case "+quote(k)+":").join("\n")}
                    return;
${notes(16,"ty","::","Alias")}                case "@reject": bug(${literal(a.msg,0)});
            }
        }
        if (kind_.tag === "Param") self.@values.push(@key.from(kind_.param));
        @t.super_visit_with(this)
    }
    visit_region(@r: ty.Region<tcx>) {
        let self = this.self;
        let @data = @r.kind();
        if (@data.tag === ${String(early)}) {
            self.@values.push(@key.from(@data.node));
        }
    }
    visit_const(@c: ty.Const<tcx>) {
        let self = this.self;
        let kind_ = @c.kind();
        if (kind_.tag === "Alias" && !self.@include) {
${notes(12,"visit_const")+notes(12,"return")}            return;
        }
        if (kind_.tag === "Param") {
            self.@values.push(@key.from(kind_.data));
        }
        @c.super_visit_with(this)
    }
}

${notes(0,"fn","identify")}export function @identify<tcx>(
    @cx: TyCtxt<tcx>,
    @gen: ty.GenericClauses<tcx>,
    @tr: Option<ty.TraitRef<tcx>>,
    @input: FxHashSet<@key>,
) {
    let @clauses = @gen.clauses.slice();
    @setup(@cx, @clauses, @tr, @input);
}

${notes(0,"fn","setup")}export function @setup<tcx>(
    @cx: TyCtxt<tcx>,
    @clauses: Pair<ty.Clause<tcx>, Span>[],
    @tr: Option<ty.TraitRef<tcx>>,
    @input: FxHashSet<@key>,
) {
${notes(4,"debug")}    debug(
        ${literal(a.initial,3)}
    )?.([@clauses, @tr, @input]);
    let @i = 0;
    let @changed = true;
    while (@changed) {
        @changed = false;
        for (let @j = @i, limit = @clauses.length; @j < limit; @j++) {
${notes(12,"if","let","ty")}            let {first} = @clauses.at(@j)!;
            let kind_ = first.kind().skip_binder();
            if (kind_.tag === "Projection") {
                let @projection = kind_.projection;
${notes(16,"!","tr")}                if (!Option(@tr).is_some_and(@check => @check.eq(@projection.projection_term.trait_ref(@cx))) &&
${notes(20,"parameters","(","cx")}                    slice_iter(@parameters(@cx, @projection.projection_term, @consume)).all(@p => @input.contains(@p))
                ) {
                    @input.extend(@parameters(@cx, @projection.term, @supply));
                    swap_slice(@clauses, @i, @j);
                    @i += 1;
                    @changed = true;
                }
            }
        }
        debug(
            ${literal(a.final,4)}
        )?.([@clauses, @i, @tr, @input]);
    }
}
${notes(0)}`;
}
