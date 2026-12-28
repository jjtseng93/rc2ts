// Parse the exhaustive match in order. Each group of unit-pattern
// alternatives must refer to the same receiver and the same input goal.
import {inside,print,read} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {traceOperation} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {Row} from "./item-syntax";
import {planHead,projectionInputs} from "./projection-clause";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

function dispatchArms(block:Row,goal:string,local:string){
  const c=new MethodSyntax(inside(block));
  const code:string[]=[],variants=new Set<string>(),targets=new Map<string,string>();
  while(c.peek()){
    const alternatives:string[]=[];
    do{
      c.need("ty","::","AliasTermKind","::");
      const name=typeName(c.take());
      c.need("{","..","}");
      need(!variants.has(name),"duplicate projection pattern");
      variants.add(name);
      alternatives.push(name);
    }while(c.accept("|"));
    c.need("=>");
    const braces=c.accept("{");
    c.need("self",".");
    const method=typeName(c.take());
    c.need("(",goal,")");
    if(braces)c.need("}");
    if(!c.accept(",")&&!braces)need(!c.peek(),"missing separator");
    for(const name of alternatives)targets.set(name,method);
    const call="return "+(method===local?"":"self.")+method+"("+goal+")";
    const last=braces?" {\n                        "+call+"\n                    }":" "+call+";";
    code.push(alternatives.map(k=>"                    case ty.AliasTermKind."+k+":").join("\n")+last);
  }
  function group(...tags:string[]){
    const method=targets.get(tags[0]);
    need(method&&tags.every(k=>targets.get(k)===method),"missing normalization family");
    return method;
  }
  need(group("ProjectionTy","ProjectionConst")===local,"local associated projection");
  const methods=[group("InherentTy","InherentConstSelf","InherentConstImpl"),group("OpaqueTy"),group("FreeTy","FreeConst"),group("AnonConst")];
  need(variants.size===9&&new Set([local,...methods]).size===5,"ambiguous extension targets");
  return {methods,variants,code:code.join("\n")};
}

