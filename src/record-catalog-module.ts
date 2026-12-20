import {optionalMatch} from "./record-optional-match";
import {NameTable} from "./record-names";
import {OrdinalMethods} from "./record-ordinal";
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {catalogInput,catalogRules,type Catalog} from "./record-catalog";
import {callbacks,visitGroups} from "./record-callbacks";
import {characters,choiceRows} from "./record-catalog-choices";
import {catalogFilters} from "./record-catalog-filters";
import {catalogProjection,type CatalogProjection} from "./record-catalog-projection";
import {indent,stringToken} from "./record-code";
import type {Delegate} from "./record-delegates";
import {memberName,typeName} from "./record-fields";
import type {RecordIndex,RecordScope} from "./record-index";
import {methodRows,shape,type Invocation,type Macro} from "./record-repetitions";
import {groupEnd,identifierToken} from "./rust";
import {readDirective,visibility,type Directives} from "./use";

type Block={id:string;comments:Row;body:Row;exported?:boolean};
type Call=Block&{notes:Map<number,Row>};

function plan(tokens:Row){
  if(!tokens.includes("impl")||!tokens.includes("!")||!tokens.includes("use"))return;
  const imports:Directives={uses:[],modules:[]},header:Row=[];
  const calls:Call[]=[],impls:Block[]=[],functions:Block[]=[];
  let comments:Row=[],local:Row|undefined;
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){comments.push(tokens[i++]);continue;}
    if(!calls.length&&tokens[i]==="use"){
      header.push(...comments);comments=[];
      i=readDirective(tokens,i,imports);
      continue;
    }
    const vis=visibility(tokens,i);
    if(tokens[vis.end]==="fn"&&impls.length===1&&calls.length===1){
      if(vis.scope&&vis.scope!=="crate")return;
      const h=functionHeader(tokens,vis.end);
      if(!h||tokens[h.body]!=="{")return;
      const end=groupEnd(tokens,h.body),body:Row=[];
      for(const t of tokens.slice(vis.end,end))(t.startsWith("//")?comments:body).push(t);
      functions.push({id:typeName(h.name),comments,body,exported:!!vis.scope});
      comments=[];
      i=end;
      continue;
    }
    if(!local&&tokens[i]==="macro_rules"&&tokens[i+1]==="!"&&tokens[i+3]==="{"&&calls.length===2&&impls.length===1){
      const end=groupEnd(tokens,i+3);
      local=[];
      for(const t of tokens.slice(i,end))(t.startsWith("//")?comments:local).push(t);
      i=end;
      continue;
    }
    const impl=tokens[i]==="impl";
    if(tokens[i+2]!=="{"||!impl&&tokens[i+1]!=="!")return;
    if(impl?calls.length!==impls.length+1:calls.length!==impls.length||calls.length>=2)return;
    const id=typeName(tokens[i+Number(impl)]);
    const end=groupEnd(tokens,i+2),body:Row=[],notes=new Map<number,Row>();
    for(const token of tokens.slice(i+3,end-1)){
      if(!token.startsWith("//"))body.push(token);
      else if(impl)comments.push(token);
      else{
        const at=notes.get(body.length)??[];
        at.push(token);
        notes.set(body.length,at);
      }
    }
    if(impl)impls.push({id,comments,body});
    else calls.push({id,comments,body,notes});
    comments=[];
    i=end;
  }
  if(calls.length!==2||!impls.length||calls[0].body[1]!==impls[0].id||
     impls[1]&&calls[1].body[1]!==impls[1].id||calls[0].body[0]!==calls[1].body[0]||
     calls[0].body[1]!==calls[1].body[2])return;
  return {header,uses:imports.uses,calls,impls,functions,local,footer:comments};
}

function invocation(scope:RecordScope,call:Call):Invocation|undefined{
  const macro=scope.macro([call.id]);
  if(macro&&macro.name===call.id&&macro.owner!==scope)return {name:call.id,input:call.body,macro};
}

function typeInput(g:CatalogProjection,row:Row){
  if(!row.length)throw SyntaxError("empty catalogue type");
  const v=g.value.cases.get(row[0]);
  if(!v)throw SyntaxError("unresolved catalogue type "+row[0]);
  if(row.length===1&&!v.tuple&&!v.fields)return JSON.stringify(v.name);
  if(row.length===4&&v.tuple&&row[1]==="("&&row[3]===")"&&/^\d+$/.test(row[2])&&BigInt(row[2])<(1n<<64n))
    return "["+JSON.stringify(v.name)+", "+BigInt(row[2])+"n]";
  throw SyntaxError("invalid catalogue type "+row.join(" "));
}

