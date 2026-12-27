// Resolve a language-item call with one argument, a normal call source,
// a known callee and a successor. Both definition fields participate in Eq.
import {moduleSpec} from "./collection-graph";
import {binding} from "./flow-bindings";
import {checkedGraph,renderPass,unitPass,type UnitPass} from "./index-pass";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {decl,formals,members} from "./receiver-types";
import {variants} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {requireShape,shape} from "./record-repetitions";
import {publicField} from "./visitor-body";
import {requireOp as check} from "./visitor-index-ops";
import {substitute} from "./visitor-walker";

function operation(type:RecordBinding,id:string){
  const found=[];
  for(const s of new Set([type.owner,...type.owner.implementations(type.name)])){
    if(!sameBinding(s.find([type.name]),type))continue;
    for(const {row,start} of s.source().implementations){
      const open=row.indexOf("{",start);
      if(!shape(row.slice(start,open),"impl<'@lt>@owner<'@lt>",{owner:type.name}))continue;
      for(const d of members(row,open)){
        if(d.vis==="pub"&&d.row[d.start]==="fn"&&d.row[d.start+1]===id)
          found.push({scope:s,row:d.row.slice(d.start)});
      }
    }
  }
  check(found.length===1,"missing or ambiguous "+type.name+"."+id);
  return found[0];
}

function registry(pass:UnitPass){
  const {ctx,a,impl,scope}=pass,lookup=operation(impl.receiver.binding!,a.lookup);
  requireShape(lookup.row,`fn @lookup(self)->&'@life @krate::@module::@registry{self.@query(())}`,a);
  const table=lookup.scope.find([a.krate,a.module,a.registry]);
  check(table?.owner.local&&table.kind==="struct"&&table.name===a.registry,"definition registry");
  const id=binding(scope,a.idType,"struct");
  check(sameBinding(table.owner.find([a.idType]),id)&&decl(id).attrs.some(attr=>attr[0]==="derive"&&attr.includes("PartialEq")),
    "definition equality");
  // Require the translated, macro-verified table and its actual getter,
  // including the concrete DefId layout used by that provider.
  const provider=ctx.load(table.owner);
  check(provider?.includes("export interface "+a.registry+" extends Getters")&&
    provider.includes("export type "+a.idType+" = { readonly index: number, readonly krate: number }")&&
    provider.includes(" "+a.getter+": get("),"untranslated getter");
  return ctx.link(table.owner);
}

