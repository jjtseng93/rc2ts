// Match a borrowed input and return a typed result directly from each arm.
// Numeric conversion is evaluated exactly once and only for the matched tag.
import {ensure} from "./body-inputs";
import {readField} from "./input-operations";
import {parameters} from "./input-shapes";
import {outside,parts,type Row} from "./item-syntax";
import {variantTags} from "./lint-handler";
import {equal,ty} from "./receiver-types";
import {indent} from "./record-code";
import {pathAt,typeName} from "./record-fields";
import {matchRows,shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import {bind,methodStatements,scope,type Context} from "./trait-control";
import {borrowedMatch} from "./trait-match";

export function integerTags(ctx:import("./record-index").RecordIndex,ast:import("./record-index").RecordScope,
                            literal:string,variant:string,integer:string,get:string){
  const alias=typeName(literal),suffix=typeName(integer),tag=alias+"."+typeName(variant);
  const text=[variantTags(ast,alias),variantTags(ast,suffix),
    "export type Input = { readonly tag: "+tag+"; readonly int: { "+get+"(): bigint }; readonly suffix: "+suffix+" }",
    "    | { readonly tag: Exclude<"+alias+", "+tag+">; readonly int: null; readonly suffix: null };",""].join("\n");
  return ctx.provide(ast,alias+"-"+suffix,text);
}

function checkedInteger(ctx:Context,body:Row,out:Row,finish:(expr:Row,body:Row)=>void){
  const open=body.indexOf("{"),and=outside(body.slice(0,open),"&&");
  if(and===open)return;
  const pattern=shape(body.slice(and+1,open),"let @enum::@tag(@n, @suffix::@variant) = @lit.@field");
  if(!pattern||body.slice(0,6).join(" ")!=="if let Some ( "+pattern.lit+" )"||body[6]!=="=")return;
  const {v,locals}=ctx,owner=v.ctx.scope;
  ctx.builtin("Some");
  const input=ctx.value(body.slice(7,and)),[item]=input.type.args;
  ensure(!input.type.binding&&input.type.name==="Option"&&item?.borrow==="shared"&&item.binding,"expected optional borrow");
  const field=readField(owner,item,pattern.field,parameters([])),kind=field.actual.binding;
  const capture=owner.variant([pattern.enum,pattern.tag]),unit=owner.variant([pattern.suffix,pattern.variant]);
  ensure(kind&&capture&&unit&&kind.owner===capture.owner&&kind.name===capture.name&&kind.owner.local&&
    capture.owner===unit.owner&&!locals.has(pattern.enum)&&!locals.has(pattern.suffix),"unverified literal pattern");
  const ast=kind.owner;
  const variants=(name:string)=>{
    const d=ast.source().items.get(name);
    ensure(d&&d.row[d.start]==="enum"&&d.row[d.start+2]==="{","expected a plain enum");
    return parts(d.row.slice(d.start+3,-1));
  };
  const payload=variants(capture.name).find(v=>v[0]===capture.variant);
  const pair=payload&&shape(payload,"@name(@int,@suffix)");
  ensure(pair&&pair.suffix===unit.name&&ast.find([pair.suffix])?.owner===ast&&
    variants(unit.name).some(r=>r.length===1&&r[0]===unit.variant),"expected integer payload with unit suffix");
  const end=groupEnd(body,open),branch=body.slice(open+1,end-1);
  const yes=branch.indexOf("{"),middle=groupEnd(branch,yes);
  const test=shape(branch.slice(0,yes),"if let Ok(@value) = @target::try_from(@n.@get())");
  ensure(test&&test.n===pattern.n&&/^[ui](8|16|32)$/.test(test.target)&&owner.primitive(test.target)&&
    !locals.has(test.target)&&!locals.has("Number")&&branch[middle]==="else"&&branch[middle+1]==="{"&&
    groupEnd(branch,middle+1)===branch.length,"unverified checked integer conversion");
  ensure([branch.slice(yes+1,middle-1),branch.slice(middle+2,-1)].every(tokens=>
    tokens.at(-1)===";"&&tokens.slice(tokens.lastIndexOf(";",tokens.length-2)+1)[0]==="return"),
    "checked conversion branches must return");
  ctx.builtin("Ok");
  ensure(owner.prelude("TryFrom"),"expected TryFrom");
  const packed=ast.find([pair.int]);
  ensure(packed?.kind==="struct"&&packed.owner.local&&packed.owner.source().implementations.some(impl=>{
    const row=impl.row.slice(impl.start);
    if(row.slice(0,3).join(" ")!=="impl "+packed.name+" {")return false;
    return row.some((word,i)=>word==="pub"&&row.slice(i,i+9).join(" ")==="pub fn "+test.get+" ( self ) -> u128 {");
  }),"unknown integer accessor");
  const names=[capture,unit],tags=[pattern.enum,pattern.suffix];
  const spec=integerTags(v.ctx,ast,capture.name,capture.variant,unit.name,test.get);
  for(const [i,name] of tags.entries()){
    const id=typeName(name),b=owner.find([name]);
    ensure(b&&b.name===names[i].name&&b.owner===ast&&!v.imports.has(id),"ambiguous literal enum");
    v.imports.set(id,{id:b.name,spec,owner:ast,value:true});
  }
  v.inputs.requirements(item.binding,["readonly "+pattern.field+": import("+JSON.stringify(spec)+").Input;"]);
  v.host.add(test.target);
  const lit=typeName(pattern.lit),local=typeName(test.value),path=lit+"."+pattern.field;
  ensure(!locals.has(lit)&&!locals.has(test.n)&&!locals.has(local)&&lit!==local&&lit!==test.n&&
    ![lit,local,test.n].some(n=>tags.includes(n)||n===test.target||n==="Number"),"shadowed literal binding");
  const inner=scope(ctx,()=>{
    bind(ctx,lit,item);
    const result:Row=[],fallback:Row=[];
    scope(ctx,()=>{
      bind(ctx,local,ty(test.target),"Number("+local+".value)");
      finish(branch.slice(yes+1,middle-1),result);
    });
    scope(ctx,()=>finish(branch.slice(middle+2,-1),fallback));
    return "const "+local+" = "+test.target+".try_from("+path+".int."+test.get+"());\n"+
      "if ("+local+".ok) {\n"+indent(result.join("\n"))+"\n} else {\n"+indent(fallback.join("\n"))+"\n}";
  });
  out.push("const "+lit+" = "+input.text+";",
    "if ("+lit+" !== null && "+path+".tag === "+pattern.enum+"."+pattern.tag+" && "+
    path+".suffix === "+pattern.suffix+"."+pattern.variant+") {\n"+indent(inner)+"\n}");
  return end;
}

export function tailMatch(ctx:Context,row:Row,lines:Row,tail:(r:Row)=>string){
  const prior=ctx.condition;
  ctx.condition=(r,out)=>checkedInteger(ctx,r,out,finish);
  function finish(expr:Row,body:Row){
    const start=methodStatements(ctx,expr,body);
    let r=expr.slice(start);
    if(r[0]==="return"&&r.at(-1)===";")r=r.slice(1,-1);
    if(r[0]!=="match"){body.push("return "+tail(r)+";");return;}
    const open=r.indexOf("{"),arms=matchRows(r,open),value=ctx.value(r.slice(1,open)),t=value.type;
    ensure(arms?.length&&t.name==="Option"&&!t.binding&&!t.borrow&&t.args[0].binding?.symbolType,
      "expected a match on an optional symbol");
    const seen=new Set<string>(),cases:Row=[];
    ctx.builtin("Some");
    for(const {pattern,expr} of arms){
      const last=cases.length===arms.length-1;
      let label="default";
      if(!last){
        ensure(pattern[0]==="Some"&&pattern[1]==="("&&groupEnd(pattern,1)===pattern.length,"expected Some");
        const constant=pattern.slice(2,-1),p=pathAt(constant),symbol=ctx.v.ctx.scope.find(p.path)?.symbolValue;
        ensure(symbol!==undefined&&p.end===constant.length&&!seen.has(symbol),"invalid symbol arm");
        seen.add(symbol);
        const key=ctx.value(constant);
        ensure(equal(key.type,t.args[0]),"mismatched symbol");
        label="case "+key.text;
      }else ensure(pattern.length===1&&pattern[0]==="_","expected final wildcard");
      const result:Row=[];
      scope(ctx,()=>finish(expr,result));
      cases.push(label+": "+(result.length===1?result[0]:"{\n"+indent(result.join("\n"))+"\n}"));
    }
    body.push("switch ("+value.text+") {\n"+indent(cases.join("\n"))+"\n}");
  }
  try{borrowedMatch(ctx,row,"",lines,finish);}
  finally{ctx.condition=prior;}
}
