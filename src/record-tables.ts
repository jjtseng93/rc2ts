import type {Row} from "./item-syntax";
import type {RecordIndex} from "./record-index";
import {definition,projections,publishProjections,renderImports} from "./record-projection";
import {RecordSchema} from "./record-schema";
import {recordItems,RecordFunctions,signature} from "./record-functions";

// A table and its constructors are a complete module. The table type
// belongs here even when the key enum lives in an incomplete parent.
export function recordTable(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("collect")||!tokens.includes("type")||!tokens.includes("map"))return;
  const plan=recordItems(tokens);
  if(!plan)return;
  const aliases=plan.items.filter(i=>i.row[i.start]==="type");
  if(aliases.length!==1||!plan.items.every(i=>["type","fn"].includes(i.row[i.start])))return;
  const alias=aliases[0],name=alias.row[alias.start+1];
  const ctx=index(),{scope}=ctx;
  const schema=new RecordSchema(),binding=schema.find(scope,[name]);
  if(!binding||binding.owner!==scope||binding.kind!=="type")return;
  const def=schema.include(binding);
  if(def.source!==alias.row.join(" ")||def.alias?.name!=="BTreeMap")return;
  const key=def.alias.args[0].def;
  if(!key?.choices||key.owner===scope||schema.modules.size!==2)return;
  const code=new RecordFunctions(schema,scope,ctx.env);
  for(const item of plan.items)if(item!==alias){
    const fn=signature(schema,scope,item.row,item.start,item.vis);
    if(fn.result.def!==def||code.functions.has(fn.name))throw SyntaxError("unexpected table function "+fn.name);
    code.functions.set(fn.name,fn);
  }
  const lines:string[]=[];
  for(const item of plan.items){
    lines.push(...item.comments,item===alias?definition(code,def).ts:code.emit(code.functions.get(item.row[item.start+1])!),"");
  }
  if(plan.uses.some(u=>!code.imports.has(u.local)))throw SyntaxError("unused or unverified table import");
  const providers=projections(schema,key,ctx.env);
  providers.delete(scope);
  publishProjections(ctx,providers);
  const imports=renderImports(code.imports,s=>providers.get(s)!.spec,plan.uses.map(u=>u.local));
  return [...plan.header,...imports,"",...lines,...plan.footer].join("\n");
}
