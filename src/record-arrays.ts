// Array-producing macro_rules. Keep one typed function for the transcriber
// and the original rows at the call site. In particular a captured expression
// cannot become a repeated JS side effect: the rows must be constants.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {parts,type Row} from "./item-syntax";
import {expandImports,importRules,type Rule} from "./macro-imports";
import {RecordCode,indent,type Expression} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {signature,type FunctionItem} from "./record-functions";
import {attributes,type RecordScope,type RecordIndex} from "./record-index";
import {definition,projectionUses,publishProjections,renderImports,type Projection} from "./record-projection";
import {builtin,RecordSchema,ref,sameType,type Ref} from "./record-schema";
import {groupEnd,identifierToken,itemEnd,tsName} from "./rust";
import {readDirective,visibility,type Directives,type ResolveUse,type Use} from "./use";

type Capture={name:string;kind:string;optional:boolean;type?:Ref;symbol?:Use;nonzero?:boolean};
type Macro={name:string;rules:Rule[];docs:Row};

function argument(row:Row,optional=false):Capture{
  if(row.length!==4||row[0]!=="$"||row[2]!==":"||!["expr","ident","literal"].includes(row[3]))
    throw SyntaxError("expected a single capture in each column");
  return {name:memberName(row[1]),kind:row[3],optional};
}

function arrayRule({rules}:Macro){
  if(rules.length!==1)return;
  const {pattern,expansion}=rules[0];
  const start=visibility(expansion,0).end,decl=expansion.slice(start);
  if(decl[0]!=="static"||decl.slice(2,5).join("")!==":&["||decl.slice(6,12).join("")!=="]=&[$("||
     decl.slice(-5).join("")!=="),+];")return;
  if(pattern.slice(0,2).join("")!=="$("||pattern.slice(-3).join("")!==",)+"||
     groupEnd(pattern,1)!==pattern.length-1||groupEnd(decl,11)!==decl.length-4)
    throw SyntaxError("expected matching nonempty row repetitions");
  let open=2;
  if(pattern[open]==="$"&&pattern[open+1]==="("){
    const end=groupEnd(pattern,open+1);
    const docs=pattern.slice(open,end+1);
    if(docs.join(" ")!=="$ ( # [ doc = $ "+docs[7]+" : tt ] ) *")throw SyntaxError("invalid row metadata");
    open=end+1;
  }
  if(pattern[open]!=="("||groupEnd(pattern,open)!==pattern.length-3)
    throw SyntaxError("expected parenthesized rows");
  const columns=pattern.slice(open+1,-4);
  const tag=memberName(columns[0]);
  if(columns[1]!==",")throw SyntaxError("expected a row tag");
  const tail=columns.at(-1)==="?"?columns.slice(-9):[];
  if(tail.length&&(tail.slice(0,3).join("")!=="$(,"||tail.slice(-2).join("")!==")?"))
    throw SyntaxError("only a trailing column can be optional");
  const captures=parts(columns.slice(2,columns.length-tail.length)).map(r=>argument(r));
  if(tail.length)captures.push(argument(tail.slice(3,-2),true));
  if(!captures.length||new Set(captures.map(c=>c.name)).size!==captures.length)
    throw SyntaxError("missing or repeated column");
  return {tag,captures,name:typeName(decl[1]),item:typeName(decl[5]),body:decl.slice(12,-5),exported:start>0};
}

