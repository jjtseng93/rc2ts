// Resolve a record with an optional tool symbol and its Display and
// IntoDiagArg implementations. The slice match must cover all lengths.
import {basename} from "node:path";
import {implementationItems} from "./associated-impl-syntax";
import {bind,print,read} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {signature} from "./lint-handler";
import {members} from "./receiver-types";
import {stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {symbolConstructor} from "./symbol-constructor";
import {need} from "./traversal-model";

function argumentInput(ctx:RecordIndex,name:string,compat:string){
  const s=ctx.scope;
  const root=definition(s,"rustc_error_messages::IntoDiagArg","trait","rustc_error_messages");
  definition(s,"rustc_error_messages::DiagArgValue","enum",root.id);
  signature(root,"fn full_string(self)->DiagArgValue;");
  const owned=root.child("diagnostic_impls");
  need(owned?.local&&ctx.load(owned)?.includes("impl.IntoDiagArg_for_String = function full_string"),"string diagnostic provider");
  signature(owned,"impl IntoDiagArg for String{fn full_string(self)->DiagArgValue{DiagArgValue::Str(Cow::Owned(self))}}");
  for(const k of ["Formatter","Display","Result"])
    need(s.find(["fmt",k])?.external==="core::fmt::"+k,"formatter "+k);
  const q=JSON.stringify;
  ctx.provide(s,"api",`import {fmt as traits,write as writeImpl,Symbol,Ok} from ${q(compat)};
import {impl as conversions} from ${q(ctx.link(owned))};
export type * as rustc_error_messages from ${q(ctx.link(owned)+"/@api")};
export {Symbol,str,Option,Some,None,unreachable,BufferString as String} from ${q(compat)};
export {debug_assertions,rustc_span,sym} from ${q("./"+name+".str")};

export namespace impl { export interface Iterator<T>{collect():readonly T[]} }
type Parts=[Symbol|null,Symbol]
export function match(items:readonly Symbol[],empty:()=>never,one:(s:readonly Symbol[])=>Parts,two:(s:readonly Symbol[])=>Parts,rest:(s:readonly Symbol[])=>Parts){
    switch(items.length){
        case 0:return empty();
        case 1:return one(items);
        case 2:return two(items);
        default:return rest(items);
    }
}
export class Writer{
    value="";
    write_str(s:string){this.value+=s;return Ok(undefined)}
}
class Argument{
    constructor(readonly text:string){}
    full_string(){return conversions.IntoDiagArg_for_String(this.text)}
}
export namespace fmt{
    export type Formatter=traits.Formatter;
    export type Result=traits.Result;
    export type Display<T>=traits.Display<T>;
    export function to_string<T>(self:T,display:Display<T>){
        const writer=new Writer(),r=display.fmt(self,writer);
        if(!r.ok)throw r.error;
        return new Argument(writer.value);
    }
    export const write=writeImpl;
}
`);
}

export function symbolNames(tokens:Row,index:(()=>RecordIndex)|undefined,debug:boolean,compat:string){
  if(!index||!["Symbol","push_str","split_once","to_lowercase","IntoDiagArg"].every(k=>tokens.includes(k)))return;
  const pack=implementationItems(tokens,["struct","impl"]);
  if(!pack||pack.items.map(x=>x.kind).join()!=="struct,impl,impl,impl")return;
  const {items:[record,impl,display,arg],notes}=pack;
  const header=tokens.filter(t=>!t.startsWith("//")).slice(0,record.at);
  if(!bind(header,`use std::fmt;
    use rustc_macros::{Decodable,Encodable,StableHash};
    use rustc_span::{Symbol,sym};`))return;
  const row=record.d;
  const head=bind(row.row.slice(row.start),"struct @Name{pub @tool:Option<Symbol>,pub @name:Symbol,}");
  if(!head)return;
  read(impl.d.row,"impl @Name @@body",head);
  const methods=[...members(impl.d.row,2)];
  need(methods.length===4&&methods.every(m=>m.vis==="pub"&&!m.attrs.length),"symbol record methods");
  const [make,from,lower,check]=methods;
  const ctx=index(),file=basename(ctx.scope.file,".rs");
  const owner=binding(ctx.scope,head.Name[0],"struct");
  need(owner.owner===ctx.scope,"local symbol record");
  const ctor=symbolConstructor(ctx,owner,from.row[from.start+1],debug,compat,{record:row,impl:impl.d});
  const parts=read(make.row.slice(make.start),`fn @make(@segments:impl Iterator<Item=Symbol>)->@Name{
    let @segments=@segments.collect::<Vec<_>>();
    let (@left,@right)=match &*@segments{
        []=>unreachable!(),
        [@one]=>(None,*@one),
        [@first,@second]=>(Some(*@first),*@second),
        [@first,@second,@rest @@tail ..]=>{
            let mut @second=String::from(@second.as_str());
            for @seg in @rest{
                @second.push_str(@@separator);
                @second.push_str(@seg.as_str());
            }
            (Some(*@first),Symbol::intern(&@second))
        }
    };
    @Name{@tool,@name}
  }`,head);
  need(parts.tail[0]==="@"&&parts.left[0]===ctor.tool&&parts.right[0]===ctor.field,"slice pattern and record fields");
  const split=stringToken(parts.separator[0]);
  need(split!==undefined&&split.length>0,"empty tool separator");
  const fold=read(lower.row.slice(lower.start),`fn @fold(mut self)->@Name{
    fn @lowercase(@s:&mut Symbol){let @lower=@s.as_str().to_lowercase();*@s=Symbol::intern(&@lower);}
    if let Some(@local)=&mut self.@tool{@lowercase(@local);}
    @lowercase(&mut self.@name);
    self
  }`,head);
  const is=read(check.row.slice(check.start),"fn @is(&self,@input:Symbol)->bool{@input==self.@name&&self.@tool.is_none()}",head);
  const fmt=read(display.d.row,`impl fmt::Display for @Name{
    fn fmt(&self,@f:&mut fmt::Formatter<'_>)->fmt::Result{
        if let Some(@local)=self.@tool{write!(@f,@@prefix)?}
        write!(@f,"{}",self.@name)?;
        Ok(())
    }
  }`,head);
  const format=stringToken(fmt.prefix[0]);
  need(format==="{"+fmt.local[0]+"}"+split&&!/[{}]/.test(split),"displayed tool prefix");
  read(arg.d.row,`impl rustc_error_messages::IntoDiagArg for @Name{
    fn full_string(self)->rustc_error_messages::DiagArgValue{self.to_string().full_string()}
  }`,head);
  distinct([head.Name[0],"Display","IntoDiagArg","Symbol","str","impl","Option","fmt","String"]);
  // Method keys can be reserved words such as Rust's new constructor.
  const keys=[parts.make[0],from.row[from.start+1],fold.fold[0],is.is[0]];
  need(new Set(keys).size===keys.length&&!keys.includes("__proto__"),"symbol record methods");
  distinct([parts.segments[0],parts.left[0],parts.right[0],"items","match"]);
  distinct([parts.first[0],parts.second[0],parts.rest[0],parts.seg[0],parts.right[0],"String","Symbol"]);
  distinct([fold.local[0],fold.lowercase[0],"self","None"]);
  distinct([fmt.local[0],fmt.f[0],"self","r","fmt"]);
  const pre=notes(record.at),field1=notes(record.at+row.row.indexOf(head.tool[0])+1),field2=notes(impl.at);
  let pos=impl.at+3;
  const inside:Row=[];
  const methodNotes=methods.map((m,i)=>{
    const leading=notes(pos+1);
    pos+=m.row.length;
    const body=notes(pos);
    if(i===0)inside.push(...body);else leading.push(...body);
    return leading;
  });
  const pad=(xs:Row,n=4)=>xs.map(v=>" ".repeat(n)+v+"\n").join("");
  const item=print(parts,`    @make(@segments:impl.Iterator<Symbol>):@Name{
        let items=@segments.collect()
        let [@left,@right]=match(items,
            ()=>unreachable(),
            ([@one])=>[None,@one],
            ([@first,@second])=>[Some(@first),@second],
${pad(inside,12)}            ([@first,@right,...@rest])=>{
                let @second=String.from(Symbol.as_str(@right));
                for(let @seg of @rest){
                    @second.push_str(SEPARATOR);
                    @second.push_str(Symbol.as_str(@seg));
                }
                return [Some(@first),Symbol.intern(@second.value)]
            }
        )
        return {@tool,@name}
    },`).replace("SEPARATOR",()=>JSON.stringify(split));
  const convert=print(fold,`    @fold(self:@Name):@Name{
        function @lowercase(@s:Symbol){
            let @lower=str(@s).to_lowercase();
            return Symbol.intern(@lower);
        }
        let @local=self.@tool
        if(@local!==None)@local=@lowercase(@local)
        return {${fold.local[0]===ctor.tool?"@tool":"@tool:@local"},@name:@lowercase(self.@name)}
    },`);
  const compare=print(is,`    @is(self:@Name,@input:Symbol):boolean{
        return @input===self.@name&&self.@tool===None
    }`);
  const displayBody=print(fmt,`export class Display{
    static fmt(self:@Name,@f:fmt.Formatter):fmt.Result{
        let @local=self.@tool
        if(@local!==None){
            let r=fmt.write(@f,PREFIX,@local)
            if(!r.ok)return r
        }
        return fmt.write(@f,"{}",self.@name)
    }
}`).replace("PREFIX",()=>JSON.stringify(format));
  const diag=print(head,`export const IntoDiagArg:rustc_error_messages.IntoDiagArg<@Name>={
    full_string(self):rustc_error_messages.DiagArgValue{
        return fmt.to_string(self,Display).full_string()
    }
}`);
  ctx.provide(ctx.scope,"str",ctor.imports);
  argumentInput(ctx,file,compat);
  return [...pre,`import {fmt,Symbol,sym,str,Option,Some,None,debug_assertions,rustc_span,impl,match,unreachable,String,rustc_error_messages} from "./${file}.api"`,
    "",print(head,"export type @Name={"),pad(field1)+print(head,"    @tool:Option<Symbol>,"),
    pad(field2)+print(head,"    @name:Symbol"),"}","",print(head,"export const @Name={"),
    pad(methodNotes[0])+item,pad(methodNotes[1])+ctor.method+",",pad(methodNotes[2])+convert,pad(methodNotes[3])+compare,
    "}","",...notes(display.at+display.d.row.length),displayBody,"",...notes(arg.at+arg.d.row.length),diag,...notes(Infinity),""].join("\n");
}
