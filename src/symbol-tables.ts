// Symbol constants, typed tuple tables with function items, and indexes
// built from those tables. Resolve every path before emitting its value.
import {functionHeader,parameter,parts,type Row} from "./item-syntax";
import {indent,RecordCode,stringToken} from "./record-code";
import {typeName,memberName} from "./record-fields";
import {recordItems} from "./record-functions";
import type {RecordIndex,RecordScope} from "./record-index";
import {definition,publishProjections,renderImports} from "./record-projection";
import {RecordSchema} from "./record-schema";
import {groupEnd} from "./rust";
import {predicates,type Predicates} from "./symbol-methods";
import {tokenPattern} from "./token-pattern";

type Item=NonNullable<ReturnType<typeof recordItems>>["items"][number];
type Column={type:string;receiver?:string;methods?:Predicates};
const comment=(t:string)=>t.startsWith("//");

class Tables extends RecordCode{
  readonly uses=new Set<string>();
  readonly groups=new Map<RecordScope,Predicates>();
  readonly pointers=new Map<string,Column>();
  readonly tuples=new Map<string,Column[]>();
  readonly slices=new Map<string,string>();
  readonly sets=new Set<string>();
  constructor(readonly ctx:RecordIndex){
    super(new RecordSchema(true),ctx.scope,ctx.env);
  }
  symbol(id:string){
    if(!this.schema.find(this.scope,[id])?.symbolType)throw SyntaxError("expected symbol type "+id);
    return this.use("Symbol",false,undefined,typeName(id));
  }
  pointer(name:string,path:string){
    const b=this.schema.find(this.scope,[path]);
    if(!b||b.owner===this.scope||!this.scope.prelude("bool"))throw SyntaxError("invalid predicate receiver "+path);
    const methods=predicates(this.ctx,b);
    if(this.groups.has(b.owner)&&this.groups.get(b.owner)!==methods)throw SyntaxError("ambiguous predicate owner");
    this.groups.set(b.owner,methods);
    const receiver=this.use(methods.name,true,b.owner,typeName(path));
    this.pointers.set(name,{type:name,receiver,methods});
    return "type "+name+" = (self: "+receiver+") => "+this.use("bool")+";";
  }
  alias(name:string,body:Row){
    const ptr=tokenPattern(body,"fn ( & $receiver ) -> bool");
    if(ptr)return this.pointer(name,ptr.receiver);
    if(body[0]!=="("||groupEnd(body,0)!==body.length)throw SyntaxError("unsupported table alias "+name);
    const cols=parts(body.slice(1,-1)).map((row):Column=>{
      if(row.length!==1)throw SyntaxError("expected a named table column");
      return this.pointers.get(row[0])??{type:this.symbol(row[0])};
    });
    if(cols.length<2)throw SyntaxError("expected a tuple");
    this.tuples.set(name,cols);
    return "type "+name+" = readonly ["+cols.map(c=>c.type).join(", ")+"];";
  }
  cell(row:Row,column:Column){
    const ref=tokenPattern(row,"$base :: $member");
    if(!ref)throw SyntaxError("expected a constant path in table");
    const member=memberName(ref.member);
    if(column.methods){
      if(ref.base!==column.receiver||!column.methods.methods.has(member))
        throw SyntaxError("unverified predicate "+row.join(""));
      return column.receiver+"."+member;
    }
    const value=this.schema.find(this.scope,[ref.base,member])?.symbolValue;
    if(value===undefined)throw SyntaxError("unresolved symbol "+row.join(""));
    this.uses.add(ref.base);
    return JSON.stringify(value);
  }
  slice(name:string,type:string,input:Row){
    const tuple=this.tuples.get(type),columns=tuple??[{type:this.symbol(type)}];
    this.slices.set(name,type);
    const lines:string[]=[];
    for(const part of parts(input,true)){
      lines.push(...part.filter(comment));
      const value=part.filter(t=>!comment(t));
      if(!value.length&&part.length)continue;
      if(tuple&&(value[0]!=="("||groupEnd(value,0)!==value.length))
        throw SyntaxError("expected tuple "+type);
      const cells=tuple?parts(value.slice(1,-1),true):[value];
      if(cells.length!==columns.length)throw SyntaxError("incorrect table width "+name);
      const values=cells.map((v,i)=>this.cell(v,columns[i]));
      lines.push((tuple?"["+values.join(", ")+"]":values[0])+",");
    }
    return "const "+name+": readonly "+type+"[] = [\n"+indent(lines.join("\n"))+"\n];";
  }
  lazySet(name:string,decl:Row){
    const init=tokenPattern(decl.slice(0,14),
      "$lazy < $collection < $symbol > > = $lazy :: new ( || {");
    if(!init||decl.slice(-3).join("")!=="});"||
       this.schema.find(this.scope,[init.lazy])?.external!=="std::sync::lazy_lock::LazyLock"||
       !this.schema.find(this.scope,[init.collection])?.hashSet)
      throw SyntaxError("unverified lazy set "+name);
    const body=decl.slice(14,-3);
    const local=tokenPattern(body.slice(0,10),"let mut $set = $ctor :: default ( ) ;");
    const iter=tokenPattern(body.slice(10,19),"for $key in $table . iter ( ) {");
    if(!local||local.ctor!==init.collection||!iter||iter.key===local.set||iter.table===local.set||
       this.slices.get(iter.table)!==init.symbol||body.at(-1)!==local.set||body.at(-2)!=="}")
      throw SyntaxError("expected a set built from a symbol slice");
    const set=typeName(local.set),key=typeName(iter.key),insert=body.slice(19,-2);
    const plain=tokenPattern(insert,"$set . insert ( * $key ) ;");
    const checked=tokenPattern(insert,
      "if ! $set . insert ( * $key ) { panic ! ( @message , $key ) ; }");
    const bindings=checked??plain;
    if(!bindings||bindings.set!==local.set||bindings.key!==iter.key)
      throw SyntaxError("unsupported set insertion");
    const lazy=this.use("LazyLock",true,undefined,typeName(init.lazy));
    const collection=this.use("FxHashSet",true,undefined,typeName(init.collection));
    const symbol=this.symbol(init.symbol);
    const add=set+".insert("+key+")";
    let loop=add+";";
    if(checked){
      const message=stringToken(checked.message),pieces=message?.split("{}");
      if(!pieces||pieces.length!==2||pieces.some(s=>/[{}]/.test(s))||!this.scope.prelude("panic"))
        throw SyntaxError("unsupported duplicate diagnostic");
      loop="if (!"+add+") {\n    throw Error("+JSON.stringify(pieces[0])+" + "+key+" + "+JSON.stringify(pieces[1])+");\n}";
    }
    this.sets.add(name);
    return ["const "+name+": "+lazy+"<"+collection+"<"+symbol+">> = "+lazy+".new(() => {",
      "    const "+set+" = "+collection+".default<"+symbol+">();",
      "    for (const "+key+" of "+iter.table+") {",indent(indent(loop)),"    }","    return "+set+";","});"].join("\n");
  }
  lookup(name:string,row:Row){
    const h=functionHeader(row,0);
    const p=h&&h.params.length===1&&parameter(h.params[0]);
    if(!h||!p||p.mutable||p.type.length!==1)throw SyntaxError("expected one lookup key");
    const key=typeName(p.name),signature="function "+name+"("+key+": "+this.symbol(p.type[0])+"): ";
    const body=row.slice(h.body+1,-1),table=body[0];
    if(key===table)throw SyntaxError("shadowed table "+table);
    const contains=tokenPattern(body,"$set . contains ( & $key )");
    if(contains&&contains.key===key&&this.sets.has(table)&&h.result.join("")==="bool"&&this.scope.prelude("bool"))
      return signature+this.use("bool")+" {\n    return "+table+".force().contains("+key+");\n}";
    const find=tokenPattern(body,"$table . iter ( ) . find ( | ( $first , .. ) | $key == * $first )");
    const output=tokenPattern(h.result,"Option < & ' static $item >");
    if(!find||!output||find.first===key||find.key!==key||this.slices.get(table)!==output.item||
       this.tuples.get(output.item)?.[0].type!==p.type[0]||!this.scope.prelude("Option"))
      throw SyntaxError("unsupported table lookup "+name);
    const first=typeName(find.first);
    return signature+this.use("Option")+"<"+output.item+"> {\n    return "+table+".find((["+first+"]) => "+
      key+" === "+first+") ?? "+this.use("None",true)+";\n}";
  }
  item({row,start,vis}:Item){
    const tokens=row.slice(start),[kind,id]=tokens,name=typeName(id),raw=tokens.filter(t=>!comment(t));
    const prefix=vis?"export ":"",docs=tokens.filter(comment);
    if((kind==="static"||kind==="const")&&tokens.slice(2,5).join("")===":&["&&
       tokens.slice(6,10).join("")==="]=&["&&groupEnd(tokens,9)===tokens.length-1)
      return prefix+this.slice(name,typeName(tokens[5]),tokens.slice(10,-2));
    let result:string;
    if(kind==="type")result=this.alias(name,raw.slice(3,-1));
    else if(kind==="fn")result=this.lookup(name,raw);
    else if(kind==="static")result=this.lazySet(name,raw.slice(3));
    else if(kind==="enum"){
      const b=this.schema.find(this.scope,[name]);
      if(!b||b.owner!==this.scope||b.kind!=="enum")throw SyntaxError("unverified enum "+name);
      const d=this.schema.include(b);
      if(d.decl?.row.slice(d.decl.start).join(" ")!==raw.join(" ")||this.schema.modules.size>1)
        throw SyntaxError("incompatible enum declaration "+name);
      result=definition(this,d).ts;
      return [...docs,vis?result:result.replaceAll("export ","")].join("\n");
    }else throw SyntaxError("unsupported symbol table item "+kind);
    return [...docs,prefix+result].join("\n");
  }
}

export function symbolTable(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("static")||!tokens.includes("&")||!tokens.includes("::"))return;
  const plan=recordItems(tokens,true);
  if(!plan||!plan.items.some(({row,start})=>row[start]==="static"&&row.slice(start+3,start+5).join("")==="&["))return;
  const ctx=index();
  if(!plan.uses.some(u=>ctx.scope.find([u.local])?.symbolType))return;
  const code=new Tables(ctx),items=new Map<Item,string>();
  // Rust functions may reference statics declared later in the module.
  for(const fn of [false,true])for(const item of plan.items)
    if((item.row[item.start]==="fn")===fn)items.set(item,code.item(item));
  for(const use of plan.uses)if(!code.uses.has(use.local)&&!code.imports.has(use.local))
    throw SyntaxError("untranslated symbol table import "+use.local);
  const imports=renderImports(code.imports,s=>code.groups.get(s)!.spec,plan.uses.map(u=>u.local));
  const lines=plan.items.flatMap(i=>[...i.comments,items.get(i)!,""]);
  publishProjections(ctx,code.groups);
  return [...plan.header,...imports,"",...lines,...plan.footer].join("\n");
}
