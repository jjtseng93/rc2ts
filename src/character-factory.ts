// Static enum factories over a UTF-8 character iterator. Binding types
// flow into each arm independently. A find advances the same iterator,
// so an earlier next() is consumed exactly once.
import {characterApi} from "./character-api";
import type {EnumFields} from "./enum-methods";
import {parts,type Row} from "./item-syntax";
import {members,method} from "./receiver-types";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import type {RecordBinding} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd} from "./rust";
import type {ResolveUse,Use} from "./use";

// Symbol is represented by a string only for the indexed interned
// symbol type. Require a shared receiver and a borrowed str result.
function stringView(b:RecordBinding|undefined){
  if(!b?.symbolType||!b.owner.local||!b.owner.primitive("str"))return false;
  let count=0;
  for(const {row,start} of b.owner.source().implementations){
    if(row[start+1]!==b.name||row[start+2]!=="{"||!row.includes("as_str"))continue;
    for(const d of members(row,start+2)){
      if(d.row[d.start]!=="fn"||d.row[d.start+1]!=="as_str")continue;
      const h=d.row.slice(d.start,d.row.indexOf("{",d.start));
      if(d.vis!=="pub"||!shape(h,"fn as_str(&self)->&str"))return false;
      count++;
    }
  }
  return count===1;
}

function factory(owner:string,fields:EnumFields,raw:Row,resolve:ResolveUse,uses:Use[],bindings:Set<string>,
    translate:(rs:string)=>string){
  const comments=raw.filter(t=>t.startsWith("//"));
  const [d,more]=members(raw.filter(t=>!t.startsWith("//")),0);
  const fn=d&&method(d);
  if(!fn?.body||more||d.attrs.length||!d.vis||fn.receiver||fn.params.length!==1||fn.generics.length||
     fn.predicates.length||fn.result.join(" ")!=="Self"||d.row[d.start]!=="fn"||fields.has(fn.name)||
     !resolve.recordIndex||bindings.has("Chars")||bindings.has("Error")||bindings.has("undefined")||bindings.has(owner+"Value"))return;
  const [arg]=fn.params,id=typeName(arg.name),methodName=memberName(fn.name);
  const type=typeName(arg.type[0]),binding=uses.find(u=>!u.glob&&u.local===type);
  if(arg.type.length!==1||!binding||!resolve.isSymbol?.(binding)||id===owner||["undefined","Chars","Error"].includes(id))return;
  const ctx=resolve.recordIndex(),scope=ctx.scope;
  if(!scope.prelude("Some")||!scope.primitive("char")||!stringView(scope.find([type])))return;
  // Keep one object shape across arms. Otherwise Native AOT loses the
  // payload types when a unit or another data variant follows a branch.
  const slots=[...new Set([...fields.values()].flatMap(v=>v?[...v.keys()]:[]))];
  if(slots.includes("__proto__")||slots.includes("tag"))return;
  const calls=new Set<string>();
  let module:string|undefined;
  function predicate(path:string,name:string){
    if(module&&module!==path||bindings.has(path)||["Chars","Error","undefined"].includes(path))throw SyntaxError("ambiguous character module");
    module=typeName(path);
    calls.add(memberName(name));
    return path+"."+name;
  }
  const lines=["    "+methodName+"("+id+": "+type+"): "+owner+"Value {"];
  function block(input:Row,indent:string,outer:Map<string,string>){
    const locals=new Map(outer);
    function bind(name:string,kind:string){
      if(locals.has(name)||bindings.has(name)||["Error","Chars","undefined",module].includes(name))
        throw SyntaxError("conflicting factory binding "+name);
      locals.set(typeName(name),kind);
    }
    let row=input;
    while(row[0]==="let"){
      const end=row.indexOf(";");
      if(end<0)throw SyntaxError("missing let terminator");
      const stmt=row.slice(0,end);
      row=row.slice(end+1);
      const init=shape(stmt,"let mut @iter = @arg.as_str().chars()",{arg:id});
      if(init){
        bind(init.iter,"Chars");
        lines.push(indent+"const "+init.iter+" = new Chars("+id+");");
        continue;
      }
      const find=shape(stmt.slice(0,-2),"let @x = @iter.find(|@a| !@path::@fn(*@a)).expect(");
      const message=find&&stringToken(stmt.at(-2)!);
      if(!find||stmt.at(-1)!==")"||message===undefined||locals.get(find.iter)!=="Chars")
        throw SyntaxError("invalid character lookup");
      const next=find.iter+".next()",test=predicate(find.path,find.fn),x=find.x;
      bind(x,"char");
      lines.push(indent+"let "+x+" = "+next+";",indent+"while ("+x+" !== null && "+test+"("+x+")) "+x+" = "+next+";",
        indent+"if ("+x+" === null) throw Error("+JSON.stringify(message)+");");
    }
    if(row[0]==="if"){
      const open=row.indexOf("{"),end=groupEnd(row,open);
      if(row[end]!=="else"||row[end+1]!=="{"||groupEnd(row,end+1)!==row.length)throw SyntaxError("expected else");
      const head=row.slice(1,open),next=shape(head,"let Some(@c) = @iter.next()"),before=new Map(locals);
      if(next&&locals.get(next.iter)==="Chars"){
        bind(next.c,"char");
        lines.push(indent+"const "+next.c+" = "+next.iter+".next();",indent+"if ("+next.c+" !== null) {");
      }else{
        const p=shape(head,"@path::@fn(@c)");
        if(!p||locals.get(p.c)!=="char")throw SyntaxError("invalid character guard");
        lines.push(indent+"if ("+predicate(p.path,p.fn)+"("+p.c+")) {");
      }
      block(row.slice(open+1,end-1),indent+"    ",locals);
      lines.push(indent+"} else {");
      block(row.slice(end+2,-1),indent+"    ",before);
      lines.push(indent+"}");
      return;
    }
    if(![owner,"Self"].includes(row[0])||row[1]!=="::"||!fields.has(row[2]))throw SyntaxError("unknown enum result");
    const variant=fields.get(row[2]),key=owner+"."+row[2];
    if(!variant){
      if(row.length!==3)throw SyntaxError("invalid unit variant");
    }else{
      if(row[3]!=="{"||groupEnd(row,3)!==row.length)throw SyntaxError("unsupported enum result");
      const names=parts(row.slice(4,-1)).map(p=>{
        if(p.length!==1||!variant.has(p[0])||variant.get(p[0])!==locals.get(p[0]))throw SyntaxError("invalid enum field");
        return p[0];
      });
      if(names.length!==variant.size||new Set(names).size!==variant.size)throw SyntaxError("incomplete enum fields");
    }
    const args=slots.map(k=>variant?.has(k)?k:k+": undefined");
    lines.push(indent+"return { tag: "+key+", "+args.join(", ")+" };");
  }
  block(fn.body,"        ",new Map([[id,type]]));
  if(!module||raw.some((t,i)=>t===module&&raw[i+1]!=="::"))return;
  const spec=characterApi(ctx,module,calls,translate);
  return {type,slots,lines:[...comments.map(t=>"    "+t),...lines,"    },"],
    dependency:"import * as "+module+" from "+JSON.stringify(spec)+";"};
}
export function characterFactory(...args:Parameters<typeof factory>){
  try{return factory(...args);}
  catch(error){if(!(error instanceof SyntaxError))throw error;}
}
