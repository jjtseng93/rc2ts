// Boundaries common to built-in expanders. Resolve the concrete AST and
// base types before using their already translated implementations.
import type {RecordIndex,RecordScope} from "./record-index";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import {itemEnd} from "./rust";
import type {Row} from "./item-syntax";
import {need} from "./traversal-model";

export function definition(scope:RecordScope,path:string,kind:string,owner:string){
  const parts=path.split("::"),b=scope.find(parts);
  need(b&&b.name===parts.at(-1)&&b.kind===kind&&b.owner.local&&b.owner.id===owner,"expansion input "+path);
  return b.owner;
}

export function macroDependencies(ctx:RecordIndex){
  const s=ctx.scope;
  const base=definition(s,"ExtCtxt","struct","rustc_expand::base");
  definition(s,"ExpandResult","enum",base.id);
  definition(s,"MacroExpanderResult","type",base.id);
  definition(s,"TokenStream","struct","rustc_ast::tokenstream");
  const span=definition(s,"Span","struct","rustc_span::span_encoding");
  signature(base,"pub type MacroExpanderResult<'cx>=ExpandResult<Box<dyn MacResult+'cx>,()>;");
  return {base,span};
}
export function distinct(ids:Row){
  need(new Set(ids).size===ids.length&&ids.every(id=>typeName(id)===id),"shadowed expansion binding");
}
export function sections(input:Row){
  const t:Row=[],notes=new Map<number,Row>();
  for(const word of input){
    if(word.startsWith("//"))notes.set(t.length,[...notes.get(t.length)??[],word]);
    else t.push(word);
  }
  const imports:Row=[],header:Row=[],items:{body:Row;docs:Row;comments:Row}[]=[];
  for(let i=0;i<t.length;){
    const end=itemEnd(t,i);
    need(end>i,"expansion item");
    const docs=notes.get(i)??[],comments:Row=[];
    for(let j=i+1;j<end;j++)comments.push(...notes.get(j)??[]);
    const body=t.slice(i,end);
    if(t[i]==="use"&&!items.length){
      imports.push(...body);header.push(...docs,...comments);
    }else items.push({body,docs,comments});
    i=end;
  }
  return {imports,header,items,footer:notes.get(t.length)??[]};
}
