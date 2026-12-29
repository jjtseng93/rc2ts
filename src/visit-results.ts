// Combine a unit specialization with two residual-carrying implementations.
// ControlFlow uses undefined for Continue. Every actual residual must be
// non-nullish, including 0 and false. The Result representation is tagged.
import {implementationItems} from "./associated-impl-syntax";
import {attributeComment} from "./item-attributes";
import type {Row} from "./item-syntax";
import {expressionTranscribers} from "./macro-transcribers";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {rustTokens} from "./rust";
import {need} from "./traversal-model";
import {unitVisitor} from "./type-visitation";
import {substitute} from "./visitor-walker";

function resultImpl(r:Row){
  const flow=shape(r,`impl<@t> VisitorResult for ControlFlow<@t> {
    type Residual=@t;
    fn output()->Self{ControlFlow::Continue(())}
    fn from_residual(@r:Self::Residual)->Self{ControlFlow::Break(@r)}
    fn from_branch(@b:Self)->Self{@b}
    fn branch(self)->Self{self}
  }`);
  if(flow)return substitute(`export function VisitorResultForControlFlow<@t extends {}|null>(): VisitorResult<ControlFlow<@t>, @t> {
    type Self = ControlFlow<@t>;
    type SelfResidual = @t;
    return new class {
        output(): Self { return ControlFlow.Continue() }
        from_residual(@r: SelfResidual): Self { return ControlFlow.Break(@r) }
        from_branch(@b: Self): Self { return @b }
        branch(self: Self): Self { return self }
    }
}`,flow);
  const result=shape(r,`impl<@e> VisitorResult for Result<(),@e> {
    type Residual=@e;
    fn output()->Self{Ok(())}
    fn from_residual(@r:Self::Residual)->Self{Err(@r)}
    fn from_branch(@b:ControlFlow<Self::Residual>)->Self{
      match @b{ControlFlow::Continue(())=>Ok(()),ControlFlow::Break(@v)=>Err(@v),}
    }
    fn branch(self)->ControlFlow<Self::Residual>{
      match self{Ok(())=>ControlFlow::Continue(()),Err(@err)=>ControlFlow::Break(@err),}
    }
  }`);
  need(result&&!["Ok","Err","undefined"].includes(result.b)&&result.r!=="Err","residual conversion");
  // The tagged union omits error on Ok. Verify the Err field before
  // reading it through a generic callback so Bun can refine the object.
  return substitute(`export function VisitorResultForResult<@e extends {}>(): VisitorResult<Result<void, @e>, @e> {
    type Self = Result<void, @e>;
    type SelfResidual = @e;
    return new class {
        output(): Self { return Ok(undefined) }
        from_residual(@r: SelfResidual): Self { return Err(@r) }
        from_branch(@b: ControlFlow<SelfResidual>): Self {
            return @b === undefined ? Ok(undefined) : Err(@b)
        }
        branch(self: Self): ControlFlow<SelfResidual> {
            if (self.ok) return ControlFlow.Continue()
            if (!("error" in self)) throw TypeError("invalid Err")
            return ControlFlow.Break(self.error)
        }
    }
}`,result);
}

export function visitResults(source:string,tokens:Row,get?:()=>RecordIndex){
  if(!get||!tokens.includes("VisitorResult")||!tokens.includes("from_residual")||!tokens.includes("macro_rules"))return;
  const plan=implementationItems(tokens,["trait","impl","macro_rules"]);
  if(!plan)return;
  const {items:[trait,unit,...rest],notes}=plan;
  if(trait.kind!=="trait"||unit?.kind!=="impl")return;
  const scope=get().scope,base=unitVisitor(scope);
  const expected=rustTokens(base.rust),active=tokens.filter(x=>!x.startsWith("//"));
  need(expected.length===unit.at+unit.d.row.length&&expected.every((x,i)=>active[i]===x)&&
    ["Result","Ok","Err"].every(n=>scope.prelude(n)),"unit visitor source");
  const out=[
    'import { ControlFlow, expr, ident, extra, Result, Ok, Err } from "@rc2ts/compat";',
    "",...notes(expected.length),base.ts.slice(base.ts.indexOf("export interface")).trimEnd(),""
  ];
  const ids=new Set(["Unit","VisitorResult","ControlFlow","Result","Ok","Err","extra","ident","expr"]);
  while(rest[0]?.kind==="impl"){
    const {at,d}=rest.shift()!,ts=resultImpl(d.row),id=ts.split("<")[0].split(" ").at(-1)!;
    need(!ids.has(id),"unique result implementation");ids.add(id);
    out.push(...notes(at+d.row.length),ts,"");
  }
  need(rest.length>0,"exported rule");
  const rules=expressionTranscribers(source,rest.map(e=>e.d.row));
  for(let i=0;i<rest.length;i++){
    const {at,d}=rest[i],{key,code}=rules[i];
    need(!ids.has(key),"exported rule name");ids.add(key);
    out.push(...notes(at+d.row.length),attributeComment(["#","[",...d.attrs[0],"]"]),code,"");
  }
  return [...out,...notes(Infinity)].join("\n").trimEnd()+"\n";
}
