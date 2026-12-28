// An iterator-producing extension whose query updates the caller's
// inference context. Keep the extension lazy and the two failure paths
// separate so that neither one can register partial constraints.
import {boundsInputs} from "./bounds-inputs";
import {print,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

export function outlivesBounds(tokens:Row,index:()=>RecordIndex,debug:boolean){
  if(!["ImpliedOutlivesBounds","QueryRegionConstraints","OutlivesBound","extension","InferCtxt"].every(t=>tokens.includes(t)))return;
  const row:Row=[],notes=new Map<number,Row>();
  for(const t of tokens){
    if(t.startsWith("//"))notes.set(row.length,[...notes.get(row.length)??[],t]);
    else row.push(t);
  }
  const imports:Directives={uses:[],modules:[]};
  let i=0;
  while(row[i]==="use"||row[i]==="pub"&&row[i+1]==="use"){
    const end=readDirective(row,i,imports);
    need(end>i,"query import");i=end;
  }
  const a=read(row.slice(i),`
    #[instrument(level="debug",skip(@cx,@env,@id),ret)]
    fn @fn<'@life,'@t>(@cx:&'@life InferCtxt<'@t>,@env:ty::ParamEnv<'@t>,@id:LocalDefId,ty:Ty<'@t>,@disable:bool,)
      ->Vec<OutlivesBound<'@t>>{
      let ty=@cx.deeply_resolve_via_unification_table(ty);
      assert!(!ty.has_non_region_infer());
      let mut @values=OriginalQueryValues::default();
      let @input=ImpliedOutlivesBounds{ty};
      let @canonical=@cx.canonicalize_query(@env.and(@input),&mut @values);
      let @result=@cx.tcx.implied_outlives_bounds((@canonical,@disable));
      let Ok(@success)=@result else{return vec![];};
      let mut constraints=QueryRegionConstraints::default();
      let @span=@cx.tcx.def_span(@id);
      let Ok(InferOk{value:(mut @bounds,@certainty),obligations})=@cx.instantiate_nll_query_response_and_region_obligations(
        &ObligationCause::dummy_with_span(@span),@env,&@values,@success,&mut constraints,
      )else{return vec![];};
      assert_eq!(obligations.len(),0);
      let _=@certainty;
      @bounds.retain(|@bound|!@bound.has_placeholders());
      if !constraints.is_empty(){
        let QueryRegionConstraints{constraints,assumptions:_,solver_constraints}=constraints;
        if let Some(@solver)=solver_constraints {
          @cx.register_solver_region_constraint(@solver.with_spans(@span),ty::VisibleForLeakCheck::No,);
        }
        let @cause=ObligationCause::misc(@span,@id);
        for &QueryRegionConstraint{constraint,visible_for_leak_check:@vis,..} in &constraints{
          match constraint{
            ty::RegionConstraint::Outlives(@out)=>{@cx.register_outlives_constraint(@out,@vis,&@cause)}
            ty::RegionConstraint::Eq(@eq)=>{@cx.register_region_eq_constraint(@eq,@vis,&@cause)}
          }
        }
      };
      @bounds
    }
    #[extension(pub trait @ext<'@t>)]
    impl<'@t>InferCtxt<'@t>{
      fn @method<@list:IntoIterator<Item=Ty<'@t>>>(
        &self,@body:LocalDefId,@param:ParamEnv<'@t>,@tys:@list,@hack:bool,
      )->impl Iterator<Item=OutlivesBound<'@t>>{
        @tys.into_iter().flat_map(move|@it|{
          @fn(self,@param,@body,@it,@hack)
        })
      }
    }
  `);
  const ctx=index(),s=ctx.scope;
  const names=["InferOk","QueryRegionConstraint","ImpliedOutlivesBounds","extension","OriginalQueryValues","QueryRegionConstraints",
    "OutlivesBound","ty","ParamEnv","Ty","TypeVisitableExt","LocalDefId","instrument","InferCtxt","ObligationCause"];
  need(imports.uses.map(u=>u.local).join()===names.join()&&imports.uses.every(u=>!u.glob&&!u.extern&&
    u.vis===(u.local==="OutlivesBound"?"pub":"")&&sameBinding(s.find(u.path),s.find([u.local])!)),"query imports");
  const bound=["constraints","solver_constraints","items","r","obligations","assert","assert_eq","VisibleForLeakCheck","instrument_ret","instrument",
    a.fn[0],a.cx[0],a.env[0],a.id[0],a.disable[0],a.values[0],a.input[0],a.canonical[0],a.result[0],a.success[0],
    a.span[0],a.bounds[0],a.certainty[0],a.cause[0],a.vis[0],...names.filter(n=>n!=="instrument")];
  for(const id of [a.solver,a.eq,a.out])distinct([...bound,id[0]]);
  distinct([a.fn[0],a.body[0],a.param[0],a.tys[0],a.hack[0],a.it[0],"self","Iterator"]);
  const {input,regions,cause}=boundsInputs(ctx,debug);
  const pending=[...notes];let at=0;
  function line(token:string,n=8){
    const end=token?row.indexOf(token,i):Infinity,lines=[];
    while(at<pending.length&&pending[at][0]<=end)lines.push(...pending[at++][1]);
    return lines.length?lines.map(l=>" ".repeat(n)+l+"\n").join(""):"";
  }
  const field=(id:Row,name:string)=>id[0]===name?name:name+": "+id[0];
  return [
    'import type { ImpliedOutlivesBounds, OutlivesBound, ty, ParamEnv, Ty, LocalDefId, InferCtxt } from "'+input+'";',
    'export type { OutlivesBound } from "'+input+'";',
    'import { OriginalQueryValues, QueryRegionConstraints } from "'+regions.spec+'";',
    'import { instrument_ret, assert, assert_eq, bool, Vec, IntoIter, Iterator } from "@rc2ts/host";',
    'import { VisibleForLeakCheck } from "'+regions.leak+'";',
    'import { ObligationCause } from "'+cause.spec+'";',"",
    line("fn",0)+print(a,`function @fn<@t>(
    @cx: InferCtxt<@t>, @env: ty.ParamEnv<@t>, @id: LocalDefId,
    ty: Ty<@t>, @disable: bool
): Vec<OutlivesBound<@t>> {
    return instrument_ret("@fn", { ty, @disable }, () => {
        ty = @cx.deeply_resolve_via_unification_table(ty);
`),
    line("assert")+print(a,`        assert(!ty.has_non_region_infer());
        let @values = OriginalQueryValues.default<@t>();
        let @input: ImpliedOutlivesBounds<@t> = { ty };
        let @canonical = @cx.canonicalize_query(@env.and(@input), @values);
        let @result = @cx.tcx.implied_outlives_bounds({ ${field(a.canonical,"canonical")}, ${field(a.disable,"disable_implied_bounds_hack")} });
        if (!@result.ok) return [];
        let @success = @result.value;
        let constraints = new QueryRegionConstraints<@t>();
        let @span = @cx.tcx.def_span(@id);
        let r = @cx.instantiate_nll_query_response_and_region_obligations(
            ObligationCause.dummy_with_span(@span), @env, @values, @success, constraints,
        );
        if (!r.ok) return [];
        let { value: { ${field(a.bounds,"bounds")}, ${field(a.certainty,"certainty")} }, obligations } = r.value;
        assert_eq(obligations.length, 0);`),
    line("_")+print(a,"        void @certainty;"),
    line("retain")+print(a,`        @bounds = @bounds.filter(@bound => !@bound.has_placeholders());
        if (!constraints.is_empty()) {`),
    line("assumptions",12)+print(a,`            let { constraints: items, assumptions: _, solver_constraints } = constraints;
            if (solver_constraints) {
                let @solver = solver_constraints;`),
    line("VisibleForLeakCheck",16)+print(a,`                @cx.register_solver_region_constraint(@solver.with_spans(@span), VisibleForLeakCheck.No);
            }
            let @cause = ObligationCause.misc<@t>(@span, @id);
            for (let { constraint, visible_for_leak_check: @vis } of items) {
                switch (constraint.tag) {
                    case "Outlives": {
                        let { ${field(a.out,"predicate")} } = constraint;
                        @cx.register_outlives_constraint(@out, @vis, @cause);
                        break;
                    }
                    case "Eq": {
                        let { ${field(a.eq,"predicate")} } = constraint;
                        @cx.register_region_eq_constraint(@eq, @vis, @cause);
                        break;
                    }
                }
            }
        }
        return @bounds
    })
}

export namespace @ext {`),
    line(a.method[0],4)+print(a,`    export function @method<@t, @list extends IntoIter<Ty<@t>>>(
        self: InferCtxt<@t>, @body: LocalDefId, @param: ParamEnv<@t>, @tys: @list, @hack: bool
    ): Iterator<OutlivesBound<@t>> {
        return @tys.into_iter().flat_map(@it => @fn(self, @param, @body, @it, @hack));
    }
}`),line("",0),
  ].join("\n");
}
