import {getter,type aliasInputs} from "./alias-inputs";
import {print,read,type Captures} from "./choice-head";
import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";

type Inputs=ReturnType<typeof aliasInputs>;
export function inherentAlias(h:Captures,convert:Row,api:Inputs,notes:(n:number)=>Row,at:number,
  obligations:(a:Captures,api:Inputs,expr:string,args:string)=>string){
  const a=read(h.body,`{
    let @cx = self.cx();
    let @item = @goal.predicate.projection_term.expect_inherent_def_id();
    let (@kind,@args) = self.@convert(@goal.param_env,@goal.predicate.projection_term)?;
    self.add_goals @@obligations ?;
    let @normalized:@I::Term = match @kind @@arms;
    self.eq(@goal.param_env,@goal.predicate.term,@normalized)?;
    self.evaluate_added_goals_and_make_canonical_response(Certainty::Yes)
  }`,h);
  const m=read(a.arms,`{
    ty::AliasTermKind::InherentTy{def_id} => @@tyArm
    ty::AliasTermKind::InherentConstImpl{def_id}
      if let Some(@value) = @cx.const_of_item(ty::AliasConstKind::InherentImpl{def_id}) => @@ctArm
    ty::AliasTermKind::InherentConstImpl{..} => @@evaluate
    kind => panic!("expected inherent alias, found {kind:?}"),
  }`,a);
  const t=read(m.tyArm,`{
    let @ty = @cx.type_of(def_id.into()).instantiate(@cx,@args);
    let @ty = self.normalize(@goal.param_env,@ty)?;
    @ty.into()
  }`,m);
  const c=read(m.ctArm,`{
    let @ct = @value.instantiate(@cx,@args);
    let @result = self.normalize(@goal.param_env,@ct)?;
    let @normalized = @result.into();
    let @term = ty::AliasTerm::new_from_args(@cx,@kind,@args);
    self.push_const_arg_has_type_goal(@goal.param_env,@term,@normalized)?;
    @normalized
  }`,m);
  const e=read(m.evaluate,`{
    self.try_evaluate_added_goals()?;
    let @fallback = ty::AliasTerm::new_from_args(@cx,@kind,@args);
    return self.evaluate_const(@goal.param_env,@fallback,@goal.predicate.term,@fallback.expect_ct(),);
  }`,m);
  const u=read(convert,`fn @convert(&mut self,@env:@I::ParamEnv,@alias:ty::AliasTerm<@I>,)
    ->Result<(ty::AliasTermKind<@I>,@I::GenericArgs),NoSolutionOrRerunNonErased>{
    match @alias.kind {
      ty::AliasTermKind::InherentTy{..}|ty::AliasTermKind::InherentConstSelf{..} => @@rebase
      ty::AliasTermKind::InherentConstImpl{..} => Ok((@alias.kind,@alias.args)),
      kind => panic!("expected inherent alias, found {kind:?}"),
    }
  }`,{I:h.I,convert:a.convert});
  const r=read(u.rebase,`{
    let @cx=self.cx();
    let @id=@alias.expect_inherent_def_id();
    let @parent=@cx.inherent_alias_term_parent(@id);
    let @implArgs=self.fresh_args_for_item(@parent.into());
    self.eq(@env,@alias.self_ty(),@cx.type_of(@parent.into()).instantiate(@cx,@implArgs).@get(),)?;
    let @args=@alias.rebase_inherent_args_onto_impl(@implArgs,@cx);
    let @kind=match @alias.kind {
      ty::AliasTermKind::InherentTy{def_id}=>{ty::AliasTermKind::InherentTy{def_id}}
      ty::AliasTermKind::InherentConstSelf{def_id}=>{ty::AliasTermKind::InherentConstImpl{def_id}}
      _=>unreachable!(),
    };
    Ok((@kind,@args))
  }`,u);
  const field=getter(api.marker,r.get[0]);
  const reserved=["self","c","p","q","r","v","debug","Error","new_from_args","GoalSource",a.convert[0],a.name[0]];
  const outer=[...reserved,a.goal[0],a.cx[0],a.kind[0],a.args[0],a.normalized[0]];
  distinct([...outer,a.item[0]]);
  for(const branch of [[t.ty],[c.ct,c.result,c.term],[e.fallback],[m.value]])
    distinct([...outer,"def_id",...branch.map(v=>v[0])]);
  distinct([...reserved,"e",r.alias[0],r.cx[0],r.env[0],r.id[0],r.parent[0],r.implArgs[0],r.kind[0],r.args[0]]);
  need(r.kind[0]!=="def_id"&&r.alias[0]!=="def_id","hidden alias kind");
  const second=at+a.body.length;
  const before=(pos:number,n=4)=>notes(pos).map(line=>" ".repeat(n)+line);
  return [
    print(a,`    const @cx = self.cx();
    const @item = @goal.predicate.projection_term.expect_inherent_def_id();
    const c = @convert(self, @goal.param_env, @goal.predicate.projection_term);
    if (c.e) return c.e;
    const { k: @kind, a: @args } = c;`),
    ...before(at+a.body.indexOf("add_goals")),
    obligations(a,api,"@item","@args"),
    print(t,`    let @normalized: @I["Term"];
    switch (@kind.tag) {
        case "InherentTy": {
            const { def_id } = @kind;
            const @ty = @cx.type_of(def_id.into()).instantiate(@cx, @args);
            const r = self.normalize(@goal.param_env, @ty);
            if (!r.ok) return r;
            @normalized = r.value.into();
            break;
        }`),
    print(c,`        case "InherentConstImpl": {
            const { def_id } = @kind;
            const v = @cx.const_of_item({ tag: "InherentImpl", def_id });
            if (v) {
                const @ct = v.instantiate(@cx, @args);
                const @result = self.normalize(@goal.param_env, @ct);
                if (!@result.ok) return @result;
                @normalized = @result.value.into();
                const @term = new_from_args(@cx, @kind, @args);
                const p = self.push_const_arg_has_type_goal(@goal.param_env, @term, @normalized);
                if (!p.ok) return p;
                break;
            }`),
    ...before(at+a.body.indexOf("try_evaluate_added_goals"),12),
    print(e,`            const r = self.try_evaluate_added_goals();
            if (!r.ok) return r;
            const @fallback = new_from_args(@cx, @kind, @args);`),
    ...before(at+a.body.indexOf("evaluate_const"),12),
    print(e,`            return self.evaluate_const(
                @goal.param_env, @fallback, @goal.predicate.term, { ...@fallback, kind: { tag: "InherentImpl", def_id } }
            );
        }
        default: throw Error("expected inherent alias, found " + debug(@kind));
    }
    const q = self.eq(@goal.param_env, @goal.predicate.term, @normalized);
    if (!q.ok) return q;
    return self.evaluate_added_goals_and_make_canonical_response({ tag: "Yes" })
}`),"",...before(second,0),
    print(r,`function @convert<@I extends Interner<@I>>(
    self: EvalCtxt<@I>, @env: @I["ParamEnv"], @alias: ty.AliasTerm<@I>
): Result<[ty.AliasTermKind<@I>, @I["GenericArgs"]], NoSolutionOrRerunNonErased> {
    switch (@alias.kind.tag) {
        case "InherentTy":
        case "InherentConstSelf": {
            const @cx = self.cx();
            const @id = @alias.expect_inherent_def_id();
            const @parent = @cx.inherent_alias_term_parent(@id);
            const @implArgs = self.fresh_args_for_item(@parent.into());`),
    ...before(second+convert.indexOf("eq"),12),
    print(r,`            const e = self.eq(
                @env, @alias.self_ty(),
                @cx.type_of(@parent.into()).instantiate(@cx, @implArgs).${field}
            );
            if (!e.ok) return { e, k: null, a: null };`),
    ...before(second+convert.indexOf("rebase_inherent_args_onto_impl"),12),
    print(r,`            const @args = @alias.rebase_inherent_args_onto_impl(@implArgs, @cx);
            let @kind;
            switch (@alias.kind.tag) {
                case "InherentTy": {
                    const { def_id } = @alias.kind;
                    @kind = { tag: "InherentTy", def_id } as const;
                    break;
                }
                case "InherentConstSelf": {
                    const { def_id } = @alias.kind;
                    @kind = { tag: "InherentConstImpl", def_id } as const;
                    break;
                }
                default: throw Error();
            }
            return { e: null, k: @kind, a: @args }
        }
        case "InherentConstImpl": return { e: null, k: @alias.kind, a: @alias.args }
        default: throw Error("expected inherent alias, found " + debug(@alias.kind));
    }`),
  ];
}
