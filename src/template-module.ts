import {inside,print,read,type Captures} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {signature,variantTags} from "./lint-handler";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {constantRecord} from "./trait-record";
import {recordMacro} from "./template-rules";
import {need} from "./traversal-model";

function quote(row:Row){
  const v=stringToken(row[0]);
  need(row.length===1&&v!==undefined,"expected template text");
  return JSON.stringify(v);
}

// Preserve interpolation order and repeated calls to Display. Plain text
// in the original format string cannot introduce JS interpolation.
function format(row:Row,a:Captures,keys:Row){
  const source=stringToken(row[0]);
  need(source!==undefined&&row.length===1,"expected attribute format");
  const ids=keys.map(k=>a[k][0]);
  let text="";
  for(let i=0;i<source.length;){
    const c=source[i++];
    if((c==="{"||c==="}")&&source[i]===c){text+=c;i++;continue;}
    if(c==="{"){
      const end=source.indexOf("}",i),key=source.slice(i,end);
      need(end>i&&ids.includes(key),"unknown format argument");
      text+="${"+key+"}";
      i=end+1;
    }else{
      need(c!=="}","missing opening brace");
      text+=c==="\r"?"\\r":["`","\\","$"].includes(c)?"\\"+c:c;
    }
  }
  return "`"+text+"`";
}

export function templateModule(input:Row,index:()=>RecordIndex,debug:boolean){
  if(!["ParsedDescription","Safety","macro_rules","name_value_str","one_of","macro_export"].every(k=>input.includes(k)))return;
  const ctx=index(),scope=ctx.scope;
  const a=read(input.filter(t=>!t.startsWith("//")),`
    use rustc_ast::ast::Safety;use rustc_span::Symbol;use crate::ParsedDescription;
    #[derive(Clone,Copy,Default)]
    pub struct @record {
      pub word:bool,pub list:Option<&'static [&'static str]>,pub one_of:&'static [Symbol],
      pub name_value_str:Option<&'static [&'static str]>,pub docs:Option<&'static str>,
    }
    impl @record {
      pub fn @method(&self,@description:ParsedDescription,@safety:Safety,@name:impl std::fmt::Display,)->Vec<String>{
        let @macroCall=match @description{ParsedDescription::Macro=>@@mark,ParsedDescription::Attribute=>@@attr,};
        let mut @out=vec![];
        let (@start,@end)=match @safety{Safety::Unsafe(_)=>(@@prefix,@@suffix),_=>(@@before,@@after),};
        if self.word{
          debug_assert!(@macroCall.is_empty(),@@reason);
          @out.push(format!(@@wordText));
        }
        if let Some(@descr)=self.list{
          for @descr in @descr{@out.push(format!(@@listText));}
        }
        @out.extend(self.one_of.iter().map(|&@word|format!(@@choiceText)),);
        if let Some(@descr)=self.name_value_str{
          debug_assert!(@macroCall.is_empty(),@@why);
          for @descr in @descr{@out.push(format!(@@valueText));}
        }
        @out.sort();@out
      }
    }
    #[macro_export]macro_rules! @macro @@body`);
  const ast=definition(scope,"Safety","enum","rustc_ast::ast");
  signature(ast,"pub enum Safety{Unsafe(Span),Safe(Span),Default,}");
  const desc=definition(scope,"ParsedDescription","enum","rustc_attr_parsing::diagnostics");
  signature(desc,"pub enum ParsedDescription{Attribute,Macro,}");
  definition(scope,"Symbol","struct","rustc_span::symbol");
  const b=scope.find(a.record);
  need(b&&b.owner===scope&&b.kind==="struct","expected local record");
  const projection=constantRecord(ctx,b,scope.id+"::"+b.name);
  need(projection&&["Some","None","Option","Vec","String"].every(x=>scope.prelude(x))&&
    ["debug_assert","format","vec"].every(x=>scope.prelude(x)&&!scope.macro([x])),"expected static record and prelude");
  const imports=["$static","Safety","Symbol","ParsedDescription","bool","str","Option","None","Some","debug_assert","cmp_str","literal","Display","debug_assertions"];
  distinct([...imports.slice(1),"self",...[a.description,a.safety,a.name,a.macroCall,a.out,a.start,a.end,a.descr,a.word,a.record,a.macro].map(([n])=>n)]);
  const types=new Map([["word","bool"],["list","Option<readonly str[]>"],["one_of","readonly Symbol[]"],
    ["name_value_str","Option<readonly str[]>"],["docs","Option<str>"]]);
  const rules=recordMacro(a.macro[0],a.record[0],inside(a.body),types);
  const shared=["start","end","name","macroCall"];
  const strings:Record<string,string>={};
  for(const k of ["mark","attr","prefix","suffix","before","after","reason","why"])strings[k]=quote(a[k]);
  for(const [k,extra] of [["wordText",""],["listText","descr"],["choiceText","word"],["valueText","descr"]])
    strings[k]=format(a[k],a,extra?[...shared,extra]:shared);
  ctx.provide(scope,"inputs",[
    'export type { Safety } from "@rc2ts/expand";',
    'export type { Symbol } from '+JSON.stringify(ctx.typeImport(scope,["rustc_span","Symbol"],true))+';',
    'export { type bool, type str, Option, None, Some, debug_assert, cmp_str } from "@rc2ts/compat";',
    'export type $static<T> = T extends [infer E] ? readonly E[] : T;',
    'export type literal = string;',
    'export type Display = string | { toString(): string };',
    'export const debug_assertions = '+debug+';',
    variantTags(desc,"ParsedDescription"),""
  ].join("\n"));
  // Snapshot borrowed static slices before running user Display callbacks.
  return [
    "import { "+imports.join(", ")+" } from "+JSON.stringify(ctx.relative(scope,"inputs"))+";",
    ...input.filter(t=>t.startsWith("//")),
    projection.shape,
    print(a,`export const @record = {
    clone(self: @record): @record { return { ...self }; },
    default(): @record {
        return { word: false, list: None, one_of: [], name_value_str: None, docs: None };
    },
    @method(self: @record, @description: ParsedDescription, @safety: Safety, @name: Display): string[] {
        let @macroCall = @description === ParsedDescription.Macro ? #mark : #attr;
        let @out: string[] = [];
        let [@start, @end] = @safety.tag === "Unsafe" ? [#prefix, #suffix] : [#before, #after];
        if (self.word) {
            if (debug_assertions) debug_assert(!@macroCall.length, #reason);
            @out.push(#wordText);
        }
        if (self.list) {
            for (const @descr of [...self.list]) @out.push(#listText);
        }
        for (const @word of [...self.one_of]) @out.push(#choiceText);
        if (self.name_value_str) {
            if (debug_assertions) debug_assert(!@macroCall.length, #why);
            for (const @descr of [...self.name_value_str]) @out.push(#valueText);
        }
        @out.sort(cmp_str);
        return @out;
    },
};`).replace(/#(\w+)/g,(_,k)=>strings[k]),
    "",rules,""
  ].join("\n");
}
