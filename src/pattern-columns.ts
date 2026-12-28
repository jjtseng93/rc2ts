import {sections} from "./expansion-bridge";
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {sameImports} from "./use-groups";
import {requireShape} from "./record-repetitions";
import {columnInputs,validationInputs} from "./pattern-inputs";
import {columnMethods,translateRules,validation} from "./pattern-methods";

const q=JSON.stringify;
function emit(input:Row,get:()=>RecordIndex){
  const {imports,header,items,footer}=sections(input);
  if(sameImports(imports,`use crate::constructor::{Constructor,SplitConstructorSet};
      use crate::pat::{DeconstructedPat,PatOrWild};use crate::{MatchArm,PatCx};`)){
    ensure(items.length===2,"pattern column items");
    const [record,impl]=items;
    requireShape(record.body,`#[derive(Debug)] pub struct PatternColumn<'p,Cx:PatCx>{
      patterns:Vec<&'p DeconstructedPat<Cx>>,}`,{});
    requireShape(impl.body.slice(0,impl.body.indexOf("{")),`impl<'p,Cx:PatCx> PatternColumn<'p,Cx>`,{});
    const start=input.indexOf("{",input.indexOf("impl"));
    const body=sections(input.slice(start+1,input.lastIndexOf("}")));
    ensure(!body.imports.length,"local imports in a pattern column");
    const methods=translateRules(body.items,columnMethods);
    const ctx=get();
    for(const name of ["Option","Result","Vec","Some","Ok"])ensure(ctx.scope.prelude(name),"shadowed "+name);
    const types=columnInputs(ctx);
    return [...header,`import { Constructor, SplitConstructorSet, DeconstructedPat, PatOrWild, MatchArm, PatCx, Vec, Result, Ok, Err, Option, None, range, unwrap_or } from ${q(types)};`,"",
      ...record.docs,"export class PatternColumn<Cx extends PatCx<Cx>> {",
      ...record.comments.map(n=>"    "+n),
      "    private constructor(private patterns: Vec<DeconstructedPat<Cx>>) {}","",
      ...impl.docs,methods,...body.footer,"}",...footer,""].join("\n");
  }
  if(sameImports(imports,`use crate::constructor::Constructor::*;use crate::pat_column::PatternColumn;
    use crate::{MatchArm,PatCx};`)){
    const code=translateRules(items,validation);
    const ctx=get();
    for(const name of ["None","Some","Err","Ok","Result"])ensure(ctx.scope.prelude(name),"shadowed "+name);
    const {types,column}=validationInputs(ctx);
    return [...header,`import { Wildcard, Opaque, DerefPattern, MatchArm, PatCx, Result, OkUnit as Ok, Err, None, Some, Pat } from ${q(types)};`,
      `import { PatternColumn } from ${q(column)};`,"",code,...footer,""].join("\n");
  }
}

export function patternColumns(input:Row,get:()=>RecordIndex,strict=false){
  if(!input.includes("PatCx")||!input.includes("PatternColumn"))return;
  try {return emit(input,get);}
  catch(e){if(strict||!(e instanceof SyntaxError))throw e;}
}
