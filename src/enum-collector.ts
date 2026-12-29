// Derived default state populated by a match, then drained into an
// outer enum. Use the consumer's original variant table for every push.
import {defaults,levels} from "./constructor-records";
import {implementationItems} from "./associated-impl-syntax";
import {binding} from "./flow-bindings";
import {sameBinding} from "./input-shapes";
import type {Row} from "./item-syntax";
import {pairedSpan} from "./recursive-choices";
import {payloadCases} from "./payload-inputs";
import {constructorTable} from "./payload-matches";
import {ProjectionImports} from "./projection-imports";
import {implementations} from "./receiver-inputs";
import {decl,members} from "./receiver-types";
import {recordFields,typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {matchRows,requireShape,shape,type Capture} from "./record-repetitions";
import {groupEnd} from "./rust";
import {thinVector} from "./trait-constants";
import {requireOp as check} from "./visitor-index-ops";
import {substitute} from "./visitor-walker";

function state(tokens:Row){
  if(!tokens.includes("match")||!tokens.includes("push")||!tokens.includes("ThinVec")||!tokens.includes("Default"))return;
  const plan=implementationItems(tokens,["struct","impl"]);
  if(!plan||plan.items.length!==2)return;
  const [data,impl]=plan.items;
  const {d}=data,{row,start}=d;
  if(data.kind!=="struct"||impl.kind!=="impl"||d.vis!=="crate"||d.attrs.length!==1||d.attrs[0].join("")!=="derive(Default)"||
    row[start+2]!=="{"||impl.d.attrs.length||impl.d.vis||impl.d.start||impl.d.row[1]!==row[start+1]||impl.d.row[2]!=="{")return;
  const [add,finish,...extra]=[...members(impl.d.row,2)];
  if(extra.length||!add||!finish||[add,finish].some(m=>m.attrs.length||m.vis!=="crate"||m.row[m.start]!=="fn"))return;
  const a:Capture=Object.create(null);
  a.name=typeName(row[start+1]);
  const done=finish.row.slice(finish.start),open=done.indexOf("{");
  if(!shape(done.slice(0,open),"fn @finish(self,@out:&mut Vec<@outer>)",a))return;
  const enter=add.row.slice(add.start),at=enter.indexOf("{");
  const before=(offset:number)=>plan.notes(impl.at+3+add.start+offset+1);
  const final=(offset:number)=>plan.notes(impl.at+3+add.row.length+finish.start+offset+1);
  return {a,plan,data,row:row.slice(start+3,-1),before,final,enter,at,exit:done.slice(open+1,-1)};
}
type State=NonNullable<ReturnType<typeof state>>;
function outputEnum(ctx:RecordIndex,a:Capture){
  const {scope}=ctx,outer=binding(scope,a.outer,"enum"),kind=binding(scope,a.kind,"enum");
  const parsed=payloadCases(outer).get(a.wrap);
  check(parsed?.tuple?.length===1&&parsed.tuple[0].join("")===a.kind&&sameBinding(outer.owner.find([a.kind]),kind),"output wrapper");
  check(scope.prelude("Default")&&!scope.macro(["Default"])&&scope.prelude("Vec")&&thinVector(scope.find(["ThinVec"])),"derived state storage");
  const code=(text:string)=>substitute(text,a);
  return {kind,cases:payloadCases(kind),
    input:code("export type @outer = { tag: "+parsed.tag+", payload: @kind };"),
    value:code("const @outer = { @wrap: (payload: @kind) => ({ tag: "+parsed.tag+", payload } as const) };")};
}

function signature(entry:RecordBinding,span:RecordBinding,a:Capture){
  const ops=[...implementations(entry)].filter(i=>!i.trait.length)
    .flatMap(i=>[...members(i.row,i.open)]).filter(d=>d.row[d.start+1]===a.op);
  check(ops.length===1&&ops[0].vis==="pub"&&decl(entry).attrs.some(attr=>attr[0]==="derive"&&attr.includes("Clone"))&&
    entry.owner.prelude("Fn")&&entry.owner.prelude("Copy")&&sameBinding(entry.owner.find([a.spanType]),span),"clone and mutation signature");
  const d=ops[0];
  requireShape(d.row.slice(d.start,d.row.indexOf("{",d.start)),"fn @op(&mut self,@fn:impl Copy+Fn(@spanType)->@spanType)",a);
}

function grouped(m:State,get:()=>RecordIndex){
  const {plan,a,row,data,enter,at,exit,before,final}=m;
  if(!shape(enter.slice(0,at),`fn @add(&mut self,@span:@spanType,@lower:impl Copy+Fn(@spanType)->@spanType,@arg:&@input,)`,a)||
    !shape(enter.slice(at+1,at+3),"match @arg",a))return;
  const arms=matchRows(enter.slice(at+1,-1),2,true);
  check(arms?.length,"grouped state match");
  const ctx=get(),{scope}=ctx,code=(s:string)=>substitute(s,a),uses=new ProjectionImports(ctx,scope);
  const input=binding(scope,a.input,"enum"),span=binding(scope,a.spanType,"struct");
  check(scope.prelude("Fn")&&scope.prelude("Copy")&&scope.primitive("bool"),"borrowed callback");
  const notes=plan.notes(data.at+1);
  const fields=recordFields(row),state:Row=[],vectors=new Set<string>(),flags=new Set<string>();
  for(const f of fields.values()){
    check(!f.vis&&!f.initial,"state visibility");
    const notes=plan.notes(data.at+data.d.row.indexOf(f.name)+1);
    state.push(...notes.map(t=>"    "+t));
    if(f.type.join("")==="bool"){
      flags.add(f.name);
      state.push("    "+f.name+" = false;");
    }else{
      requireShape(f.type,"ThinVec<(@entry,@spanType)>",a);
      vectors.add(f.name);
      state.push("    "+f.name+code(" = new ThinVec<[@entry, @spanType]>();"));
    }
  }
  check(vectors.size&&flags.size,"tuple and flag state");
  const entry=binding(scope,a.entry,"enum"),remaining=payloadCases(input),variants:Row=[],actions:Row=[];
  const assigned=new Set<string>();
  for(const arm of arms){
    const name=arm.pattern[2],v=remaining.get(name),vars:Capture={...a,choice:name};
    check(v&&!v.fields,"unknown or repeated input variant");
    remaining.delete(name);
    const line=(s:string)=>substitute(s,vars);
    actions.push('            case "'+name+'": {');
    if(v.tuple){
      check(v.tuple.length===1&&v.tuple[0].join("")===a.entry&&sameBinding(input.owner.find([a.entry]),entry),"variant payload type");
      requireShape(arm.pattern,"@input::@choice(@local)",vars);
      requireShape(arm.expr,`let mut @local=@local.clone();@local.@op(@lower);self.@field.push((@local,@span));`,vars);
      check(vectors.has(vars.field)&&(!a.op||a.op===vars.op),"tuple destination");
      a.op=vars.op;
      variants.push(line('{ tag: "@choice", data: @entry }'));
      actions.push(line(`                let @local = @arg.data.clone();
                @local.@op(@lower);
                this.@field.push([@local, @span]);`));
    }else{
      requireShape(arm.pattern,"@input::@choice",vars);
      requireShape(arm.expr,"self.@field=true;",vars);
      check(flags.has(vars.field),"flag destination");
      variants.push(line('{ tag: "@choice", data: undefined }'));
      actions.push(line("                this.@field = true;"));
    }
    assigned.add(vars.field);
    actions.push("                break;","            }");
  }
  check(!remaining.size&&assigned.size===fields.size,"exhaustive collection");
  signature(entry,span,a);
  const output:Row=[],taken=new Set<string>();
  let result:ReturnType<typeof outputEnum>|undefined;
  for(let i=0;i<exit.length;){
    const open=exit.indexOf("{",i);
    check(open>=i,"expected conditional move");
    const end=groupEnd(exit,open);
    const vector=exit[i+1]==="!",vars:Capture={...a};
    requireShape(exit.slice(i,end),vector?
      "if !self.@field.is_empty(){@out.push(@outer::@wrap(@kind::@value(self.@field)));}":
      "if self.@field{@out.push(@outer::@wrap(@kind::@value));}",vars);
    a.kind=vars.kind;a.wrap=vars.wrap;
    result??=outputEnum(ctx,a);
    const v=result.cases.get(vars.value);
    check(v&&!v.fields&&!taken.has(vars.field),"unknown output or repeated move");
    taken.add(vars.field);
    if(vector){
      check(vectors.has(vars.field)&&v.tuple?.length===1&&thinVector(result.kind.owner.find(["ThinVec"]))&&
        sameBinding(result.kind.owner.find([a.entry]),entry)&&sameBinding(result.kind.owner.find([a.spanType]),span),"vector variant");
      requireShape(v.tuple[0],"ThinVec<(@entry,@spanType)>",a);
    }else check(flags.has(vars.field)&&!v.tuple,"unit variant");
    output.push(substitute(vector?"        if (!this.@field.is_empty()) {":"        if (this.@field) {",vars),
      substitute("            @out.push(@outer.@wrap(@kind.@value"+(vector?"(this.@field)":"")+"));",vars),"        }");
    i=end;
  }
  check(result&&taken.size===fields.size,"unconsumed state");
  const expected=new Set([a.input,a.entry,a.outer,a.kind,a.spanType,"ThinVec"]);
  check(plan.groups.flat().every(u=>!u.glob&&!u.selfImport&&expected.delete(u.local))&&!expected.size,"collector imports");
  const spec=constructorTable(ctx,result.kind),valueType=ctx.typeImport(scope,uses.route(a.spanType),true),
    itemType=ctx.typeImport(scope,uses.route(a.entry),true);
  const header=code("import { @kind } from ")+JSON.stringify(spec)+";";
  const position=pairedSpan(ctx,entry,span);
  const inputFile=ctx.inputs(scope,[
    header,
    ...(position?[
      code("import type { @entry } from ")+JSON.stringify(itemType)+";",
      code("export type { @entry };"),
      code("export type @spanType = ")+position+";",
    ]:[
      code("import type { @spanType } from ")+JSON.stringify(valueType)+";",
      code("export type { @spanType };"),
      code("export type @entry = import(")+JSON.stringify(itemType)+code(`).@entry & {
    clone(): @entry;
    @op(@lower: (s: @spanType) => @spanType): void;
};`),
    ]),
    code("export type @input = ")+variants.join(" | ")+";",result.input,""
  ].join("\n"));
  return [
    code("import { @input, @entry, @outer, @spanType } from ")+JSON.stringify(inputFile)+";",
    header,'import { ThinVec, Vec } from "@rc2ts/collections";',"",
    result.value,"",...notes,code("export class @name {"),...state,"",
    ...before(enter.length),code(`    @add(
        @span: @spanType,
        @lower: (s: @spanType) => @spanType,
        @arg: @input,
    ) {
        switch (@arg.tag) {`),
    ...actions,"        }","    }","",...final(Infinity),
    code("    @finish(@out: Vec<@outer>) {"),...output,"    }","}",""
  ].join("\n");
}

export function enumCollector(tokens:Row,get:()=>RecordIndex){
  const m=state(tokens);
  if(m)return grouped(m,get)??mapped(m,get);
}
// A single vector can instead collect the result of a data enum match.
// Keep the typed identity record constructor, the checked payload layouts
// and the original declaration's ordinal order separate from match order.
function mapped(m:State,get:()=>RecordIndex){
  const {plan,a,row,data,enter,at,exit,before,final}=m;
  if(!shape(row,"@state:ThinVec<@kind>,",a)||
    !shape(enter.slice(0,at),"fn @add(&mut self,@span:@spanType,@arg:&@input)",a)||
    !shape(exit,"for @local in self.@state{@out.push(@outer::@wrap(@local))}",a)||
    !shape(enter.slice(at+1,at+7),"let @attr=match *@arg",a))return;
  const end=groupEnd(enter,at+7);
  requireShape(enter.slice(end,-1),";self.@state.push(@attr);",a);
  const arms=matchRows(enter.slice(at+4,end),3);
  check(arms?.length,"value arms");
  const ctx=get(),{scope}=ctx,input=binding(scope,a.input,"enum"),span=binding(scope,a.spanType,"struct");
  const result=outputEnum(ctx,a),kind=result.kind.owner,remaining=payloadCases(input);
  const code=(s:string)=>substitute(s,a);
  check(sameBinding(kind.find([a.spanType]),span)&&["Some","None","Box","Default"].every(n=>scope.prelude(n)),
    "enum payload or prelude");
  const lines:Row=[],inputs:Row=[],seen=new Set<string>();
  const remember=(name:string,vars:Capture)=>{
    check(!seen.has(name),"conflicting constructor role "+name);
    seen.add(name);
    for(const key of Object.keys(vars)){
      if(!["case","value","param"].includes(key))a[key]=vars[key];
    }
  };
  const notes=plan.notes(data.at+1);
  for(const arm of arms){
    const choice=arm.pattern[2],v=remaining.get(choice),op=arm.expr,value=op[2];
    const out=result.cases.get(value),vars:Capture={...a,case:choice,value};
    check(v&&!v.fields&&out,"enum arm");
    remaining.delete(choice);
    const line=(s:string)=>substitute(s,vars);
    requireShape(arm.pattern,v.tuple?"@input::@case(@param)":"@input::@case",vars);
    requireShape(op.slice(0,3),"@kind::@value",vars);
    const dot=line("@kind.@value");
    let expr="";
    if(v.tuple){
      check(v.tuple.length===1&&v.tuple[0].join("")==="Symbol"&&input.owner.find(["Symbol"])?.symbolType&&
        out.tuple?.length===1&&sameBinding(input.owner.find(["Symbol"]),kind.find(["Symbol"])!)&&
        out.tuple[0].join("")==="Symbol","copied symbol");
      requireShape(op.slice(3),"(@param)",vars);
      expr=line("{ let @param = @arg.data; return @kind.@value(@param); }");
    }else if(op.length===3){
      check(!out.fields&&!out.tuple,"unit output");
      expr="return "+dot+";";
    }else if(op[3]==="("){
      const tuple=out.tuple;
      check(tuple,"tuple output");
      if(shape(op.slice(3),"(@span)",{...vars})){
        check(tuple.length===1&&tuple[0].join("")===a.spanType,"span payload");
        expr="return "+dot+code("(@span);");
      }else if(op[4]==="Box"){
        requireShape(op.slice(3),`(Box::new({
          let mut @temp=@doc::default();@temp.@hidden=Some(@span);@temp
        }))`,vars);
        check(tuple.length===1&&kind.prelude("Box")&&sameBinding(kind.find([vars.doc]),binding(scope,vars.doc,"struct")),"boxed record");
        requireShape(tuple[0],"Box<@doc>",vars);
        remember("boxed",vars);
        a.boxOp=value;
        expr=code(`{
                    let @temp = @doc.default();
                    @temp.@hidden = Some(@span);
                    return @kind.@boxOp(Box.new(@temp));
                }`);
      }else{
        const single=tuple.length===1;
        check(single||tuple.length===2&&tuple[1].join("")===a.spanType,"constructor arity");
        requireShape(op.slice(3),single?"(@flags::@flag)":"(@modes::@mode,@span)",vars);
        const type=single?vars.flags:vars.modes,member=single?vars.flag:vars.mode;
        const t=binding(scope,type,"enum"),entry=payloadCases(t).get(member);
        check(sameBinding(kind.find([type]),t)&&tuple[0].join("")===type&&entry&&!entry.tuple&&!entry.fields,"enum parameter");
        remember(single?"unit":"pair",vars);
        a[single?"flagOp":"modeOp"]=value;
        expr="return "+dot+"("+type+"."+member+(single?"":", "+a.span)+");";
      }
    }else{
      const number=op[op.indexOf("NonZero")+4],literal=number?.replaceAll("_","");
      check(out.fields?.size===2&&/^\d+$/.test(literal)&&Number(literal)<=0xffff_ffff,"nonzero parameter");
      requireShape(op.slice(3),`{
        @storage:@record{
          @feature:@symbols::@sym,
          @promotable:false,
          @level:@levelType::@unstable{
            @reason:@reasonType::@none,
            @implied:None,
            @issue:NonZero::new(${number}),
            @old:None,
            @internal:false,
          },
        },@span,
      }`,vars);
      const symbol=scope.find([vars.symbols,vars.sym])?.symbolValue;
      check(symbol!==undefined&&out.fields.get(a.span)?.type.join("")===a.spanType&&out.fields.get(vars.storage)?.type.join("")===vars.record&&
        sameBinding(kind.find([vars.record]),binding(scope,vars.record,"struct")),"nested record constructor");
      remember("record",vars);
      a.recordOp=value;
      expr=code(`return @kind.@recordOp({
                    @storage: @record({
                        @feature: `)+JSON.stringify(symbol)+code(`,
                        @promotable: false,
                        @level: {
                            tag: @levelType.@unstable,
                            @reason: { tag: @reasonType.@none },
                            @implied: None,
                            @issue: NonZero.new(`)+String(Number(literal))+code(`),
                            @old: None,
                            @internal: false,
                        },
                    }),
                    @span,
                });`);
    }
    inputs.push('{ tag: "'+choice+'", data: '+(v.tuple?"string":"undefined")+' }');
    lines.push(...before(enter.indexOf(choice)+1).map(s=>"                "+s),
      '                case "'+choice+'": '+expr);
  }
  check(!remaining.size&&seen.size===4,"exhaustive record collection");
  const names=[a.outer,a.kind,a.flags,a.doc,a.modes,a.record,a.levelType,a.reasonType];
  const imports=new Set([...names,"NonZero",a.input,a.spanType,a.symbols,"ThinVec"]);
  check(plan.groups.flat().every(u=>!u.glob&&!u.selfImport&&imports.delete(u.local))&&!imports.size,"constructor imports");
  const spec=constructorTable(ctx,result.kind),docs=defaults(ctx,a),stability=levels(ctx,a);
  const spanPath=ctx.typeImport(scope,new ProjectionImports(ctx,scope).route(a.spanType),true);
  const inputFile=ctx.inputs(scope,[
    code("export type { @spanType } from ")+JSON.stringify(spanPath)+";",
    code("export type @input = ")+inputs.join(" | ")+";",""
  ].join("\n"));
  // The full constructor table uses opaque Rust names. Expose overloads
  // for the verified projections only, without replacing its factories.
  ctx.provide(scope,"imports",[
    'import { '+a.kind+' as Root } from "'+spec+'";',
    code("import { @doc, @modes, @flags } from ")+JSON.stringify(docs)+";",
    code("import type { @record as Fields } from ")+JSON.stringify(stability)+";",
    code("export { @levelType, @reasonType } from ")+JSON.stringify(stability)+";",
    code("import type { @spanType } from ")+JSON.stringify(inputFile)+";",
    'import { record } from "@rc2ts/compat";',
    code("export { @doc, @modes, @flags };"),
    code("export const @record = record<Fields>;"),
    code("export type @kind = Root;"),result.input,
    code(`export const @kind = Root as typeof Root & {
    @modeOp(value: typeof @modes.@mode, @span: @spanType): ReturnType<typeof Root.@modeOp>;
    @flagOp(value: @flags): ReturnType<typeof Root.@flagOp>;
    @boxOp(value: @doc): ReturnType<typeof Root.@boxOp>;
    @recordOp(value: { @storage: Fields, @span: @spanType }): ReturnType<typeof Root.@recordOp>;
};`),""
  ].join("\n"));
  return [
    'import { NonZero, Box, Some, None } from "@rc2ts/compat";',
    code("import { @input, @spanType } from ")+JSON.stringify(inputFile)+";",
    "import { "+names.join(", ")+" } from "+JSON.stringify(ctx.relative(scope,"imports"))+";",
    'import { ThinVec, Vec } from "@rc2ts/collections";',"",
    result.value,"",...notes,code(`export class @name {
    @state = new ThinVec<@kind>();
    @add(@span: @spanType, @arg: @input) {
        const @attr: @kind = (() => {
            switch (@arg.tag) {`),
    ...lines,...before(end).map(t=>"                "+t),code(`            }
        })();
        this.@state.push(@attr);
    }

    @finish(@out: Vec<@outer>) {
        for (let @local of this.@state.iter()) {
            @out.push(@outer.@wrap(@local));
        }
    }
}`),...final(Infinity),""
  ].join("\n");
}