function callInputs(pass:UnitPass,view:ReturnType<typeof checkedGraph>){
  const {ctx,scope,a}=pass,{p,options,api}=view,syntax=p.tags.root.owner;
  const call=options.get(a.call)?.fields;
  check(scope.prelude("Box")&&scope.prelude("Some")&&call&&sameBinding(scope.find([a.statement]),p.graph.info.b)&&sameBinding(scope.find([a.actions]),p.graph.tags.root)&&
    p.graph.tags.root.owner===syntax,"call and assignment records");
  requireShape(call.get(a.func)?.type??[],"@operand<'@life>",a);
  requireShape(call.get(a.args)?.type??[],"Box<[@spanned<@operand<'@life>>]>",a);
  requireShape(call.get(a.destination)?.type??[],"@place<'@life>",a);
  requireShape(call.get(a.target)?.type??[],"Option<@index>",a);
  requireShape(call.get(a.reason)?.type??[],"@callSource",a);
  requireShape(publicField(p.header,a.source).type,"@info",a);
  const spanned=binding(syntax,a.spanned,"struct");
  requireShape(publicField(spanned,a.node).type,"@payload",a);
  requireShape(formals(spanned).params.flat(),"@payload",a);
  const operand=binding(syntax,a.operand,"enum");
  check(decl(operand).attrs.some(attr=>attr[0]==="derive"&&attr.includes("Clone")),"operand clone");
  const method=operation(operand,a.def);
  requireShape(method.row.slice(0,method.row.indexOf("{")),`fn @def(&self)->Option<(@idType,@generic<'@life>)>`,a);
  check(sameBinding(method.scope.find([a.idType]),binding(scope,a.idType,"struct")),"callee definition type");
  // Inline the verified constructor. This pass keeps the original target.
  requireShape(operation(p.tags.root,a.goto).row,`fn @goto(@to:@index)->@choices<'@life>{
    @choices::@jump{@to,@hints:ThinVec::new()}
  }`,a);
  const tag=(kind:string,name:string)=>{
    const owner=binding(syntax,kind,"enum"),v=scope.variant([kind,name]);
    check(v?.owner===owner.owner&&v.name===kind&&v.variant===name,"unresolved variant "+kind+"::"+name);
    return variants(decl(owner).row.slice(formals(owner).end+1,-1),
      attr=>["type_foldable(identity)","type_visitable(ignore)"].includes(attr.join(""))).get(name);
  };
  for(const [kind,name] of [[a.callSource,a.normal],[a.unary,a.op]]){
    const unit=tag(kind,name);
    check(unit&&!unit.fields&&!unit.tuple,"unit argument");
  }
  const assign=tag(a.actions,a.assign),expr=tag(a.rvalue,a.variant);
  check(assign?.tuple?.length===1&&expr?.tuple?.length===2,"assignment payload");
  requireShape(assign.tuple[0],"Box<(@place<'@life>,@rvalue<'@life>)>",a);
  requireShape(expr.tuple[0],"@unary",a);
  requireShape(expr.tuple[1],"@operand<'@life>",a);
  check(p.graph.tags.pairs.has(a.rvalue+"::"+a.variant),"variant pair layout");
  const make=operation(p.graph.info.b,"new");
  requireShape(make.row,`fn new(@source:@info,@kind:@actions<'@life>)->Self{
    @statement{@source,@kind,@debug:@debugType::default()}
  }`,a);
  const table=registry(pass),generic=ctx.typeImport(scope,["rustc_middle","ty",a.generic],true);
  check(sameBinding(scope.find(["rustc_middle","ty",a.generic]),binding(method.scope,a.generic)),"generic argument type");
  const code=(s:string)=>substitute(s,a);
  const input=ctx.inputs(scope,[
    'import type * as mir from "'+moduleSpec(p.root.owner)+'";',
    'import type { '+a.registry+', '+a.idType+' } from "'+table+'";',
    'import type { '+a.choices+' } from "'+p.tagSpec+'";',
    'import type { '+a.operand+' } from "'+moduleSpec(syntax)+'";',
    'import type { '+a.generic+' } from "'+generic+'";',
    code(`type Call<$@life> = Extract<@choices<$@life>, {tag: "@call"}>;
type Kind<$@life> = Exclude<@choices<$@life>, Call<$@life>> | Omit<Call<$@life>, "@func" | "@args"> & {
    @func: @operand<$@life> & { @def(): [@idType, @generic<$@life>] | null };
    @args: { @node: @operand<$@life> & { clone(): @operand<$@life> } }[];
};
export type @receiver<$@life> = import("`)+p.model.inputs+code(`").@receiver<$@life> & {
    @lookup(): @registry;
};
export type @entry<$@life> = mir.@entry<$@life> & {
    @header: {
        @kind: Kind<$@life>;
        @source: mir.@info;
    };
};
export type @bodyType<$@life> = {
    @field: { @borrow(): @entry<$@life>[] };
} & mir.@bodyType<$@life>;
`)
  ].join("\n"));
  ctx.provide(scope,"imports",[
    'export { '+a.policy+' } from "'+api+'";',
    'export { None, EnumPair, Box, Pair } from "@rc2ts/compat";',
    'export { ThinVec } from "@rc2ts/collections";',
    'export type { '+a.idType+' } from "'+table+'";',
    'export { '+a.choices+', '+a.callSource+' } from "'+p.tagSpec+'";',
    'export { '+a.actions+', type '+a.rvalue+', '+a.unary+' } from "'+moduleSpec(syntax)+'";',
    'export { '+a.statement+' } from "'+moduleSpec(p.graph.info.b.owner)+'";',
    'export type { '+[a.bodyType,a.receiver,a.entry].join(", ")+' } from "'+input+'";',""
  ].join("\n"));
}

