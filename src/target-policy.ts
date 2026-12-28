import {binding} from "./flow-bindings";
import type {RecordBinding,RecordIndex} from "./record-index";
import {TraitProjections} from "./trait-projections";
import {targetMethods} from "./target-methods";
import {parts} from "./fragment";
import {bind,inside,print,read} from "./choice-head";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {projectionUses} from "./record-projection";
import {checkSimilarity} from "./similarity";
import {need} from "./traversal-model";

const q=(v:string)=>JSON.stringify(v);
// Policy list constructors are supplied by the same declaration graph as
// parser trait constants. Verify every enum and payload in its own scope.
export function targetPolicy(ctx:RecordIndex,table:string,items:string[]){
  const scope=ctx.scope,b=binding(scope,"Target","enum"),pol=binding(scope,"AllowedTargets","enum");
  const g=new TraitProjections(ctx),init=binding(scope,table,"const");
  const spec=g.importedEnum(init,pol).spec;
  g.publish();
  const {spec:raw,model}=g.lookup(b);
  need(model?.layout==="tagged"&&binding(scope,"AllowedResult","enum").owner===pol.owner,"target enum layout");
  for(const key of ["AstTarget","MethodKind"])need(binding(scope,key).owner===b.owner,"target dependency "+key);
  need(binding(scope,"AssocCtxt").owner===binding(b.owner,"AssocCtxt").owner,"incompatible association contexts");
  const {methods,types}=targetMethods(ctx,b,raw);
  const {input,check}=policy(ctx,pol,spec,raw,methods,types);
  const names=new Set<string>();
  const rows=parts(items).map(row=>{
    const a=bind(row,"@policy(Target::@target @@@rest)")??{...read(row,"@policy(Target::@target)"),rest:[]};
    const id=a.policy[0],v=scope.variant([id]),member=model.members.get(a.target[0]);
    need(v&&v.owner===pol.owner&&v.name==="Policy"&&v.variant===id&&member,"unknown target policy");
    names.add(id);
    let code=print(a,"@policy(Target.@target");
    if(member.fields){
      need(member.fields.join()==="of_trait","unsupported target field");
      const field=read(a.rest,"{of_trait:@flag}");
      need(["true","false"].includes(field.flag[0]),"nonliteral trait flag");
      code+=print(field,"({ of_trait: @flag })");
    }else if(member.args.length){
      need(member.args.length===1,"target constructor");
      const expected=member.args[0].name;
      const ctor=bind(a.rest,"(@owner::@kind)")??read(a.rest,"(@owner::@kind{@field:@flag})");
      need(ctor.owner[0]===expected&&["MethodKind","AssocCtxt"].includes(expected),"target payload");
      const payload=g.lookup(binding(scope,expected)).model?.members.get(ctor.kind[0]);
      need(payload&&payload.fields?.join()===ctor.field?.[0],"invalid nested target variant");
      if(ctor.field)need(["true","false"].includes(ctor.flag[0]),"nonliteral target flag");
      code+=print(ctor,ctor.field?"(@owner.@kind({ @field: @flag }))":"(@owner.@kind)");
    }else need(!a.rest.length,"unexpected unit payload");
    return "    "+code+"),";
  });
  const typescript=[
    'import { Target as Raw, type AssocCtxt as Assoc, type MethodKind as Method } from '+q(raw)+';',
    'import { Target as View } from '+q(input)+';',
    'import type { AstTarget } from '+q(input)+';',
    'export type { AstTarget };',
    'import { AllowedTargets as Check } from '+q(check)+';',
    'export { AllowedResult } from '+q(check)+';',
    'import type { Policy } from '+q(spec)+';',
    'export const Target = { ...Raw, from_ast_target: (item: AstTarget) => View.from_ast_target(item) };',
    'export const AssocCtxt = { Trait: "Trait", Impl: (Impl: { of_trait: boolean }): Assoc => ({ Impl }) } as const;',
    'export const MethodKind = { Inherent: "Inherent", TraitImpl: "TraitImpl", Trait: (Trait: { body: boolean }): Method => ({ Trait }) } as const;',
    ...[...names].map(k=>'export const '+k+' = ('+k+': Raw): Policy => ({ '+k+' });'),
    'export type AllowedTargets = Check;',
    'export const AllowedTargets = { AllowList: (AllowList: Policy[]) => new Check(AllowList) };',
    ''
  ].join("\n");
  return {typescript,rows,names};
}
function policy(ctx:RecordIndex,pol:RecordBinding,spec:string,raw:string,methods:string,types:string){
  const scope=pol.owner,{items,implementations}=scope.source();
  const result=items.get("AllowedResult");
  need(result&&result.vis==="crate","missing target result");
  const list=implementations.filter(d=>d.row.slice(d.start,d.row.indexOf("{")).join("")==="implAllowedTargets<'_>");
  need(list.length===1,"expected policy impl");
  const row=list[0].row;
  const method=[...members(row,row.indexOf("{"))].find(d=>d.row[d.start+1]==="is_allowed");
  need(method&&method.vis==="crate","non-public target check");
  const a=read(method.row.slice(method.start),`fn @name(&self,@arg:Target)->AllowedResult{
    match self{
      AllowedTargets::AllowList(@list)=>{
        if @list.contains(&Policy::@allow(@arg))||@list.contains(&Policy::@silent(@arg)){
          AllowedResult::@ok
        }else if @list.contains(&Policy::@warn(@arg)){
          AllowedResult::@warning
        }else{AllowedResult::@error}
      }
      AllowedTargets::ManuallyChecked=>unreachable!(),
    }
  }`);
  const v=read(result.row.slice(result.start),"enum AllowedResult{@@@cases}");
  need(new Set(v.cases.filter(k=>k!==",")).size===3&&[a.ok,a.warning,a.error].every(([id])=>v.cases.includes(id)),"result variants");
  const ids=inside(items.get("Policy")!.row.slice(items.get("Policy")!.start+2));
  need([a.allow,a.silent,a.warn].every(([id])=>ids.includes(id)),"policy variants");
  signature(scope,"pub(crate) enum AllowedTargets<'a>{AllowList(&'a[Policy]),ManuallyChecked,}");
  const input=ctx.provide(scope,"policy_input",[
    'import { Target as Raw } from '+q(raw)+';',
    'import { name, plural_name, from_ast_target } from '+q(methods)+';',
    'import type { AstTarget } from '+q(types)+';',
    'import type { Policy as RawPolicy } from '+q(spec)+';',
    'export type { AstTarget };',
    'export class Target {',
    // Keep the tuple/object union separate from method lookup in Native.
    '    private readonly value: [Raw];',
    '    constructor(raw: Raw) { this.value = [raw]; }',
    '    get raw() { return this.value[0]; }',
    '    name() { return name(this.raw); }',
    '    plural_name() { return plural_name(this.raw); }',
    '    static from_ast_target(item: AstTarget) { return new Target(from_ast_target(item)); }',
    '}',
    'export const Policy = {',
    ...[a.allow,a.silent,a.warn].map(([k])=>'    '+k+': (value: Target): RawPolicy => ({ '+k+': value.raw }),'),
    '};',
    'export enum AllowedTargetsKind { AllowList, ManuallyChecked }',
    'export class List {',
    '    readonly tag: AllowedTargetsKind;',
    '    readonly elements: readonly RawPolicy[];',
    '    constructor(value: readonly RawPolicy[] | null) {',
    '        this.tag = value === null ? AllowedTargetsKind.ManuallyChecked : AllowedTargetsKind.AllowList;',
    '        this.elements = value === null ? [] : value;',
    '    }',
    '    get list() { return this; }',
    '    contains(target: RawPolicy) {',
    '        if (this.tag === AllowedTargetsKind.ManuallyChecked) return unreachable();',
    '        for (const item of this.elements) if (Bun.deepEquals(item, target, true)) return true;',
    '        return false;',
    '    }',
    '}',
    'export function unreachable(): never { throw Error("unreachable"); }',
    ''
  ].join("\n"));
  const ts=['import { AllowedTargetsKind, Target, Policy, List, unreachable } from '+q(input)+';',
    'export enum AllowedResult { '+v.cases.join(" ").replaceAll(" ,",",")+' }',
    'export class AllowedTargets extends List {',
    print(a,`    @name(@arg: Target): AllowedResult {
        switch (this.tag) {
            case AllowedTargetsKind.AllowList: {
                const @list = this.list;
                if (@list.contains(Policy.@allow(@arg))
                    || @list.contains(Policy.@silent(@arg))) {
                    return AllowedResult.@ok;
                } else if (@list.contains(Policy.@warn(@arg))) {
                    return AllowedResult.@warning;
                } else {
                    return AllowedResult.@error;
                }
            }
            case AllowedTargetsKind.ManuallyChecked: return unreachable();
        }
    }
}`),""].join("\n");
  const uses=projectionUses(scope,new Map([["Target",{id:"Target",value:false}]]));
  const source=[...uses.lines,result.row.join(" "),"impl AllowedTargets<'_>{",method.row.join(" "),"}"].join("\n");
  checkSimilarity(scope.id+"::policy",source,ts);
  return {input,check:ctx.provide(scope,"allowed",ts)};
}
