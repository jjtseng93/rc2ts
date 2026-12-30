// Generate the tuple and record constructors from the same checked shape
// used by the writer. Unused slots have canonical values so every item has
// one layout, including the result of a recursive call through an Option.
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {ensure} from "./sequence-expr";
import {terminalTypes} from "./terminal-inputs";

export function terminalTree(ctx:RecordIndex,module:string,stream:string,tree:string){
  const {owner,vars,fields}=terminalTypes(ctx,module,stream,tree);
  const sd=owner.source().items.get(stream)!,td=owner.source().items.get(tree)!;
  ensure(sd.vis==="pub"&&td.vis==="pub"&&
    sd.attrs.length===1&&shape(sd.attrs[0],"derive(Clone,Debug,Default,PartialEq)")&&
    td.attrs.length===1&&shape(td.attrs[0],"derive(Clone,Debug,PartialEq)"));
  const names=[...fields.keys()].map(typeName);
  const cases=[...vars.keys()].map(typeName);
  ensure(new Set([...names,...cases,"kind","clone","debug","eq","constructor","prototype"]).size===names.length+cases.length+6);
  function variant(name:string,tuple:boolean,keys:Row,types:Row,width?:string){
    const v=vars.get(name);
    ensure(v&&v.tuple===tuple&&v.width===width&&keys.length===v.keys.length&&
      keys.every((k,i)=>v.keys[tuple?i:v.keys.indexOf(k)]===k&&v.types[v.keys.indexOf(k)]===types[i]));
  }
  for(const k of ["Comment","CodeInline","Strong","Emphasis","Strikethrough","PlainText"])variant(k,true,["txt"],["string"]);
  for(const k of ["ParagraphBreak","LineBreak","HorizontalRule"])variant(k,false,[],[]);
  variant("CodeBlock",false,["txt","lang"],["string","string|null"]);
  variant("Link",false,["disp","link"],["string","string"]);
  variant("RefLink",false,["disp","id"],["string","string|null"]);
  variant("LinkDef",false,["id","link"],["string","string"]);
  variant("Heading",true,["n","stream"],["number",stream],"u8");
  variant("OrderedListItem",true,["n","stream"],["number",stream],"u16");
  variant("UnorderedListItem",true,["stream"],[stream]);
  ensure(cases.length===16);
  const slots=names.map(k=>"readonly "+k+": "+fields.get(k));
  const equal=names.map(k=>fields.get(k)===stream?stream+".eq(this."+k+", other."+k+")":"this."+k+" === other."+k);
  const lines=[
    'import { quoted } from "@rc2ts/term";',
    'export { iter, mem, ByteStr as str, TreeVec as Vec, is_ascii_whitespace, matches, range, as_bytes as b, Bytes, TextVec, type usize, type u16, Option, Some, None, unwrapOption } from "@rc2ts/term";',"",
    "export type "+stream+" = readonly "+tree+"[];",
    "export namespace "+stream+" {",
    "    export function from(value: "+tree+"[]): "+stream+" { return value; }",
    "    export function defaults(): "+stream+" { return []; }",
    "    export function clone(value: "+stream+"): "+stream+" { const items: "+tree+"[] = []; for (const item of value) items.push(item.clone()); return items; }",
    "    export function eq(left: "+stream+", right: "+stream+") {",
    "        if (left.length !== right.length) return false;",
    "        for (let i=0; i<left.length; i++) if (!left[i].eq(right[i])) return false;",
    "        return true;",
    "    }",
    "    export function debug(value: "+stream+'): string { const parts: string[] = []; for (const item of value) parts.push(item.debug()); return "'+stream+'([" + parts.join(", ") + "])"; }',
    "}","",
    "export class "+tree+" {",
    "    private constructor(readonly kind: "+cases.map(k=>JSON.stringify(k)).join(" | ")+", "+slots.join(", ")+") {}",
    "    eq(other: "+tree+"): boolean { return this.kind === other.kind && "+equal.join(" && ")+"; }",
    "    clone(): "+tree+" { return new "+tree+"(this.kind, "+names.map(k=>fields.get(k)===stream?stream+".clone(this."+k+")":"this."+k).join(", ")+"); }"];
  const debug:Row=[];
  for(const [name,{tuple,keys,types}] of vars){
    const params=keys.map((k,i)=>k+": "+types[i]).join(", ");
    const values=names.map(k=>{
      if(keys.includes(k))return tuple?k:"fields."+k;
      const t=fields.get(k);
      return t===stream?"[]":t==="number"?"0":t==="string"?'""':"null";
    });
    const ctor="new "+tree+"("+[JSON.stringify(name),...values].join(", ")+")";
    lines.push(!keys.length?"    static "+name+"(): "+tree+" { return "+ctor+"; }":
      "    static "+name+"("+(tuple?params:"fields: { "+params+" }")+"): "+tree+" { return "+ctor+"; }");
    const fragments=keys.map((k,i)=>{
      const v="this."+k;
      const repr=types[i]===stream?stream+".debug("+v+")":types[i]==="number"?"String("+v+")":
        types[i]==="string"?"quoted("+v+(fields.get(k)==="string"?"":"!")+")":'('+v+' === null ? "None" : "Some(" + quoted('+v+') + ")")';
      return (tuple?"":JSON.stringify(k+": ")+" + ")+repr;
    });
    const affix=keys.length?' + "'+(tuple?"(":" { ")+'" + '+fragments.join(' + ", " + ')+' + "'+(tuple?")":" }")+'"':"";
    debug.push("            case "+JSON.stringify(name)+": return this.kind"+affix+";");
  }
  lines.push("    debug(): string {","        switch (this.kind) {",...debug,"        }","    }","}","");
  const leaves=[...vars].filter(([,v])=>v.tuple&&v.types.join()==="string").map(([name])=>name);
  lines.push("export class "+tree+"Fn {",
    "    private constructor(private readonly tag: "+leaves.map(key=>JSON.stringify(key)).join(" | ")+
      ' | "Link" | "RefLink", private readonly disp: string|null = null) {}',
    ...leaves.map(k=>"    static "+k+'() { return new '+tree+'Fn("'+k+'"); }'),
    "    static Link(disp: string|null = null) { return new "+tree+'Fn("Link", disp); }',
    "    static RefLink(disp: string) { return new "+tree+'Fn("RefLink", disp); }',
    "    call(txt: string): "+tree+" {","        switch (this.tag) {",
    ...leaves.map(k=>'            case "'+k+'": return '+tree+'.'+k+'(txt);'),
    '            case "Link": return '+tree+'.Link({ disp: this.disp ?? txt, link: txt });',
    '            case "RefLink": return '+tree+'.RefLink({ disp: this.disp!, id: txt });',
    "        }","    }","}","");
  const spec=ctx.provide(owner,"trees",lines.join("\n"));
  return {owner,spec,vars};
}