function typedRows(scope:RecordScope,g:CatalogProjection,macro:Macro,input:Row){
  // Derive both values and gating symbols from the selected expansion.
  // Group consecutive rows without changing order or losing a repeated key.
  const row=scope.expand([macro.name],input);
  if(!row||!shape(row.slice(0,10),"{ use super::@type::*; &[",{type:g.n.Value})||
     groupEnd(row,9)!==row.length-1||row.at(-1)!=="}")
    throw SyntaxError("expected a borrowed type table");
  const rows=new Map<string,string[]>();
  let last:string|undefined;
  for(const pair of parts(row.slice(10,-2),true)){
    if(pair[0]!=="("||groupEnd(pair,0)!==pair.length)throw SyntaxError("expected type and symbol");
    const fields=parts(pair.slice(1,-1),true);
    if(fields.length!==2)throw SyntaxError("invalid type row");
    let key="_";
    if(fields[1].join("")!=="None"){
      const feature=shape(fields[1],"Some(rustc_span::sym::@feature)");
      const value=feature&&scope.find(["rustc_span","sym",feature.feature])?.symbolValue;
      // A Rust symbol's text can contain punctuation absent from its
      // identifier. Integer property names would reorder the table in JS.
      if(!value||value==="_"||value==="__proto__"||/^(0|[1-9][0-9]*)$/.test(value))
        throw SyntaxError("unsupported table feature");
      key=identifierToken(value)?memberName(value):JSON.stringify(value);
    }
    if(rows.has(key)&&last!==key)throw SyntaxError("non-contiguous feature "+key);
    const values=rows.get(key)??[];
    values.push(typeInput(g,fields[0]));
    rows.set(key,values);
    last=key;
  }
  const fields=[...rows].map(([k,v])=>k+": ["+v.join(", ")+"]");
  return macro.name+"({ "+fields.join(", ")+" })";
}