export function callFold(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("impl")||!tokens.includes("clone")||!tokens.includes("Box")||!tokens.includes("Some"))return;
  const pass=unitPass(tokens,get,true);
  if(!pass)return;
  const {impl,a,plan}=pass,helper=plan.items[2];
  a.context=impl.run.params[0].name;
  if(!shape(impl.run.body!,`let @table=@context.@lookup();
    let Some(@id)=@table.@getter() else{return;};
    let @rows=@body.@field.@borrow();
    for @row in @rows{@lower(@row,@id);}
  `,a))return;
  requireShape(helper.d.row,`fn @lower<'@life>(@block:&mut @entry<'@life>,@expected:@idType){
    let @term=&@block.@header;
    if let @choices::@call{@func,@args,@destination,@target:Some(@next),@reason:@callSource::@normal,..}=&@term.@kind
      && let [@arg]=&@args[..]
      && let Some((@callee,_))=@func.@def()
      && @callee==@expected{
      let @value=@rvalue::@variant(@unary::@op,@arg.@node.clone());
      let @action=@actions::@assign(Box::new((*@destination,@value)));
      let @stmt=@statement::new(@term.@source,@action);
      let @jumpValue=@choices::@goto(*@next);
      @block.@items.push(@stmt);
      @block.@header.@kind=@jumpValue;
    }
  }`,a);
  const view=checkedGraph(pass,[a.idType]);
  callInputs(pass,view);
  const code=(s:string)=>substitute(s,a);
  const def=Object.values(a).includes("def")?"$def":"def";
  return renderPass(pass,view,
    "@idType, @bodyType, @entry, @receiver, @policy, @choices, @callSource, @rvalue, @unary, @actions, @statement, ThinVec, None, EnumPair, Box, Pair",
    before=>[code(`    @run(@context: @receiver<$@life>, @body: @bodyType<$@life>) {
        let @table = @context.@lookup();
        let @id = @table.@getter();
        if (@id === None) {`),
      ...before("return").map(s=>"            "+s),code(`            return;
        }`),
      ...before(a.rows).map(s=>"        "+s),code(`        let @rows = @body.@field.@borrow();
        for (let @row of @rows) {`),
      ...before(a.lower).map(s=>"            "+s),code(`            @lower(@row, @id);
        }
    }`)].join("\n"),
    notes=>{
      const before=(id:string,pad:string)=>notes(helper.at+helper.d.row.indexOf(id)+1).map(s=>pad+s);
      return [...before(a.lower,""),code(`function @lower<$@life>(@block: @entry<$@life>, @expected: @idType) {
    let @term = @block.@header;
    if (@term.@kind.tag === @choices.@call) {
        let { @func, @args, @destination, @target: @next, @reason } = @term.@kind;`),
        ...before(a.arg,"        "),code(`        if (@next === None || @reason !== @callSource.@normal || @args.length !== 1) return;
        let [@arg] = @args;
        let ${def} = @func.@def();
        if (${def} === None) return;
        let [@callee] = ${def};
        if (@callee.index === @expected.index && @callee.krate === @expected.krate) {`),
        ...before(a.value,"            "),code(`            let @value: @rvalue<$@life> = { tag: "@variant", data: new EnumPair(@unary.@op, @arg.@node.clone()) };
            let @action: @actions<$@life> = { tag: @actions.@assign, data: Box.new(new Pair(@destination, @value)) };
            let @stmt = @statement.new(@term.@source, @action);`),
        ...before(a.jumpValue,"            "),code(`            let @jumpValue: @choices<$@life> = { tag: @choices.@jump, @to: @next, @hints: ThinVec.new() };
            @block.@items.push(@stmt);
            @block.@header.@kind = @jumpValue;
        }
    }
}`)].join("\n");
    });
}