// Recognize an entire module, preserving comments from before the call
// separately from comments between rows. Other items use the ordinary path.
function arrayModule(tokens:Row){
  const directives:Directives={uses:[],modules:[]};
  const structs:{name:string;docs:Row;exported:boolean}[]=[],macros=new Map<string,Macro>();
  const header:Row=[];
  let docs:Row=[];
  for(let i=0;i<tokens.length;){
    if(tokens[i].startsWith("//")){docs.push(tokens[i++]);continue;}
    const attr=attributes(tokens,i);
    for(const a of attr.attrs){
      if(!metadataAttribute(a)&&a.join("")!=="rustfmt::skip")return;
      docs.push(attributeComment(["#","[",...a,"]"]));
    }
    i=attr.end;
    const start=visibility(tokens,i).end,kind=tokens[start];
    if(kind==="use"&&!structs.length&&!macros.size){
      header.push(...docs);docs=[];
      i=readDirective(tokens,i,directives);
    }else if(kind==="struct"&&tokens[start+2]==="{"&&!macros.size){
      const end=itemEnd(tokens,start);
      structs.push({name:tokens[start+1],docs:[...docs,...tokens.slice(start,end).filter(t=>t.startsWith("//"))],exported:start>i});
      docs=[];i=end;
    }else if(kind==="macro_rules"&&start===i&&tokens[i+1]==="!"&&tokens[i+3]==="{"){
      const end=groupEnd(tokens,i+3),name=typeName(tokens[i+2]);
      if(macros.has(name))return;
      const body=tokens.slice(i+4,end-1);
      const rules=importRules(body.filter(t=>!t.startsWith("//")),true);
      macros.set(name,{name,rules,docs:[...docs,...body.filter(t=>t.startsWith("//"))]});
      docs=[];i=end;
    }else{
      const macro=macros.get(kind);
      if(!macro||i!==start||tokens[i+1]!=="!"||!["(","{","["].includes(tokens[i+2]))return;
      const end=groupEnd(tokens,i+2),semi=tokens[end]===";";
      const footer=tokens.slice(end+Number(semi));
      if((!semi&&tokens[i+2]!=="{")||footer.some(t=>!t.startsWith("//")))return;
      const rule=arrayRule(macro);
      if(!rule)return;
      const input=tokens.slice(i+3,end-1);
      if(!expandImports(macro.rules,input.filter(t=>!t.startsWith("//"))))
        throw SyntaxError("arguments do not match "+macro.name+"!");
      macros.delete(kind);
      return {header,docs,footer,uses:directives.uses,structs,macros,macro,rule,input};
    }
  }
}
type Plan=NonNullable<ReturnType<typeof arrayModule>>;

class ArrayBody extends RecordCode{
  readonly functions=new Map<RecordScope,Map<string,FunctionItem>>();
  readonly helpers=new Map<string,string>();
  readonly used=new Set<string>();
  constructor(readonly plan:Plan,ctx:RecordIndex){
    super(new RecordSchema(true),ctx.scope,ctx.env);
  }
  useBinding(id:string){
    const binding=this.plan.uses.find(u=>u.local===id);
    if(!binding)throw SyntaxError("missing table import "+id);
    this.used.add(id);
    return binding;
  }
  capture(id:string,type:Ref,optional=false){
    const cap=this.plan.rule.captures.find(c=>c.name===id);
    if(!cap||cap.optional!==optional||cap.type&&!sameType(cap.type,type))
      throw SyntaxError("incorrect column type or repetition "+id);
    cap.type=type;
    return cap;
  }
  expr(row:Row,expected?:Ref):Expression{
    if(expected&&row.length===2&&row[0]==="$"){
      const cap=this.capture(row[1],expected);
      if(cap.kind==="ident")throw SyntaxError("identifier needs a resolved symbol "+cap.name);
      return {type:expected,code:"$"+cap.name};
    }
    if(expected?.name==="Symbol"&&!expected.def&&row.length===4&&row[1]==="::"&&row[2]==="$"){
      const cap=this.capture(row[3],expected);
      if(cap.kind!=="ident"||cap.symbol&&cap.symbol.local!==row[0])
        throw SyntaxError("expected symbol column "+cap.name);
      cap.symbol=this.useBinding(row[0]);
      return {type:expected,code:"$"+cap.name};
    }
    return super.expr(row,expected);
  }
  invoke(path:Row,args:Row[],call:boolean,expected?:Ref):Expression{
    if(!call||path.length!==1||args.length!==1)return super.invoke(path,args,call,expected);
    const name=path[0],b=this.schema.find(this.scope,path);
    this.useBinding(name);
    if(!b?.owner.local||b.kind!=="fn"||b.owner===this.scope)throw SyntaxError("unresolved array helper "+name);
    const decl=b.owner.source().items.get(b.name);
    if(!decl||decl.row[decl.start]!=="const"||!decl.attrs.every(a=>metadataAttribute(a)))
      throw SyntaxError("expected const fn "+name);
    const fn=signature(this.schema,b.owner,decl.row,decl.start+1,decl.vis);
    if(fn.params.length!==1||fn.params[0].mutable||fn.params[0].borrow||fn.params[0].shared||
       fn.params[0].iterator||fn.name!==b.name||fn.result.name==="void")
      throw SyntaxError("unsupported array helper "+name);
    let functions=this.functions.get(b.owner);
    if(!functions)this.functions.set(b.owner,functions=new Map());
    functions.set(fn.name,fn);
    const value=this.expr(args[0],fn.params[0].type);
    return {type:fn.result,code:this.use(fn.name,true,b.owner,name)+"("+value.code+")"};
  }
  // An optional expression is distinct from Some(0). Match both arms
  // before using undefined for a missing argument at the TS call site.
  macro(path:Row,input:Row,expected?:Ref):Expression{
    const name=path[0],macro=path.length===1&&this.plan.macros.get(name);
    if(!macro||macro.rules.length!==2||expected?.def||expected?.name!=="Option")
      throw SyntaxError("expected optional value macro "+name);
    const [empty,some]=macro.rules,param=some.pattern[1];
    const type=expected.args[0],width=type.args[0],base=some.expansion[3];
    if(empty.pattern.length||empty.expansion.join("")!=="None"||
       some.pattern.join(" ")!=="$ "+param+" : expr"||input.join(" ")!=="$ ( $ "+input[3]+" ) ?"||
       type.name!=="NonZero"||type.def||!width||builtinName(this.schema,this.scope,base)!=="NonZero"||
       some.expansion.join(" ")!=="Some ( < "+base+" < "+width.name+" > > :: new ( $ "+param+" ) . unwrap ( ) )"||
       !this.scope.prelude("Some")||!this.scope.prelude("None")||!this.scope.prelude(width.name))
      throw SyntaxError("unverified optional value "+name);
    const capture=this.capture(input[3],width,true);
    capture.nonzero=true;
    const arg="$"+param;
    const line="function "+name+"("+arg+"?: "+this.type(width)+"): "+this.type(expected)+" {\n"+
      "    return "+arg+" === undefined ? "+this.use("None",true)+" : "+this.use("Some",true)+
      "("+this.use("unwrapOption",true)+"("+this.use("NonZero",true,undefined,base)+".new("+arg+")));\n}";
    this.helpers.set(name,[...macro.docs,line].join("\n"));
    return {type:expected,code:name+"($"+capture.name+")"};
  }
}