function member(scope:RecordScope,g:CatalogProjection,c:Catalog,macro:Macro,row:Row,decl:Delegate,writer?:NameTable){
  const h=functionHeader(row,0)!;
  const count=decl.arities.get(c.tag);
  if(h.params[0]?.join("")!=="self"||count===undefined||h.params.length!==count+1)
    throw SyntaxError("unexpected payload receiver or arity for "+decl.id);
  const ids:string[]=[];
  const params=h.params.slice(1).map((entry,i)=>{
    const arg=parameter(entry),expected=decl.params[i].type;
    if(!arg||arg.mutable||ids.includes(arg.name))throw SyntaxError("invalid payload parameter");
    const type=arg.type.join("");
    if(type!==expected&&!(expected===g.n.Arch&&type==="super::"+g.n.Arch)&&
       !(expected==="fmt.Write"&&type==="&mutdynfmt::Write"))throw SyntaxError("mismatched payload parameter "+arg.name);
    ids.push(typeName(arg.name));
    return arg.name+": "+expected;
  });
  const body=row.slice(h.body+1,-1),out=h.result.join("");
  const signature=(out:string)=>"("+params.join(", ")+") => "+out;
  const method=(factory:string,out:string,value:string)=>h.name+": "+factory+"<"+signature(out)+">("+value+"),";
  const table=(value:(row:Row)=>string)=>choiceRows({
    keys:c.classes,named:!!c.entries.length,arch:g.n.Arch,variants:g.arches,
    params:ids,body,value,panic:scope.prelude("unreachable")
  });
  switch(decl.kind){
    case "chars":
      if(out!=="&'static[char]")throw SyntaxError("unsupported modifier table");
      return method("cases","$static<[char]>",body[0]==="match"?table(characters):"{ _: "+characters(body)+" }");
    case "suggest":case "default":case "info":
      if(out!==(decl.kind==="suggest"?"Option<Self>":decl.result))
        throw SyntaxError("unsupported optional result in "+h.name);
      if(body.join("")==="None")return method(decl.kind==="suggest"?"opt":"fixed",out,"None");
      return optionalMatch(c,g,decl,ids,params,body,out);
    case "pairs":
      if(out!=="&'static[("+g.n.Value+",Option<Symbol>)]")throw SyntaxError("expected static paired slice");
      return method("cases","$static<[["+g.n.Value+", Option<Symbol>]]>",table(expr=>{
        if(expr.join("")==="&[]")return "[]";
        if(expr[0]!==macro.name||expr[1]!=="!"||expr[2]!=="{"||groupEnd(expr,2)!==expr.length)
          throw SyntaxError("unsupported table value "+expr.slice(0,4).join(" "));
        return typedRows(scope,g,macro,expr.slice(3,-1));
      }));
    case "write":{
      if(out!=="fmt::Result")throw SyntaxError("unsupported format result");
      const names={out:ids[0],name:g.n.name};
      const emit=h.name+": write_name satisfies "+signature(decl.result)+",";
      if(shape(body,"@out.write_str(self.@name())",names))return emit;
      const pattern=body[5]&&stringToken(body[5]);
      if(pattern&&/^[^{}]*\{\}$/.test(pattern)&&scope.prelude("write")&&
         shape(body.toSpliced(5,1,"pattern"),"write!(@out,pattern,self.@name())",names))
        return "prefix: "+JSON.stringify(pattern.slice(0,-2))+",\n"+emit;
      if(!writer)throw SyntaxError("unsupported formatting body");
      return writer.render(body,ids,g.n.name,h.name,params);
    }
    default:throw SyntaxError("unimplemented catalogue method "+h.name);
  }
}
function callbackTable(c:Catalog,row:Row){
  const program=callbacks(row,c.item,c.entries.map(e=>e.id));
  const {name,local,captures}=program;
  const groups=visitGroups(program);
  const keyed=groups.length===1&&[2,3].includes(groups[0].positions.length);
  const pairs=keyed&&groups[0].positions.length===2;
  if(["Map","Object","Record","links","rows"].includes(local))
    throw SyntaxError("conflicting local rule name "+local);
  const lines=["const links = new Map<string, string[]>();"];
  for(const {positions,rows} of groups){
    const matches=captures.filter(row=>row.length===positions.length);
    const slots=matches.length===1?matches[0].map(typeName):positions.map((_,i)=>"r"+i);
    if(new Set(slots).size!==slots.length||slots.some(v=>["links","rows","Object"].includes(v)))
      throw SyntaxError("conflicting callback captures");
    const targets=keyed&&!pairs?slots[0]+", ["+slots.slice(1).join(", ")+"]":slots.join(", ");
    const source=keyed?"Object.entries(rows)":"[\n"+indent(rows.map(keys=>list(keys)+",").join("\n"))+"\n]";
    lines.push("for (const ["+targets+"] of "+source+") {");
    for(const [i,indices] of positions.entries())
      lines.push("    links.set("+slots[i]+", ["+indices.map(j=>slots[j]).join(", ")+"]);");
    lines.push("}");
  }
  lines.push("return links;");
  // Keyed rows preserve the identifier and keep the other columns ordered.
  // The rule is called once, and each receiver keeps its ordered results.
  if(keyed){
    const entries=groups[0].rows.map(([key,...values])=>memberName(key)+": "+(pairs?JSON.stringify(values[0]):list(values)));
    const body="function "+local+"(rows: Record<string, "+(pairs?"string":"string[]")+">) {\n"+indent(lines.join("\n"))+"\n}\n"+
      "return "+local+"({\n"+indent(entries.join(",\n"))+"\n});";
    return name+": (function() {\n"+indent(body)+"\n})(),";
  }
  return name+": (function "+local+"() {\n"+indent(lines.join("\n"))+"\n})(),";
}

function implementation(scope:RecordScope,g:CatalogProjection,c:Catalog,macro:Macro,block:Block,category:boolean,extra?:OrdinalMethods,writer?:NameTable,dispatch?:string){
  const delegates=category?g.bucket:g.item;
  const route=delegates.routes.get(c.tag);
  if(route?.binding?.owner!==scope||route.binding.name!==block.id||route.empty)
    throw SyntaxError("inconsistent catalogue payload "+block.id);
  const required=new Map<string,Delegate>();
  for(const d of delegates.methods.values()){
    if(category?["pairs","chars","default","info","suggest"].includes(d.kind):
        d.kind==="write"||d.kind==="visit"&&d.arities.has(c.tag))required.set(d.id,d);
  }
  const rendered:string[]=[];
  if(!category)rendered.push("impl: "+JSON.stringify(c.item)+",");
  for(const [id,row] of methodRows(block.body)){
    const d=required.get(id);
    if(!d&&extra?.add(id,row))continue;
    if(!d)throw SyntaxError("unsupported payload method "+id);
    rendered.push(d.kind==="visit"?callbackTable(c,row):member(scope,g,c,macro,row,d,writer));
    required.delete(id);
  }
  if(dispatch)rendered.push(dispatch);
  if(required.size)throw SyntaxError("missing payload method "+[...required.keys()][0]);
  return "{\n"+indent(rendered.join("\n"))+"\n}";
}

