// Batched messages, a Cow single-message dispatcher, and a consuming
// argument builder. Keep the two arg impls in distinct static classes so
// Native AOT can statically select the receiver just as Rust does.
import {print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {fluentInputs} from "./fluent-input";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

export function fluentFormat(tokens:Row,index:()=>RecordIndex){
  if(!["FluentResource","FluentArgs","DiagMessage","set_use_isolating","register_functions"].every(n=>tokens.includes(n)))return;
  const {header,imports,items,footer}=sections(tokens);
  read(imports,"use std::borrow::Cow;");
  read(items.slice(0,5).flatMap(i=>i.body),`pub use rustc_error_messages::FluentArgs;
    use rustc_error_messages::{DiagArgMap,DiagArgName,IntoDiagArg,langid,register_functions};
    use tracing::{debug,trace};
    use crate::fluent_bundle::FluentResource;
    use crate::{DiagArg,DiagMessage,Style,fluent_bundle};`);
  need(items.length===14,"formatter definitions");
  const {register,style}=fluentInputs(index());
  const out=[...header,...items.slice(0,5).flatMap(i=>[...i.docs,...i.comments]),
    'import { Cow, str } from "@rc2ts/host";',
    'import { FluentArgs, DiagArgMap, DiagArgName, IntoDiagArg, langid } from "@rc2ts/host";',
    'export { FluentArgs };',
    'import { register_functions } from '+JSON.stringify(register)+';',
    'import { debug, trace, FluentResource, DiagArg, DiagMessage, fluent_bundle, diag_iter, ArgIterator, panic, debug_assert } from "@rc2ts/host";',
    'import type { Style } from '+JSON.stringify(style)+';',
  ];
  let names:Captures={};
  function emit(i:number,pattern:string,ts:string,vars:Row=[]){
    names=read(items[i].body,pattern,names);
    const bindings=vars.map(id=>names[id][0]);
    distinct(bindings);
    for(const id of bindings)need(typeName(id)===id,"formatter binding");
    const code=print(names,ts).replace(/%([a-z]+)%/g,(_,id)=>{
      const text=stringToken(names[id][0]);
      need(text!==undefined,"Fluent literal");
      return JSON.stringify(text);
    });
    out.push("",...items[i].docs,...items[i].comments,code);
  }
  emit(5,`fn @collect<'@life>(@iter:impl Iterator<Item=DiagArg<'@life>>)->FluentArgs<'static>{
    let mut @set=if let Some(@size)=@iter.size_hint().1{FluentArgs::with_capacity(@size)}else{FluentArgs::new()};
    for (@k,@v) in @iter{@set.set(@k.clone(),@v.clone());}
    @set
  }`,`function @collect<$@life>(@iter: ArgIterator<DiagArg<$@life>>): FluentArgs<"static"> {
    let @size = @iter.size_hint()[1];
    let @set = @size !== null ? FluentArgs.with_capacity(@size) : FluentArgs.new();
    for (let [@k, @v] of @iter) {
        @set.set(@k, @v);
    }
    return @set;
}`,["iter","set","size","k","v"]);
  emit(6,`pub fn @many(@messages:&[(DiagMessage,Style)],@args:&DiagArgMap)->String{
    @messages.iter().map(|(@m,_)|@format(@m,@args)).collect::<String>()
  }`,`export function @many(@messages: readonly [DiagMessage, Style][], @args: DiagArgMap): string {
    let result = "";
    for (let [@m] of @messages) result += @format(@m, @args);
    return result;
}`,["many","messages","args","m","format"]);
  emit(7,`pub fn @format<'@a>(@message:&'@a DiagMessage,@args:&DiagArgMap)->Cow<'@a,str>{
    match @message {
      DiagMessage::Str(@msg)=>Cow::Borrowed(@msg),
      DiagMessage::Inline(@msg)=>@inline(@msg,@args),
    }
  }`,`export function @format(@message: DiagMessage, @args: DiagArgMap): Cow<str> {
    if (typeof @message === "string" || !("inline" in @message)) return Cow.Borrowed(@message);
    let @msg = @message.inline;
    return @inline(@msg, @args);
}`,["message","args","inline","msg"]);
  emit(8,`fn @inline(message:&str,@args:&DiagArgMap)->Cow<'static,str>{
    trace!(?message,?@args);
    const GENERATED_MSG_ID:&str=@@id;
    let @resource=FluentResource::try_new(format!("{GENERATED_MSG_ID} = {message}\\n")).unwrap();
    let mut @bundle=fluent_bundle::FluentBundle::new(vec![langid!("en-US")]);
    @bundle.set_use_isolating(false);
    @bundle.add_resource(@resource).unwrap();
    register_functions(&mut @bundle);
    let message=@bundle.get_message(GENERATED_MSG_ID).unwrap();
    let @value=message.value().unwrap();
    let @args=@collect(@args.iter());
    let mut errs=vec![];
    let @formatted=@bundle.format_pattern(@value,Some(&@args),&mut errs).to_string();
    debug!(?@formatted,?errs);
    if errs.is_empty(){Cow::Owned(@formatted)}else{panic!("Fluent errors while formatting message: {errs:?}");}
  }`,`function @inline(message: str, @args: DiagArgMap): Cow<str> {
    trace("message, @args")?.({ message, @args });
    const GENERATED_MSG_ID: str = %id%;
    let @resource = FluentResource.try_new(\`\${GENERATED_MSG_ID} = \${message}\\n\`).unwrap();
    let @bundle = fluent_bundle.FluentBundle.new([langid("en-US")]);
    @bundle.set_use_isolating(false);
    @bundle.add_resource(@resource).unwrap();
    register_functions(@bundle);
    let generated = @bundle.get_message(GENERATED_MSG_ID).unwrap();
    let @value = generated.value().unwrap();
    let fluent_args = @collect(diag_iter(@args));
    let errs: string[] = [];
    let @formatted = @bundle.format_pattern(@value, fluent_args, errs).toString();
    debug("@formatted, errs")?.({ @formatted, errs });
    if (errs.length === 0) {
        return Cow.Owned(@formatted);
    } else {
        return panic(\`Fluent errors while formatting message: \${errs}\`);
    }
}`,["collect","args","resource","bundle","value","formatted"]);
  const arg="name:impl Into<DiagArgName>,arg:impl IntoDiagArg";
  const params="name: DiagArgName, arg: IntoDiagArg";
  emit(9,`pub trait @trait{fn @add(self,${arg})->@builder;}`,
    `export interface @trait<T> {
    @add(self: T, ${params}): @builder;
}`,["trait","add","builder"]);
  emit(10,`pub struct @builder{@field:Cow<'static,str>,@arguments:DiagArgMap,}`,
    `export interface @builder {
    @field: Cow<str>,
    @arguments: DiagArgMap,
}`,["field","arguments"]);
  names.first=[names.trait[0]+"For"+names.builder[0]];
  names.second=[names.trait[0]+"ForDiagMessage"];
  emit(11,`impl @trait for @builder {
    fn @add(mut self,${arg},)->@builder{
      let name=name.into();
      let @entry=arg.into_diag_arg(&mut None);
      debug_assert!(!self.@arguments.contains_key(&name)||self.@arguments.get(&name)==Some(&@entry),"arg {} already exists",name);
      self.@arguments.insert(name,@entry);self
    }
  }`,`export class @first {
    static @add(self: @builder, ${params}): @builder {
        let @entry = IntoDiagArg.into_diag_arg(arg);
        debug_assert(!self.@arguments.has(name) || Object.is(self.@arguments.get(name), @entry), \`arg \${name} already exists\`);
        self.@arguments.set(name, @entry);
        return self;
    }
}`,["entry"]);
  emit(12,`impl @trait for DiagMessage {
    fn @add(self,${arg})->@builder {
      let DiagMessage::Inline(@field)=self else {panic!(@@error)};
      @builder{@field,@arguments:Default::default()}.@add(name,arg)
    }
  }`,`export class @second {
    static @add(self: DiagMessage, ${params}): @builder {
        if (typeof self === "string") panic(%error%);
        let { inline: @field } = self;
        return @first.@add({ @field, @arguments: new Map() }, name, arg);
    }
}`);
  emit(13,`impl @builder {
    pub fn @finish(self)->DiagMessage{DiagMessage::Str(@inline(&self.@field,&self.@arguments))}
  }`,`export const @builder = {
    @finish(self: @builder): DiagMessage {
        return @inline(self.@field, self.@arguments);
    }
};`);
  distinct(["many","format","inline","collect","builder","trait","first","second"].map(k=>names[k][0]));
  return [...out,...footer,""].join("\n");
}
