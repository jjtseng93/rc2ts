// Resolve the context constructors and the actual predicates called in
// the body. The projection includes only reached variants and methods.
import {binding} from "./flow-bindings";
import {parts,type Row} from "./item-syntax";
import {implementations} from "./receiver-inputs";
import {decl,formals,members} from "./receiver-types";
import {typeName,variants} from "./record-fields";
import type {RecordScope} from "./record-index";
import {requireShape,shape,type Capture} from "./record-repetitions";

export type ContextUse={units:Map<string,Set<string>>;predicates:Set<string>};

export function visitorContexts(scope:RecordScope,a:Capture,used:ContextUse){
  const source:Row=[],ts:Row=[];
  if(!scope.prelude("Some")||!scope.prelude("matches"))throw SyntaxError("shadowed visitor prelude");
  function select(id:string,names:Set<string>){
    const b=binding(scope,id,"enum"),d=decl(b),g=formals(b);
    if(b.owner!==scope||g.params.length||d.vis!=="pub")throw SyntaxError("unavailable visitor context "+id);
    const choices=parts(d.row.slice(g.end+1,-1)).filter(r=>names.has(r[0]));
    if(choices.length!==names.size)throw SyntaxError("missing visitor context");
    const row=choices.flatMap(r=>[...r,","]);
    source.push([...d.row.slice(0,g.end+1),...row,"}"].join(" "));
    return row;
  }
  requireShape(select(a.tyContext,new Set([a.at])),"@at(@location),",a);
  ts.push("type "+a.tyContext+" = { "+a.at+": "+a.location+" };");
  const context=binding(scope,a.context,"enum"),d=decl(context);
  if(context.owner!==scope||d.vis!=="pub"||formals(context).params.length)throw SyntaxError("invalid context enum");
  const tags=variants(d.row.slice(formals(context).end+1,-1)),payloads:Row=[];
  for(const [key,{tuple}] of tags){
    const id=tuple?.[0][0],values=used.units.get(key);
    if(tuple?.length!==1||tuple[0].length!==1||!id||!values?.size)throw SyntaxError("missing context payload");
    const cases=select(id,values);
    if(cases.length!==values.size*2)throw SyntaxError("expected unit context");
    ts.push("type "+typeName(id)+" = "+parts(cases).map(([name])=>JSON.stringify(name)).join(" | ")+";");
    payloads.push("    "+typeName(key)+": ["+typeName(id)+"],");
  }
  if(used.units.size!==tags.size)throw SyntaxError("unknown context constructor");
  source.push(d.row.join(" "));
  ts.push("export type "+a.context+" = Cases<{\n"+payloads.join("\n")+"\n}>;");
  const ops=visitorPredicates(scope,a,used);
  return {source:[...source,ops.source].join("\n"),ts:[...ts,ops.ts].join("\n")};
}

export function visitorPredicates(scope:RecordScope,a:Capture,used:ContextUse){
  const source:Row=[],ts:Row=[];
  const context=binding(scope,a.context,"enum"),d=decl(context);
  const tags=variants(d.row.slice(formals(context).end+1,-1));
  const predicates=new Set(used.predicates);
  for(const impl of implementations(context)){
    if(impl.trait.length)continue;
    const selected:Row=[];
    for(const item of members(impl.row,impl.open)){
      const name=item.row[item.start+1];
      if(!predicates.has(name))continue;
      const row=item.row.slice(item.start),negative=row[row.indexOf("{")+1]==="!";
      const rule=shape(row,"fn @test(self)->bool{"+(negative?"!":"")+"matches!(self,@context::@tag(..))}",{test:name,context:a.context});
      if(!rule||!tags.has(rule.tag)||item.vis!=="pub")throw SyntaxError("unverified context predicate");
      selected.push(item.row.join(" "));
      ts.push("export function "+typeName(name)+"(self: "+a.context+"): bool { return self.tag "+(negative?"!==":"===")+" "+JSON.stringify(rule.tag)+"; }");
      predicates.delete(name);
    }
    if(selected.length)source.push(impl.row.slice(0,impl.open+1).join(" ")+"\n"+selected.join("\n")+"\n}");
  }
  if(predicates.size)throw SyntaxError("missing visitor context predicate");
  return {source:source.join("\n"),ts:ts.join("\n")};
}