function list(values:string[]){
  return "["+values.map(v=>JSON.stringify(v)).join(", ")+"]";
}

function entries(call:Call,c:Catalog){
  const comments=call.notes.entries();
  let note=comments.next();
  function before(position:number){
    const lines:Row=[];
    while(!note.done&&note.value[0]<=position){
      lines.push(...note.value[1]);
      note=comments.next();
    }
    return lines;
  }
  const rows:string[]=[],errors:string[]=[];
  let cursor=4;
  for(const e of c.entries){
    if(call.body[cursor]!==e.id)throw SyntaxError("catalogue row position");
    const classes=e.classes.length===1?e.classes[0]:"["+e.classes.join(", ")+"]";
    const filters=e.filters.length?", "+list(e.filters):"";
    rows.push(...before(cursor),memberName(e.id)+": ["+classes+", "+list(e.names)+filters+"],");
    cursor=groupEnd(call.body,call.body.indexOf("[",cursor))+2*e.filters.length+1;
  }
  for(const [labels,msg] of c.errors){
    if(call.body[cursor]!=="#")throw SyntaxError("catalogue error position");
    errors.push(...before(cursor),"["+list(labels)+", "+JSON.stringify(msg)+"],");
    cursor=groupEnd(call.body,cursor+3)+3;
  }
  (errors.length?errors:rows).push(...before(call.body.length));
  const data=rows.length?"{\n"+indent(rows.join("\n"))+"\n}":"{}";
  const diagnostics=errors.length?"[\n"+indent(errors.join("\n"))+"\n]":"[]";
  return data+(c.entries.length||errors.length?", "+diagnostics:"");
}

