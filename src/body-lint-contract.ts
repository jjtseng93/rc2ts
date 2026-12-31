// Borrowed callback arguments come from the expanded table, not from the
// names used by an implementing lint. Keep the pass's own trait lifetime
// distinct from ordinary late-bound method arguments.
import {type FnItem,type ImplItem} from "./body-declarations";
import type {StandardBindings} from "./body-standard-bindings";
import {ensure} from "./body-inputs";
import {sameRow} from "./body-obligations";
import {matchTraitMethod} from "./body-traits";
import {ident,parameterId,variables,type Term,type Variables} from "./body-values";
import {metadataAttribute} from "./item-attributes";
import type {RecordScope} from "./record-index";
import {types} from "./receiver-types";

export function lintContract(space:StandardBindings,d:ImplItem,on:Term,vars:Variables,
    owner:RecordScope,lint:Term){
  const scope=space.ctx.scope,reader=space.infer;
  ensure(d.trait?.kind==="path"&&!d.vis&&!d.negative&&!d.predicates.length&&on.def?.kind==="struct"&&
    !on.def.params.length&&!on.args.length&&!on.binding&&!on.borrow,"invalid lint receiver");
  const path=d.trait.path,b=scope.find(path.segments);
  ensure(!path.call&&!path.qualifier&&path.args.slice(0,-1).every(a=>!a.length)&&
    b?.kind==="trait"&&b.owner.local&&b.owner!==scope,"expected external lint trait");
  const trait=reader.catalog.declaration(b);
  ensure(trait.kind==="trait"&&trait.vis==="pub"&&!trait.alias&&!trait.modifiers.length&&
    trait.bounds.length===1&&trait.bounds[0].row.join("")==="LintPass"&&!trait.predicates.length&&
    trait.attrs.every(a=>metadataAttribute(a)),"invalid lint supertrait");
  const base=b.owner.find(["LintPass"]);
  ensure(base?.kind==="trait"&&base.name==="LintPass"&&base.owner===owner,"shadowed lint supertrait");
  const args=path.args.at(-1)!;
  ensure(args.length===trait.params.length&&d.params.length===args.length&&args.length<=1&&
    args.every((a,i)=>a.kind==="lifetime"&&d.params[i].name===a.name)&&
    [...trait.params,...d.params].every(p=>p.kind==="lifetime"&&!p.attrs.length&&!p.bounds.length),
    "invalid lint trait arguments");
  const bindings=args.map(a=>space.argument(a,vars));
  // Match the indexed impl on its nominal receiver. A local class in the
  // emitted module has no external binding, and declare_lint_pass! adds
  // derives that are absent from the index's unit-struct declaration.
  const indexed=reader.catalog.resolve(d.self);
  ensure(indexed&&!indexed.borrow&&indexed.binding.owner===scope&&indexed.binding.name===on.def.name&&
    indexed.definition.kind==="struct"&&indexed.definition.form===on.def.form&&
    !indexed.definition.params.length&&(on.def.form==="unit"||sameRow(on.def.row,indexed.definition.row)),
    "unverified lint receiver");
  const receiver:Term={...on,binding:indexed.binding,def:indexed.definition};
  const hit=reader.catalog.implementation(indexed,b,args,scope);
  ensure(hit?.owner===scope&&sameRow(hit.impl.row,d.row),"unverified lint implementation");
  const formal:Variables=new Map([["Self",receiver]]),env=new Map(vars);
  env.set("Self",receiver);
  trait.params.forEach((p,i)=>formal.set(parameterId(p),bindings[i]));
  const hooks=new Map<string,FnItem>();
  for(const f of trait.items){
    ensure(f.kind==="fn"&&!f.vis&&!f.modifiers.length&&!f.params.length&&!f.predicates.length&&!f.variadic&&
      !f.result&&f.receiver?.kind==="mut"&&!f.receiver.type&&!f.receiver.lifetime&&
      f.attrs.every(a=>metadataAttribute(a))&&!hooks.has(f.name)&&
      f.row.at(-2)==="{"&&f.row.at(-1)==="}"&&f.args.length>0&&
      f.args.every(a=>a.attrs.every(attr=>metadataAttribute(attr,"member"))),"expected empty callback default");
    hooks.set(f.name,f);
  }
  const methods:FnItem[]=[],chosen=new Set<string>();
  for(const f of d.items){
    ensure(f.kind==="fn"&&f.body&&!f.vis&&!f.modifiers.length&&!f.variadic&&!f.params.length&&!f.predicates.length&&
      f.receiver?.kind==="mut"&&!f.receiver.type&&!f.receiver.lifetime&&
      !chosen.has(f.name)&&f.attrs.every(a=>metadataAttribute(a)),"invalid lint method");
    const expected=hooks.get(f.name);
    ensure(expected&&expected.args.length===f.args.length,"unrecognized lint callback "+f.name);
    matchTraitMethod(reader,b.owner,expected,formal,f,env);
    methods.push(f);
    chosen.add(f.name);
  }
  ensure(methods.length,"empty pass implementation");
  const need=new Set<string>();
  for(const imp of space.items)if(imp.kind==="impl"&&imp.trait?.kind==="path"){
    const same=scope.find(imp.trait.path.segments);
    if(same?.kind==="trait"&&same.owner===b.owner&&same.name===b.name)
      for(const f of imp.items)if(f.kind==="fn")need.add(f.name);
  }
  const head=space.inputTrait(b,path.segments,bindings,[],(name,print)=>{
    const params=trait.params.map(parameterId),vars=variables(trait);
    const lines=["interface "+name+types(params)+" {","    name(): string;","    get_lints(): "+print(lint)+"[];"];
    for(const [id,fn] of hooks)if(need.has(id)){
      // Anonymous input lifetimes are fresh binders, not literal "_".
      const regions:string[]=[];
      const bind=(t:Term):Term=>{
        if(t.region&&t.name==="$_"){
          const name="$in"+regions.length;
          ensure(!vars.has(name),"ambiguous callback lifetime");
          regions.push(name);
          return {...t,name,parameter:true};
        }
        return t.args.length?{...t,args:t.args.map(bind)}:t;
      };
      const inputs=fn.args.map((a,i)=>(i?"arg"+i:"cx")+": "+print(bind(reader.resolve(a.type,vars,b.owner))));
      lines.push("    "+ident(id)+types(regions)+"("+inputs.join(", ")+"): void;");
    }
    lines.push("}");
    return {params,code:lines.join("\n")};
  });
  const visible=chosen.size===need.size?head:"Pick<"+head+", "+
    ["name","get_lints",...chosen].map(n=>JSON.stringify(n)).join(" | ")+">";
  return {head:visible,methods};
}
