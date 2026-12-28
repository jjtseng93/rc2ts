// Recognize a predicate over Debug text, then a pair of those predicates
// parsed from two split fields. The split iterator is lazy through all();
// collecting before a slice pattern deliberately consumes the other split.
import {bind,print,type Captures} from "./choice-head";
import {checkLock} from "./clock-inputs";
import {fingerprintInputs} from "./fingerprint-store";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {same} from "./query-contract";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {decodeRustString} from "./unescape";

function inputs(ctx:RecordIndex,a:Captures){
  const {scope}=ctx,lock=binding(scope,"Lock","struct");
  same(scope,"rustc_data_structures::sync::Lock",lock);
  checkLock(lock);
  need(scope.find(["Error"])?.external==="core::error::Error"&&scope.primitive("bool")&&scope.primitive("str")&&
    ["Box","String","Vec","Ok","Err","Result","format","Debug"].every(k=>scope.prelude(k))&&
    !scope.macro(["format"]),"text filter prelude");
  ctx.provide(scope,"imports",`export { TextView as str, TextView as String, MapLock as Lock, formatCapture as format, type MessageError as Error } from "@rc2ts/host";
export { type Result, type Box, type bool, Ok, Err } from "@rc2ts/compat";
import { FxHashMap as Table } from "@rc2ts/flow";
`+fingerprintInputs(ctx,a)+print(a,`export type FxHashMap<K, V> = Table<K, V>;
export const FxHashMap: { default(): Table<@key, @node> } = Table;
`));
}

function shape(row:Row){
  const base=`
    use std::error::Error;
    use rustc_data_structures::fx::FxHashMap;
    use rustc_data_structures::sync::Lock;
    use super::{@node,@key};
    #[derive(Debug)]pub struct @filter{@text:String,}
    impl @filter{
      pub fn new(@s:&str)->Self{@filter{@text:@s.trim().to_string()}}
      pub fn @empty(&self)->bool{self.@text.is_empty()}
      pub fn @single(&self,@item:&@node)->bool{
        let @debug=format!(@@capture);
        self.@text.split(@@term).map(|@part|@part.trim()).all(|@needle|@debug.contains(@needle))
      }
    }
    pub struct @pair{
      pub @left:@filter,pub @right:@filter,pub @map:Lock<FxHashMap<@key,@node>>,
    }
    impl @pair{
      pub fn new(@input:&str)->Result<@pair,Box<dyn Error>>{
        if let [@first,@last]=*@input.split(@@separator).collect::<Vec<_>>(){
          Ok(@pair{
            @left:@filter::new(@first),
            @right:@filter::new(@last),
            @map:Lock::new(FxHashMap::default()),
          })
        }else{
          Err(format!(@@message).into())
        }
      }`;
  return bind(row,base+`
      pub fn @both(&self,@a:&@node,@b:&@node)->bool{
        self.@left.@single(@a)&&self.@right.@single(@b)
      }
    }`)??bind(row,base+"}");
}

export function textFilters(tokens:Row,get:()=>RecordIndex){
  if(!["Lock","FxHashMap","trim","all","split","contains","Error"].every(t=>tokens.includes(t)))return;
  const row:Row=[],notes=new Map<number,Row>();
  for(const token of tokens){
    if(!token.startsWith("//")){row.push(token);continue;}
    const lines=notes.get(row.length)??[];
    lines.push(token);notes.set(row.length,lines);
  }
  const a=shape(row);
  if(!a)return;
  const capture=stringToken(a.capture[0]),separator=stringToken(a.separator[0]),message=stringToken(a.message[0]);
  const term=a.term[0].startsWith("'")&&a.term[0].endsWith("'")?decodeRustString(a.term[0].slice(1,-1)):undefined;
  need(capture==="{"+a.item[0]+":?}"&&term&&[...term].length===1&&separator&&message&&
    message.match(/[{}]/g)?.length===2&&message.includes("{"+a.input[0]+"}"),"text filter formats");
  need(![a.first[0],a.last[0]].includes(a.input[0])&&a.first[0]!==a.last[0],"shadowed slice pattern");
  const ctx=get();
  inputs(ctx,a);
  let rest="more";
  while(row.includes(rest))rest+="_";
  const q=JSON.stringify;
  function note(key:string,pad=""){
    const end=row.indexOf(key),lines:string[]=[];
    for(const [at,comments] of notes)if(at<=end){
      for(const line of comments)lines.push(pad+line+"\n");
      notes.delete(at);
    }
    return lines.join("");
  }
  const render=(parts:TemplateStringsArray,...values:string[])=>parts.map((s,i)=>print(a,s)+(values[i]??"")).join("");
  // The collected entries are objects, so even an empty field is present.
  // A third entry (including an empty one) must reject the pattern.
  const ts=render`${note("use")}import { Error, FxHashMap, Lock, @node, @key, str, String, Result, Box, format, Ok, Err, bool } from ${q(ctx.relative(ctx.scope,"imports"))};

${note(a.filter[0])}export class @filter {
    private constructor(private @text: String) {}

    static new(@s: str): @filter {
        return new @filter(@s.trim().to_string());
    }

${note(a.empty[0],"    ")}    @empty(): bool {
        return this.@text.is_empty();
    }

${note(a.single[0],"    ")}    @single(@item: @node): bool {
        let self = this;
        let @debug = format(${q(capture)}, @item);
        return self.@text.split(${q(term)}).map(@part => @part.trim()).all(@needle => @debug.contains(@needle));
    }
}

${note(a.pair[0])}export interface @pair {
    @left: @filter,
    @right: @filter,
    @map: Lock<FxHashMap<@key, @node>>,
}
export class @pair {
    private constructor() {}

    static new(@input: str): Result<@pair, Box<Error>> {
        let [@first, @last, ${rest}] = @input.split(${q(separator)}).collect();
        if (@last && !${rest}) {
            return Ok(Object.assign(new @pair(), {
                @left: @filter.new(@first),
                @right: @filter.new(@last),
                @map: Lock.new(FxHashMap.default()),
            }));
        } else {
            return Err(format(${q(message)}, @input).into());
        }
    }
`;
  const test=a.both?print(a,`
    @both(@a: @node, @b: @node): bool {
        let self = this;
        return self.@left.@single(@a) && self.@right.@single(@b);
    }
`):"";
  return ts+test+"}\n"+[...notes.values()].flat().map(t=>t+"\n").join("");
}
