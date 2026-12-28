// Fixed-point refinement of a dense vector of Copy discriminants. Keep the
// dependencies between helpers explicit: the bindings collected at the call
// sites are also checked against each impl member and the source contracts.
import {implementationItems,type Entry} from "./associated-impl-syntax";
import type {Row} from "./item-syntax";
import {verifyEvent} from "./linked-schema";
import {bindings,label,lattice} from "./query-lattice";
import {solveContract,solveInputs} from "./query-solve-inputs";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {requireShape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

function emit(n:Capture,template:string){
  return template.replace(/@(\w+)/g,(_,key:string)=>typeName(n[key]));
}
function initialize(items:Entry[],n:Capture){
  requireShape(items[1].d.row,`struct @context<'@a,'@region>{
    @state:@builder<'@a,'@region>,@constraints:Vec<@entry<'@a>>,@solutions:Vec<ty::@param>,
  }`,n);
  requireShape(items[2].d.row,`pub(crate) fn @fn<'@region>(@arg:@inputs<'_,'@region>,)->ty::@result<'@region>{
    let @inputs{@state,mut @constraints,..} = @arg;
    let mut @overridden = FxHashSet::default();
    let mut @solutions = vec![ty::@top;@state.@terms.len()];
    for (@id,@variances) in &@state.@lang{
      let @index(@start) = @state.@starts[@id];
      for (@i,&@value) in @variances.iter().enumerate(){
        @solutions[@start+@i] = @value;
        @overridden.insert(@start+@i);
      }
    }
    if !@overridden.is_empty(){
      @constraints.retain(|@entry{@inferred:@index(@inferred),..}|{!@overridden.contains(@inferred)});
    }
    let mut @local = @context{@state,@constraints,@solutions};
    @local.@solve();
    let @variances = @local.@create();
    ty::@result{@variances}
  }`,n);
  bindings(n.arg,n.state,n.constraints,n.overridden,n.solutions,n.id,n.variances,n.i,n.value,n.start,n.inferred,n.local,
    n.solve,n.create,"ty","FxHashSet","vec");
  const field=(key:string,value:string)=>key===value?key:key+": "+value;
  const pair=field("id",n.id)+", "+field("variances",n.variances);
  return [emit(n,`interface @context {
    @state: @builder<TyCtxt>,
    @constraints: Vec<@entry>,
    @solutions: Values<ty.@param>
}`),emit(n,`export function @fn(@arg: @inputs) {
    let { @state, @constraints } = @arg;
    let @overridden = FxHashSet.default<number>();
    let @solutions = vec<ty.@param>(ty.@top, @state.@terms.len());
    for (let { `+pair+` } of @state.@lang) {
        let @start = @state.@starts.index(@id);
        for (let [@i, @value] of @variances.entries()) {
            @solutions.set(@start + @i, @value);
            @overridden.insert(@start + @i);
        }
    }
    if (!@overridden.is_empty()) {
        @constraints = @constraints.filter(({ @inferred }) => !@overridden.contains(@inferred));
    }
    let @local: @context = { @state, @constraints, @solutions };
    @solve(@local);
    let @variances = @create(@local);
    return { @variances }
}`)];
}
function methods(row:Row,n:Capture,ctx:RecordIndex){
  const at=row.indexOf("debug"),end=row.indexOf(")",at);
  need(at>0&&end>at,"solver trace");
  const args=row.slice(at+3,end),pattern=stringToken(args[0]);
  need(pattern&&/^[^{}]*\{\}[^{}]*\{:\?\}[^{}]*\{:\?\}[^{}]*\{:\?\}[^{}]*$/.test(pattern),"solver trace message");
  verifyEvent(ctx.scope,"debug",args);
  const body=row.slice();
  body[at+3]="message";
  requireShape(body,`impl<'@a,'@region> @context<'@a,'@region>{
    fn @solve(&mut self){
      let mut @changed=true;
      while @changed{
        @changed=false;
        for @constraint in &self.@constraints{
          let @entry{@inferred,@value:@termVar} = *@constraint;
          let @index(@inferred) = @inferred;
          let @value = self.@evaluate(@termVar);
          let @old = self.@solutions[@inferred];
          let @next = @glb(@value,@old);
          if @old!=@next{
            debug!(message,@inferred,@old,@next,@termVar);
            self.@solutions[@inferred] = @next;
            @changed=true;
          }
        }
      }
    }
    fn @enforce(&self,@generics:&ty::Generics,@variances:&mut [ty::@param]){
      let @tcx = self.@state.@tcx;
      for @p in @generics.own_params.iter(){
        if let ty::GenericParamDefKind::@constKind{..} = @p.kind{
          @variances[@p.index as usize] = ty::@bottom;
        }
      }
      if let Some(@def) = @generics.parent{
        self.@enforce(@tcx.generics_of(@def),@variances);
      }
    }
    fn @create(&self)->DefIdMap<&'@region [ty::@param]>{
      let @tcx = self.@state.@tcx;
      let @solutions = &self.@solutions;
      DefIdMap::from(self.@state.@starts.items().map(
        |(&@def,&@index(@start))|{
          let @generics = @tcx.generics_of(@def);
          let @count = @generics.count();
          let @variances = @tcx.arena.alloc_slice(&@solutions[@start..(@start+@count)]);
          self.@enforce(@generics,@variances);
          if let ty::@fnKind(..) = @tcx.type_of(@def).instantiate_identity().skip_norm_wip().kind(){
            for @value in @variances.iter_mut(){
              if *@value==ty::@top{*@value=ty::@bottom;}
            }
          }
          (@def.to_def_id(),&*@variances)
        },
      ))
    }
    fn @evaluate(&self,@termVar:@ptr<'@a>)->ty::@param{
      match *@termVar{
        @constant(@v)=>@v,
        @branch(@x,@y)=>{
          let @left = self.@evaluate(@x);
          let @right = self.@evaluate(@y);
          @left.@xform(@right)
        }
        @leaf(@index(@slot))=>self.@solutions[@slot],
      }
    }
  }`,n);
  bindings("self","debug",n.changed,n.constraint,n.inferred,n.termVar,n.value,n.old,n.next,n.evaluate,n.glb);
  bindings("self","ty","RangeError",n.generics,n.variances,n.tcx,n.p,n.def,n.enforce);
  bindings("self","ty","DefIdMap","i",n.tcx,n.def,n.solutions,n.start,n.generics,n.count,n.variances,n.enforce);
  bindings("self","ty",n.termVar,n.x,n.y,n.left,n.right,n.slot,n.evaluate);
  return emit(n,`function @solve(self: @context) {
    let @changed = true;
    while (@changed) {
        @changed = false;
        for (let @constraint of self.@constraints) {
            let { @inferred, @value: @termVar } = @constraint;
            let @value = @evaluate(self, @termVar);
            let @old = self.@solutions.index(@inferred);
            let @next = @glb(@value, @old);
            if (@old !== @next) {
                debug(MESSAGE)?.([@inferred, @old, @next, @termVar]);
                self.@solutions.set(@inferred, @next);
                @changed = true;
            }
        }
    }
}

function @enforce(self: @context, @generics: Generics, @variances: ty.@param[]) {
    let @tcx = self.@state.@tcx;
    @generics.own_params.forEach(@p => {
        if (@p.kind === "@constKind") {
            if (@p.index >= @variances.length) throw RangeError();
            @variances.splice(@p.index, 1, ty.@bottom);
        }
    });
    let @def = @generics.parent;
    if (@def !== null) {
        @enforce(self, @tcx.generics_of(@def), @variances);
    }
}

function @create(self: @context): DefIdMap<readonly ty.@param[]> {
    let @tcx = self.@state.@tcx;
    let @solutions = self.@solutions;
    return DefIdMap.from<readonly ty.@param[]>(self.@state.@starts.items().map(
        (@def, @start) => {
            let @generics = @tcx.generics_of(@def);
            let @count = @generics.count();
            let @variances = @tcx.arena.alloc_slice(@solutions.slice(@start, @start + @count));
            @enforce(self, @generics, @variances);
            if (@tcx.type_of(@def).instantiate_identity().skip_norm_wip().kind().tag === "@fnKind") {
                for (let i = 0; i < @variances.length; i++) {
                    if (@variances.at(i) === ty.@top) @variances.splice(i, 1, ty.@bottom);
                }
            }
            return { id: @def.to_def_id(), mapped: @variances };
        },
    ))
}

function @evaluate(self: @context, @termVar: @ptr): ty.@param {
    if ("@constant" in @termVar) return @termVar.@constant;
    if ("@branch" in @termVar) {
        let [@x, @y] = @termVar.@branch;
        let @left = @evaluate(self, @x);
        let @right = @evaluate(self, @y);
        return ty.@xform(@left, @right);
    }
    let @slot = @termVar.@leaf;
    return self.@solutions.index(@slot)
}`).replace("debug(MESSAGE)",()=>"debug("+JSON.stringify(pattern)+")");
}

export function solveQuery(tokens:Row,get:(()=>RecordIndex)|undefined){
  if(!get||!["FxHashSet","DefIdMap","GenericParamDefKind","alloc_slice","retain","iter_mut"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["fn","struct","impl"]);
  if(plan?.items.map(i=>i.kind).join()!=="fn,struct,fn,impl")return;
  const {items,groups,notes}=plan,imports=groups.flat(),ctx=get();
  const glob=imports.find(u=>u.glob&&u.path.length===3);
  need(glob,"recursive term import");
  const n:Capture={term:typeName(glob.path[2])};
  const sections=initialize(items,n);
  sections.push(methods(items[3].d.row,n,ctx));
  const inputs=solveInputs(ctx,imports,n),{terms,variance}=inputs;
  const m=lattice(ctx,variance,items[0].d.row,n.xform);
  need(n.glb===m.fn,"lattice operator");
  bindings(n.glb,n.context,n.fn,n.solve,n.enforce,n.create,n.evaluate,n.inputs,n.entry,n.builder,n.ptr,
    "DefIdMap","FxHashSet","debug","vec","match_pairs","Values","Vec","ty","TyCtxt","Generics");
  for(const key of [n.top,n.bottom])label(ctx.scope,variance,m.keys,key);
  const input=ctx.inputs(ctx.scope,solveContract(n,inputs,m.writer));
  sections.unshift(m.lines.join("\n"));
  return [...notes(1),'import { DefIdMap } from "@rc2ts/collections";',
    'import { FxHashSet, debug, vec, match_pairs, _, Vec, Values } from "@rc2ts/host";',
    'import * as ty from "'+m.spec+'";',
    'import type { '+n.inputs+', '+n.entry+', Generics, TyCtxt } from "'+input+'";',
    'import type { '+n.builder+', '+n.ptr+' } from "'+terms+'";',"",
    ...items.flatMap((item,i)=>[...notes(item.at+item.d.row.length),sections[i],""]),...notes(Infinity)
  ].join("\n").trimEnd()+"\n";
}
