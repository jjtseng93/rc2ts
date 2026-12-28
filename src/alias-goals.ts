// Translate fallible alias normalization in source order. In particular a
// missing const body forces the pending goals before evaluating that const.
import {inherentAlias} from "./alias-inherent";
import {aliasInputs,getter} from "./alias-inputs";
import {implementationItems} from "./associated-impl-syntax";
import {bind,print,read,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {members} from "./receiver-types";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

type Inputs=ReturnType<typeof aliasInputs>;
function obligations(a:Captures,api:Inputs,expr:string,args:string){
  const b=read(a.obligations,`(GoalSource::Misc,
    @cx.clauses_of(${expr}.into()).iter_instantiated(@cx,${args})
      .map(Unnormalized::@getter).map(|@clause| @goal.with(@cx,@clause)),)`,a);
  const key=getter(api.marker,b.getter[0]);
  need(![b.goal[0],b.cx[0]].includes(b.clause[0]),"shadowed goal");
  return print(b,`    const r = self.add_goals(
        GoalSource.Misc,
        @cx.clauses_of(${expr}.into())
            .iter_instantiated(@cx, ${args})
            .map(function @getter(c) { return c.${key} })
            .map(@clause => @goal.with(@cx, @clause)),
    );
    if (!r.ok) return r;`);
}

function freeAlias(header:Captures,api:Inputs,notes:(pos:number)=>Row,at:number){
  const a=read(header.body,`{
    let @cx = self.cx();
    let @alias = @goal.predicate.projection_term;
    self.add_goals @@obligations ?;
    let @actual = match @alias.kind @@arms;
    self.push_const_arg_has_type_goal(@goal.param_env,@goal.predicate.projection_term,@actual)?;
    self.eq(@goal.param_env,@goal.predicate.term,@actual)?;
    self.evaluate_added_goals_and_make_canonical_response(Certainty::Yes)
  }`,header);
  const b=read(a.arms,`{
    ty::AliasTermKind::FreeTy {def_id} => @@tyArm
    ty::AliasTermKind::FreeConst {def_id}
      if let Some(@value) = @cx.const_of_item(ty::AliasConstKind::Free{def_id}) => @@ctArm
    ty::AliasTermKind::FreeConst {..} => @@evaluate
    kind => panic!("expected free alias, found {kind:?}"),
  }`,a);
  const c=read(b.tyArm,`{
    let @ty = @cx.type_of(def_id.into()).instantiate(@cx,@alias.args);
    let @ty = self.normalize(@goal.param_env,@ty)?;
    @ty.into()
  }`,b);
  const e=read(b.ctArm,`{
    let @ct = @value.instantiate(@cx,@alias.args);
    let @ct = self.normalize(@goal.param_env,@ct)?;
    @ct.into()
  }`,b);
  read(b.evaluate,`{
    self.try_evaluate_added_goals()?;
    return self.evaluate_const(@goal.param_env,@alias,@goal.predicate.term,@alias.expect_ct(),);
  }`,b);
  const outer=["self","r","d","q","p","def_id","value","Error","GoalSource",a.goal[0],a.cx[0],a.alias[0],a.actual[0]];
  for(const key of [c.ty[0],e.ct[0],b.value[0]])distinct([...outer,key]);
  const end=at+a.body.length;
  const before=(pos:number)=>notes(pos).map(line=>"    "+line);
  return [
    print(a,`    const @cx = self.cx();
    const @alias = @goal.predicate.projection_term;`),
    ...before(at+a.body.indexOf("add_goals")),
    obligations(a,api,"@alias.expect_free_def_id()","@alias.args"),
    print(c,`    let @actual: @I["Term"];
    const d = @alias.kind;
    switch (d.tag) {
        case "FreeTy": {
            const { def_id } = d;
            const @ty = @cx.type_of(def_id.into()).instantiate(@cx, @alias.args);
            const r = self.normalize(@goal.param_env, @ty);
            if (!r.ok) return r;
            @actual = r.value.into();
            break;
        }`),
    print(e,`        case "FreeConst": {
            const { def_id } = d;
            const value = @cx.const_of_item({ tag: "Free", def_id });
            if (value !== null) {
                const @ct = value.instantiate(@cx, @alias.args);
                const r = self.normalize(@goal.param_env, @ct);
                if (!r.ok) return r;
                @actual = r.value.into();
                break;
            }`),
    ...before(at+a.body.indexOf("try_evaluate_added_goals")).map(line=>"        "+line),
    print(a,`            const r = self.try_evaluate_added_goals();
            if (!r.ok) return r;
            return self.evaluate_const(@goal.param_env, @alias, @goal.predicate.term, @alias.expect_ct());
        }
        default: throw Error("expected free alias, found " + d.tag + " { def_id: " + d.def_id.debug() + " }");
    }
    const p = self.push_const_arg_has_type_goal(@goal.param_env, @goal.predicate.projection_term, @actual);
    if (!p.ok) return p;
    const q = self.eq(@goal.param_env, @goal.predicate.term, @actual);
    if (!q.ok) return q;
    return self.evaluate_added_goals_and_make_canonical_response({ tag: "Yes" })`),
    ...before(end),
  ];
}

export function aliasGoals(tokens:Row,index:()=>RecordIndex,debug:boolean){
  if(!["EvalCtxt","ProjectionClause","const_of_item","add_goals","AliasTermKind"].every(x=>tokens.includes(x)))return;
  const plan=implementationItems(tokens,["impl"]);
  if(!plan||plan.items.length!==1)return;
  const [{d,at}]=plan.items;
  const a=bind(d.row,`impl<@D,@I>EvalCtxt<'_,@D> where @D:SolverDelegate<Interner=@I>,@I:Interner,@@block`);
  if(!a)return;
  const methods=[...members(d.row,d.row.indexOf("{"))];
  const convert=methods.length===2&&tokens.includes("InherentConstImpl")?methods[1].row:undefined;
  if(!convert&&methods.length!==1)return;
  const method=methods[0].row;
  const h=bind(method,`pub(super)fn @name(&mut self,@goal:Goal<@I,ty::ProjectionClause<@I>>,)->QueryResultOrRerunNonErased<@I>@@body`,a);
  if(!h)return;
  const ctx=index(),s=ctx.scope,uses=plan.groups.flat();
  const names=["QueryResultOrRerunNonErased","ty","Interner","Unnormalized","SolverDelegate","Certainty","EvalCtxt","Goal","GoalSource"];
  if(convert)names.unshift("NoSolutionOrRerunNonErased");
  need(uses.map(u=>u.local).join()===names.join()&&uses.every(u=>!u.glob&&
    (u.local==="ty"?u.path.join("::")==="rustc_type_ir":sameBinding(s.find(u.path),s.find([u.local])!))),"alias imports");
  distinct([...names,h.name[0],h.D[0],h.I[0]]);
  const api=aliasInputs(ctx,convert?debug:undefined);
  const start=at+d.row.indexOf("{")+1+method.indexOf("{");
  return [...plan.notes(at),
    'import type { '+(convert?'NoSolutionOrRerunNonErased, ':'')+'QueryResultOrRerunNonErased, ty, Interner, SolverDelegate, EvalCtxt, Goal'+(convert?', Result':'')+' } from "'+api.inputs+'";',
    'import { GoalSource } from "'+api.source+'";',
    ...api.ctor?['import { new_from_args, debug } from "'+api.ctor.spec+'";']:[],"",...plan.notes(start),
    print(h,`export function @name<@D extends SolverDelegate<@I>, @I extends Interner<@I>>(
    self: EvalCtxt<${convert?"@I, @D":"@D, @I"}>,
    @goal: Goal<@I, ty.ProjectionClause<@I>>,
): QueryResultOrRerunNonErased<@I> {`),
    ...convert?inherentAlias(h,convert,api,plan.notes,start,obligations):freeAlias(h,api,plan.notes,start),"}",...plan.notes(Infinity),"",
  ].join("\n");
}