function builtinName(schema:RecordSchema,scope:RecordScope,base:string){
  const binding=schema.find(scope,[base]);
  return binding&&builtin(binding);
}

function interfaces(code:RecordCode,scope:RecordScope){
  const result=new Map<string,{source:string;ts:string}>();
  for(const def of code.schema.modules.get(scope)?.values()??[]){
    if(!def.fields||[...def.fields.values()].some(f=>f.initial)||!def.decl?.attrs.every(a=>metadataAttribute(a)||
       a[0]==="derive"&&parts(a.slice(2,-1)).every(p=>p.length===1&&["Debug","Clone","Copy"].includes(p[0]))))
      throw SyntaxError("expected a plain record "+def.name);
    result.set(def.name,definition(code,def));
  }
  return result;
}

function dependencies(body:ArrayBody){
  const groups=new Map<RecordScope,Projection>();
  for(const scope of new Set([...body.schema.modules.keys(),...body.functions.keys()])){
    if(scope===body.scope)continue;
    const code=new RecordCode(body.schema,scope,body.env);
    const items=[...interfaces(code,scope).values()];
    const functions=body.functions.get(scope)??new Map<string,FunctionItem>();
    for(const fn of functions.values()){
      const [{name,type}]=fn.params,arg=tsName(name);
      code.locals=new Map([[name,{type,code:arg}]]);
      const signature="export const "+fn.name+" = ("+arg+": "+code.type(type)+"): "+code.type(fn.result)+" => ";
      const result=code.expr(fn.body,fn.result);
      items.push({source:fn.source.join(" "),ts:signature+result.code+";"});
    }
    const {lines,order}=projectionUses(scope,code.imports);
    // Implicit prelude names first, then the explicit use bindings in
    // source order. All type-only names are erased by Bun.
    const names=[...[...code.imports.keys()].filter(n=>!order.includes(n)),...order];
    const imports=renderImports(code.imports,()=>{throw SyntaxError("nested array projection")},names)
      .map(line=>line.replaceAll(/([,{] )type /g,"$1"));
    const key=[...body.schema.modules.get(scope)?.keys()??[],...functions.keys()].join(".");
    const spec=scope.id.replaceAll("::","/")+"/@"+key;
    const source=[...lines,...items.map(i=>i.source)].join("\n");
    const ts=[...imports,"",...items.map(i=>i.ts+"\n")].join("\n");
    groups.set(scope,{scope,key,spec,ts,source,reexports:new Set()});
  }
  return groups;
}

function argumentsFor(body:ArrayBody,resolve:ResolveUse){
  const {input,rule:{tag,captures}}=body.plan,lines:string[]=[];
  for(let i=0;i<input.length;){
    if(input[i].startsWith("//")){lines.push(input[i++]);continue;}
    const end=groupEnd(input,i);
    const row=input.slice(i+1,end-1);
    lines.push(...row.filter(t=>t.startsWith("//")));
    const fields=parts(row.filter(t=>!t.startsWith("//")),true);
    if(input[i]!=="("||input[end]!==","||fields[0].join("")!==tag||
       fields.length!==captures.length+1&&!(captures.at(-1)?.optional&&fields.length===captures.length))
      throw SyntaxError("invalid table row");
    const cells=fields.slice(1).map((value,index)=>{
      const cap=captures[index];
      if(cap.symbol){
        if(value.length!==1||!identifierToken(value[0]))throw SyntaxError("invalid symbol capture");
        const symbol=resolve.symbolValue?.(cap.symbol,memberName(value[0]));
        if(symbol===undefined)throw SyntaxError("unresolved symbol "+value[0]);
        return JSON.stringify(symbol);
      }
      if(cap.kind==="literal"&&value.length!==1)throw SyntaxError("expected a literal");
      const expr=body.expr(value,cap.type);
      if(cap.nonzero&&Number(expr.code.replaceAll("_","").replace(/n$/,""))===0)
        throw SyntaxError("cannot unwrap NonZero::new(0)");
      return expr.code;
    });
    lines.push("["+[JSON.stringify(tag),...cells].join(", ")+"],");
    i=end+1;
  }
  return lines;
}

export function recordArray(tokens:Row,index:()=>RecordIndex,resolve:ResolveUse){
  if(!tokens.includes("macro_rules")||!tokens.includes("static"))return;
  const plan=arrayModule(tokens);
  if(!plan)return;
  const ctx=index(),{scope}=ctx,{uses,macro,rule}=plan;
  if(uses.some(u=>u.vis||u.glob||u.selfImport)||new Set(uses.map(u=>u.local)).size!==uses.length)
    throw SyntaxError("expected distinct named imports in table");
  const body=new ArrayBody(plan,ctx);
  const item=body.schema.type(scope,[rule.item]);
  if(!item.def?.fields)throw SyntaxError("array requires a record element");
  const value=body.expr(rule.body,item),type=body.type(item);
  const local=interfaces(body,scope);
  const declarations=plan.structs.map(({name,docs,exported})=>{
    const declaration=local.get(name);
    if(!declaration)throw SyntaxError("untranslated local table record "+name);
    return [...docs,exported?declaration.ts:declaration.ts.replace(/^export /,"")].join("\n");
  });
  if(local.size!==declarations.length||body.helpers.size!==plan.macros.size)
    throw SyntaxError("unused declarations in macro table");
  const signature=rule.captures.map(c=>{
    if(!c.type)throw SyntaxError("untyped macro capture "+c.name);
    return body.type(c.type)+(c.optional?"?":"");
  });
  const names=rule.captures.map(c=>"$"+c.name);
  const args=argumentsFor(body,resolve);
  const helpers=[...body.helpers.values()];
  const rowType="["+[JSON.stringify(rule.tag),...signature].join(", ")+"]";
  const fn=[...macro.docs,"function "+macro.name+"(rows: "+rowType+"[]): readonly "+type+"[] {",
    indent("return rows.map(([, "+names.join(", ")+"]) => ("+(value.literal??value.code)+"));"),"}"].join("\n");
  const output=[...plan.docs,(rule.exported?"export ":"")+"const "+rule.name+" = "+macro.name+"([",
    indent(args.join("\n")),"]);",...plan.footer].join("\n");
  for(const u of uses)if(!body.used.has(u.local)&&!body.imports.has(u.local))
    throw SyntaxError("untranslated table import "+u.local);
  const groups=dependencies(body);
  const imports=renderImports(body.imports,s=>groups.get(s)!.spec,uses.map(u=>u.local));
  const ts=[...plan.header,...imports,"",...[...declarations,...helpers,fn,output].map(line=>line+"\n")].join("\n");
  publishProjections(ctx,groups);
  return ts;
}