function render(p:NonNullable<ReturnType<typeof plan>>,scope:RecordScope,g:CatalogProjection,c:Catalog,slice:Macro){
  const {n}=g,[first,second]=p.calls;
  const withItems=c.entries.length>0;
  const checks=p.functions.length||c.entries.some(e=>e.filters.length)?catalogFilters(scope,g,c,p.functions):undefined;
  const original=[n.Arch,n.Value,n.Info];
  const typed=p.impls[0].body.includes(g.size.name);
  if(typed){
    const size=scope.find([g.size.name]);
    if(!size||size.name!==g.size.name||size.owner!==slice.owner||!g.info.convertible)
      throw SyntaxError("missing tuple conversion or size type");
    original.splice(1,0,g.size.name);
    if(!scope.prelude("Into")&&scope.find(["Into"])?.external!=="core::convert::Into")
      throw SyntaxError("unverified Into binding");
  }
  const imports=new Set(["Symbol",...original,...(typed&&!scope.prelude("Into")?["Into"]:[]),...(withItems?["fmt"]:[]),...(checks?.uses??[])]);
  for(const u of p.uses){
    if(u.glob||u.vis||u.path.at(-1)!==u.local||!imports.delete(u.local))
      throw SyntaxError("unverified catalogue import "+u.local);
  }
  if(imports.size)throw SyntaxError("incomplete catalogue imports");
  if(withItems!==(p.impls.length===2))throw SyntaxError("missing or unnecessary payload impl");
  if(withItems){
    if(scope.find(["fmt","Write"])?.external!=="core::fmt::Write"||
       scope.find(["fmt","Result"])?.external!=="core::fmt::Result")
      throw SyntaxError("unresolved format trait");
  }else{
    const omitted=g.item.routes.get(c.tag);
    if(!omitted?.empty||omitted.binding?.owner!==scope||omitted.binding.name!==c.item)
      throw SyntaxError("unproven empty catalogue");
  }
  const classes=implementation(scope,g,c,slice,p.impls[0],true);
  const extra=new OrdinalMethods(scope,c,[n.name,n.category,n.validate,...[...g.item.methods.values()].map(d=>d.id)]);
  const writer=new NameTable(scope,p.local,c,n.Arch,g.arches);
  const methods=withItems?implementation(scope,g,c,slice,p.impls[1],false,extra,writer,checks?.dispatch):undefined;
  if(p.local&&!writer.id)throw SyntaxError("unused name macro");
  const methodsBody="{\n"+indent(extra.methods.join("\n"))+"\n}";
  const additional=extra.methods.length?", "+(writer.calls.length?"$impl":methodsBody):"";
  for(const id of writer.calls){
    if(!extra.names.has(id))throw SyntaxError("missing ordinal method "+id);
  }
  const flag=[...g.bucket.methods.values()].some(d=>d.params.slice(0,d.arities.get(c.tag)??0).some(p=>p.type==="bool"));
  const compat=[...(withItems?["fmt"]:[]),"$static","Option","char","Symbol",...(flag||checks?["bool"]:[]),...(checks?.compat??[])];
  const parent=[...original,first.id,"Self","opt",...(classes.includes(": fixed<")?["fixed"]:[]),
    ...(typed?["keyed"]:[]),"cases",slice.name,second.id,...(withItems?["write_name"]:[]),...(checks?.factory?["filter"]:[])];
  if(additional||writer.id||writer.uses.length)parent.push("Reg");
  for(const id of writer.uses)if(!compat.includes(id))compat.push(id);
  for(const [k,v] of writer.tags)extra.ordinals.set(k,v);
  if(additional)compat.push("u32");
  if((additional||typed)&&!compat.includes("Some"))compat.push("Some");
  if(!compat.includes("None"))compat.push("None");
  const names=withItems?c.classes.map(typeName):[];
  const bound=[...compat,...parent,"Map","Object","Record",...(typed?["from","Error","BigInt"]:[]),...names,c.bucket,c.item,...(writer.id?[writer.id]:[]),
    ...(checks?[n.Model,n.Target,...checks.locals,...checks.values]:[])];
  if(new Set(bound).size!==bound.length)throw SyntaxError("conflicting catalogue names");
  const keys=names.length?"["+names.join(", ")+"]":list(c.classes);
  const lines=[...p.header,'import { '+compat.join(", ")+' } from "@rc2ts/compat";',
    'import { '+parent.join(", ")+' } from ".";',...(checks?[checks.types]:[]),"",
    ...first.comments,...Array.from(first.notes.values()).flat(),...p.impls[0].comments,
    ...(typed?["const { from } = "+n.Info+";"]:[]),
    ...(names.length?["const "+names.map(id=>id+" = "+JSON.stringify(id)).join(", ")+";"]:[]),
    "export const "+c.bucket+" = "+first.id+"("+JSON.stringify(c.tag)+", "+JSON.stringify(c.bucket)+", "+keys+", "+classes+");","",
    ...(checks?.lines??[]),...second.comments,...(p.impls[1]?.comments??[]),
    ...(extra.ordinals.size?[extra.tags()]:[]),...extra.tables,
    ...(writer.calls.length?["const $impl = "+methodsBody+";"]:[]),
    "export const "+c.item+" = "+second.id+"("+c.bucket+", "+entries(second,c)+(methods?", "+methods:"")+(checks?.rules?", "+checks.rules:additional?", undefined":"")+additional+");",
    ...p.footer];
  return lines.join("\n")+"\n";
}

export function catalogModule(tokens:Row,index:()=>RecordIndex){
  const p=plan(tokens);
  if(!p)return;
  const ctx=index(),{scope}=ctx;
  const first=invocation(scope,p.calls[0]),second=invocation(scope,p.calls[1]);
  if(!first||!second||first.macro.owner!==second.macro.owner)return;
  const macros=new Set<string>();
  const body=p.impls[0].body;
  for(let i=1;i<body.length;i++)if(body[i]==="!"&&body[i+1]==="{"&&identifierToken(body[i-1]))macros.add(body[i-1]);
  if(macros.size!==1)return;
  const name=[...macros][0],slice=scope.macro([name]);
  if(!slice||slice.name!==name||slice.owner!==first.macro.owner)return;
  const grammar=catalogRules(first.macro,second.macro);
  const c=catalogInput(scope,first,second,grammar.entry.invalid);
  const group=catalogProjection(ctx,first.macro,second.macro,slice);
  const ts=render(p,scope,group,c,slice);
  group.publish();
  return ts;
}
