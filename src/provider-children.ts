import {bind,inside} from "./choice-head";
import {definition,distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {sameBinding} from "./input-shapes";
import {signature} from "./lint-handler";
import {typeName} from "./record-fields";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";
import {readDirective,type Directives} from "./use";

// Module roots that delegate registration to direct children can import
// the original modules. Build the table type from those actual exports,
// preserving the order of both calls and individual field assignments.
export function providerChildren(tokens:Row,get:()=>RecordIndex){
  if(!tokens.includes("mod")||!tokens.includes("Providers")||!tokens.includes("mut"))return;
  const row:Row=[],comments:{at:number;text:string}[]=[];
  for(const word of tokens){
    if(word.startsWith("//"))comments.push({at:row.length,text:word});
    else row.push(word);
  }
  const d:Directives={uses:[],modules:[]},positions:number[]=[];
  let i=0;
  while(row[i]==="mod"){
    if(row[i+2]!==";")return;
    positions.push(i);
    const end=readDirective(row,i,d);
    if(end<=i)return;
    i=end;
  }
  if(!positions.length||row[i]!=="use")return;
  const use=i;
  i=readDirective(row,i,d);
  if(i<=use||d.uses.length!==1||d.modules.length!==positions.length)return;
  const [imported]=d.uses;
  if(imported.vis||imported.glob||imported.path.join("::")!=="rustc_middle::query::Providers"||imported.local!=="Providers")return;
  const header=bind(row.slice(i),"pub fn @register(@table:&mut Providers) @@body");
  if(!header)return;
  const body=inside(header.body);
  const register=typeName(header.register[0]),table=typeName(header.table[0]),mods=d.modules.map(m=>typeName(m.name));
  const offset=i+row.slice(i).indexOf("{")+1;
  const calls:{at:number;id:string;name:string;slot?:string}[]=[];
  for(let start=0;start<body.length;){
    const end=body.indexOf(";",start);
    if(end<0)return;
    const expr=body.slice(start,end+1),args={table:header.table};
    const a=bind(expr,"@id::@name(@table);",args)??bind(expr,"@table.@slot=@id::@name;",args);
    if(!a)return;
    calls.push({at:offset+start,id:a.id[0],name:typeName(a.name[0]),slot:a.slot?.[0]});
    start=end+1;
  }
  if(!calls.length||calls.some(c=>!mods.includes(c.id)))return;
  const ctx=get(),s=ctx.scope;
  const query=definition(s,imported.local,"struct","rustc_middle::queries");
  const provider=s.find([imported.local]);
  need(provider?.name==="Providers"&&sameBinding(s.find(imported.path),provider),"unresolved provider declaration");
  const fields=new Set<string>(),types:Row=[],references:Row=[],lines:Row=[];
  distinct([...mods,register,table,"Providers","T"]);
  const notes=(at:number,pad="")=>{
    while(comments.length&&comments[0].at<=at)lines.push(pad+comments.shift()!.text);
  };
  const modules=new Map(mods.map((id,index)=>{
    const child=s.child(id),binding=s.find([id]);
    need(child&&child.local&&binding?.kind==="mod"&&binding.name===id&&binding.owner.id===s.id,"expected child query module "+id);
    const spec=ctx.link(child);
    const ts=ctx.load(child);
    need(ts,"missing registered module "+id);
    references.push(`import type * as ${id} from "${spec}";`);
    notes(positions[index]);
    lines.push(`import * as ${id} from "${ctx.relative(child)}";`);
    return [id,{child,ts}];
  }));
  need(new Set(calls.map(c=>c.id)).size===modules.size,"unregistered child");
  const statements:Row=[];
  for(const {id,name,slot} of calls){
    const {child,ts}=modules.get(id)!;
    const f=s.find([id,name]),decl=child.source().items.get(name);
    need(f?.kind==="fn"&&f.name===name&&f.owner.id===child.id&&decl&&s.accessible(child,decl.vis),"private or unresolved query "+name);
    const head=ts.match(new RegExp("^export\\s+function\\s+"+name+"\\s*(<\\w+>)?\\s*\\(","m"));
    need(head,"missing query export "+name);
    const callable=id+"."+name+(head[1]?"<T>":"");
    if(slot){
      need(name===slot&&!fields.has(slot),"unmatched query field "+slot);
      signature(query,"query "+slot+"(");
      types.push("{"+name+"?:typeof "+callable+"}");
      statements.push(table+"."+slot+"="+id+"."+name+";");
      fields.add(slot);
    }else{
      const sig=decl.row.slice(decl.start,decl.row.indexOf("{",decl.start));
      need(bind(sig,"fn @fn(@arg:&mut Providers)",{fn:[name]})&&
        sameBinding(child.find(["Providers"]),provider),"mismatched provider input "+name);
      types.push("Parameters<typeof "+callable+">[0]");
      statements.push(id+"."+name+"("+table+");");
    }
  }
  const spec=ctx.provide(query,s.id.replaceAll("::","."),references.join("\n")+
    "\nexport type Providers<T>=\n    "+types.join(" &\n    ")+";\n");
  notes(use);
  lines.push(`import type {Providers} from "${spec}";`,"");
  notes(i);
  lines.push(`export function ${register}<T>(${table}:Providers<T>){`);
  for(const [pos,statement] of statements.entries()){
    notes(calls[pos].at,"    ");
    lines.push("    "+statement);
  }
  notes(row.length-1,"    ");
  lines.push("}");
  notes(row.length);
  return lines.join("\n")+"\n";
}