export function projectionDispatch(tokens:Row,index:()=>RecordIndex){
  if(!["EvalCtxt","NestedNormalizationGoals","SelectAssocCandidate","AliasTermKind","ProjectionClause"].every(k=>tokens.includes(k)))return;
  const row:Row=[],notes=new Map<number,Row>();
  for(const t of tokens){
    if(t.startsWith("//"))notes.set(row.length,[...notes.get(row.length)??[],t]);
    else row.push(t);
  }
  const imports:Directives={uses:[],modules:[]};
  let i=0;
  while(row[i]==="mod"||row[i]==="use"){
    const end=readDirective(row,i,imports);
    need(end>i,"projection import");i=end;
  }
  const a=read(row.slice(i),planHead+`{
    #[instrument(level="trace",skip(self),ret)]
    pub(super)fn @project(&mut self,@goal:Goal<I,ProjectionClause<I>>,)->QueryResultOrRerunNonErased<I>{
      match @goal.predicate.projection_term.kind @@arms
    }
    fn @assoc(&mut self,@input:Goal<I,ProjectionClause<I>>,)->QueryResultOrRerunNonErased<I>{
      let ty::ProjectionClause{projection_term:@alias,term}=@input.predicate;
      let @u=self.next_term_infer_of_alias_kind(@alias);
      let @select=@input.with(self.cx(),ty::SelectAssocCandidate{alias,term:@u});
      let (NestedNormalizationGoals(@nested),GoalEvaluation{goal:_,certainty,stalled_on:_,has_changed:_},)=
        self.evaluate_goal_raw(GoalSource::Normalization,@select)?;
      trace!(?@nested);
      self.inspect.make_canonical_response(Certainty::AMBIGUOUS);
      self.eq(@input.param_env,term,@u)?;
      for(@s,@g)in @nested{self.add_goal(@s,@g)?;}
      self.evaluate_added_goals_and_make_canonical_response(certainty)
    }
  }`);
  need(a.alias[0]==="alias","field shorthand");
  const ctx=index(),s=ctx.scope;
  const names=["QueryResultOrRerunNonErased","ty","Interner","ProjectionClause","instrument","trace","SolverDelegate",
    "Certainty","EvalCtxt","Goal","GoalEvaluation","GoalSource","NestedNormalizationGoals"];
  need(imports.uses.map(u=>u.local).join()===names.join()&&imports.uses.every(u=>!u.glob&&!u.extern&&!u.vis&&
    (u.local==="ty"?u.path.join("::")==="rustc_type_ir":sameBinding(s.find(u.path),s.find([u.local])!))),"projection imports");
  need(imports.modules.every(m=>!m.vis&&!m.body&&!m.path),"expected private module");
  const fixed=[...names,"impl","self",a.assoc[0]];
  distinct([...fixed,a.goal[0]]);
  distinct([...fixed,a.input[0],a.alias[0],"term",a.u[0],a.select[0],a.nested[0],"certainty",a.s[0],a.g[0],"r","e","__","___"]);
  traceOperation(s,"trace",["?",a.nested[0]]);
  const {methods,variants,code}=dispatchArms(a.arms,a.goal[0],a.assoc[0]);
  const {input,tags,source,certainty}=projectionInputs(ctx,imports.modules.map(m=>m.name),methods,variants);
  const pending=[...notes];let at=0;
  function line(token:string,n=0){
    const end=token?row.indexOf(token,i):Infinity,lines=[];
    while(at<pending.length&&pending[at][0]<=end)lines.push(...pending[at++][1]);
    return lines.map(l=>" ".repeat(n)+l+"\n").join("");
  }
  const slot=(name:string,stored:string)=>a[name][0]===stored?stored:stored+": "+a[name][0];
  return line("impl")+`import { QueryResultOrRerunNonErased } from "${input}";
import * as ty from "${tags}";
import { instrument_ret as instrument, trace } from "@rc2ts/flow";
import { Interner, ProjectionClause } from "${input}";
import { SolverDelegate, EvalCtxt, Goal } from "${input}";
import { Certainty } from "${certainty.spec}";
import { GoalSource } from "${source}";

`+print(a,`export function impl<D extends SolverDelegate<I>, I extends Interner<I>>(self: EvalCtxt<D,I>) {
    return {
        @project(
            @goal: Goal<I, ProjectionClause<I>>,
        ): QueryResultOrRerunNonErased<I> {
            return instrument("@project", { @goal }, () => {
                switch (@goal.predicate.projection_term.kind.tag) {
${code}
                }
            })
        },
    };
    function @assoc(
        @input: Goal<I, ProjectionClause<I>>,
    ): QueryResultOrRerunNonErased<I> {
        let { projection_term: @alias, term } = @input.predicate;
        let @u = self.next_term_infer_of_alias_kind(@alias);
        let @select = @input.with(self.cx(), ty.SelectAssocCandidate({ alias, term: @u }));
`)+line("evaluate_goal_raw",8)+print(a,`        let r = self.evaluate_goal_raw(GoalSource.Normalization, @select);
        if (!r.ok) return r;
        let { NestedNormalizationGoals: @nested, GoalEvaluation: { goal: _, certainty, stalled_on: __, has_changed: ___ } } = r;
        trace("?@nested")?.(@nested);

`)+line("inspect",8)+print(a,`        self.inspect.make_canonical_response(Certainty.AMBIGUOUS);
        let e = self.eq(@input.param_env, term, @u);
        if (!e.ok) return e;

`)+line("for",8)+print(a,`        for (let { ${slot("s","s")}, ${slot("g","g")} } of @nested) {
            let r = self.add_goal(@s, @g);
            if (!r.ok) return r;
        }
        return self.evaluate_added_goals_and_make_canonical_response(certainty)
    }
}
`)+line("");
}
