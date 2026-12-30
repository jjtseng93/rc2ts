// A byte-oriented recursive parser with a separate pass over its tree.
// Recognize declarations by their syntax and cross-calls. Keep comments
// and emission in source order, independent of when a role is resolved.
import type {Entry} from "./associated-impl-syntax";
import {bind,braces,inside,print,read,type Captures} from "./choice-head";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {ensure} from "./sequence-expr";
import type {terminalTree} from "./terminal-tree";

export type Schema=ReturnType<typeof terminalTree>["vars"];
export function byteText(t:string){
  const s=stringToken(t.slice(1));
  ensure(t.startsWith("b")&&s!==undefined&&/^[\x00-\x7f]*$/.test(s));
  return s;
}
type Body=string|((a:Captures)=>string);
type FunctionForm={key:string;head:string;signature:string;body:string;code:Body;expose:boolean};

export class ParserItems{
  private readonly lines:Row=[];
  private readonly globals:Captures=Object.create(null);
  private readonly emitted=new Map<Entry,Row>();
  private readonly functions=new Map<string,FunctionForm>();
  readonly bytes=new Map<string,string>();
  readonly texts=new Set<string>();
  constructor(private items:Entry[],private notes:(end:number)=>Row,readonly vars:Schema,tree:string,stream:string,spec:string){
    this.globals.tree=[tree];this.globals.stream=[stream];
    this.globals.treeFn=[tree+"Fn"];
    this.lines.push("import { iter, mem, str, Vec, is_ascii_whitespace, matches, range, b, Bytes, TextVec, usize, u16, Option, Some, None, unwrapOption, "+
      stream+", "+tree+", "+tree+"Fn } from "+JSON.stringify(spec)+";","");
    const identifiers=new Set(["iter","mem","TextVec","Vec","Bytes","b","is_ascii_whitespace","matches",
      "range","u16","usize","str","Option","Some","None","unwrapOption",tree,tree+"Fn",stream]);
    for(const item of items){
      const {d}=item,id=typeName(d.row[d.start+1]);
      ensure(!identifiers.has(id));identifiers.add(id);
    }
  }
  private emit(item:Entry,lines:Row){
    ensure(!this.emitted.has(item));
    this.emitted.set(item,lines);
  }
  constants(){
    const constants=this.items.filter(item=>item.kind==="const");
    for(const item of constants){
      const row=item.d.row,id=typeName(row[1]),lines:Row=[];this.emit(item,lines);
      if(bind(row,"const @id:&[u8]=@@value;")){
        const s=byteText(row.at(-2)!);
        ensure(s.length);this.bytes.set(id,s);
        lines.push("const "+id+": Bytes = b("+JSON.stringify(s)+");");
      }else if(bind(row,"const @id:&str=@@value;")){
        const s=stringToken(row.at(-2)!);
        ensure(s!==undefined);this.texts.add(id);
        lines.push("const "+id+": str = "+JSON.stringify(s)+";");
      }else{
        const a=read(row,"const @replacements:&[(&str,&str)]=&@@values;");
        ensure(!this.globals.replacements);this.globals.replacements=a.replacements;
        lines.push("const "+id+": [str, str][] = [");
        for(const pair of parts(inside(a.values,"["))){
          const m=read(pair,"(@@from,@@to)"),from=stringToken(m.from[0]),to=stringToken(m.to[0]);
          ensure(from?.length&&to!==undefined);
          lines.push("    ["+JSON.stringify(from)+", "+JSON.stringify(to)+"],");
        }
        lines.push("];");
      }
    }
    ensure(this.globals.replacements&&this.bytes.size>0);
    const lines=this.emitted.get(constants.at(-1)!)!;
    lines.push("export { "+[...this.bytes.keys()].join(", ")+" };");
    lines.push("");
  }
  declaration(kind:string,form:string,ts:string){
    const matching=this.items.filter(item=>item.kind===kind&&!this.emitted.has(item)&&bind(item.d.row,form,this.globals));
    ensure(matching.length===1);
    const a=read(matching[0].d.row,form,this.globals);
    // A lifetime parameter is bound only inside its own item.
    delete a.a;
    Object.assign(this.globals,a);this.emit(matching[0],[print(a,ts),""]);
  }
  fn(key:string,head:string,signature:string,body:string,code:Body,expose=false){
    ensure(!this.functions.has(key));
    const prefix=(key==="entry"?"pub(crate) ":"")+"fn @"+key;
    this.functions.set(key,{key,head:prefix+head+" @@body",signature,body,code,expose:key==="entry"||expose});
  }
  private resolveFunctions(){
    const pending=new Set(this.functions.values());
    const available=new Set(this.items.filter(item=>item.kind==="fn"));
    const selected=new Map<FunctionForm,Entry>();
    function match(item:Entry,form:FunctionForm,names:Captures){
      const header=bind(item.d.row,form.head,names);
      if(!header||header.body[0]!=="{")return;
      return bind(inside(header.body),form.body,header);
    }
    while(pending.size){
      const before=pending.size;
      for(const form of pending){
        const candidates=[...available].filter(item=>match(item,form,this.globals));
        ensure(candidates.length);
        if(candidates.length!==1)continue;
        const item=candidates[0],a=match(item,form,this.globals)!;
        // Every named cross-call in this body also constrains the callee.
        for(const name of this.functions.keys())if(a[name])this.globals[name]=a[name];
        pending.delete(form);available.delete(item);selected.set(form,item);
      }
      // No arbitrary tie-breaking when call edges leave two choices.
      ensure(pending.size<before);
    }
    ensure(!available.size);
    for(const [form,item] of selected){
      // Recheck with all callees bound, including pointers and the nested
      // dispatch tables whose guards were captured as balanced groups.
      const a=match(item,form,this.globals);ensure(a);
      const body=typeof form.code==="string"?print(a,form.code):form.code(a);
      this.emit(item,[(form.expose?"export ":"")+"function "+typeName(a[form.key][0])+print(a,form.signature)+" "+braces(body),""]);
    }
  }
  finish(){
    this.resolveFunctions();
    for(const item of this.items){
      const code=this.emitted.get(item);ensure(code);
      this.lines.push(...this.notes(item.at+item.d.row.length),...code);
    }
    return [...this.lines,...this.notes(Infinity)].join("\n");
  }
}
