// A visitor over a nested sequence can remove a set of variants using
// retain(|x| match x.field { ... }). The storage, predicate and tagged
// union come from the resolved input type, including reexports.
import {type Row} from "./item-syntax";
import {type Directives,readDirective,visibility} from "./use";
import {declaration,type RecordIndex,type RecordScope,type RecordBinding} from "./record-index";
import {itemEnd} from "./rust";
import {indent} from "./record-code";
import {typeName,memberName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {MethodSyntax} from "./method-syntax";
import {boolean,message,traceOperation} from "./flow-bindings";
import {ident,flowSpecifier} from "./byte-scans";
import {flowTrait,unitImpl,type UnitImpl} from "./flow-traits";
import {collectionGraph,publishPortions,moduleSpec} from "./collection-graph";
import {variantPatterns} from "./variant-map";

function parse(input:Row){
  const row:Row=[],docs:Row=[],footer:Row=[],directives:Directives={uses:[],modules:[]};
  for(const t of input){
    if(t.startsWith("//"))(row.length?footer:docs).push(t);
    else row.push(t);
  }
  let i=0;
  while(row[i]==="use"){
    const end=readDirective(row,i,directives);
    if(!end||end<=i)return;
    i=end;
  }
  const j=visibility(row,i).end;
  if(row[j]!=="struct"||row[j+2]!==";"||row[j+3]!=="impl"||row[j+4]!=="<"||row[j+7]!==">"||
     row[j+8]!=="crate"||!directives.uses.some(u=>u.glob))return;
  const unit=declaration(row.slice(i,j+3)),impl=declaration(row.slice(j+3));
  if(!unit.vis||itemEnd(impl.row,impl.start)!==impl.row.length||directives.uses.some(u=>u.vis||u.extern||u.selfImport))return;
  return {name:typeName(row[j+1]),impl,docs,footer,uses:directives.uses};
}

export function visitorLoop(scope:RecordScope,impl:UnitImpl){
  const fn=impl.run,c=new MethodSyntax(fn.body!);
  const body=typeName(fn.params[1].name),macro=ident(c);
  c.need("!");
  const args=c.group("("),event=new MethodSyntax(args),pattern=message(event.take());
  event.need(",",body,".");
  const source=memberName(event.take());
  event.accept(",");
  event.done();
  traceOperation(scope,macro,args);
  c.need(";","for");
  const data=ident(c);
  c.need("in",body,".");
  const field=memberName(c.take());
  c.need(".");
  const borrow=memberName(c.take());
  c.need("(",")","{",data,".");
  const retain=memberName(c.take());
  c.need("(","|");
  const item=ident(c);
  c.need("|","match",item,".");
  const discriminant=memberName(c.take());
  const rows=matchRows(["match","{",...c.group("{"),"}"],1);
  c.need(")");
  c.accept(";");
  c.need("}");
  c.done();
  if(rows?.length!==2||rows[1].pattern.join(" ")!=="_"||rows.some(r=>r.expr.length!==1))
    throw SyntaxError("expected retained variants and a fallback");
  return {body,macro,pattern,source,data,item,loop:{field,borrow,retain,discriminant},patternRow:rows[0].pattern,
    yes:boolean(rows[0].expr[0]),no:boolean(rows[1].expr[0])};
}

function same(b:RecordBinding|undefined,other:RecordBinding){
  return b&&b.owner===other.owner&&b.name===other.name&&b.kind===other.kind;
}

function translate(parsed:NonNullable<ReturnType<typeof parse>>,ctx:RecordIndex){
  const {scope}=ctx,{name,uses}=parsed,impl=unitImpl(scope,parsed.impl);
  if(impl.name!==name||impl.trait.via.child(scope.id.split("::").at(-1)!)!==scope)
    throw SyntaxError("invalid visitor impl target");
  if(impl.run.body![1]!=="!")return;
  const parsedLoop=visitorLoop(scope,impl),{macro,body,pattern,source,data,item,loop,yes,no}=parsedLoop;
  const graph=collectionGraph(ctx,impl.data.binding!,loop,new Set([source]));
  const cases=variantPatterns(scope,graph.tags,parsedLoop.patternRow);
  const base=flowTrait(ctx,impl,visitorLoop),policy=base.info.name,receiver=impl.receiver.name;
  const provider=ctx.relative(impl.trait.via,"api",true);
  const [wildcard]=uses.filter(u=>u.glob),namespace=typeName(wildcard.path.at(-1)!);
  const imports:string[]=[],expected=new Set([macro,policy,receiver]);
  if(expected.size!==3||!same(scope.find(["crate",policy]),base.info.b))
    throw SyntaxError("unverified predicate import");
  for(const u of uses){
    const local=u.local;
    if(u.glob){
      if(u!==wildcard||!same(scope.find([...u.path,impl.data.name]),impl.data.binding!)||
          cases.some(k=>k.prefix!==graph.tags.root.name||!same(scope.find([...u.path,k.prefix]),graph.tags.root)))
        throw SyntaxError("unresolved wildcard import");
      imports.push(`import * as ${namespace} from "${moduleSpec(impl.data.binding!.owner)}";`);
      continue;
    }
    if(!expected.delete(local))throw SyntaxError("unhandled visitor import "+local);
    if(local===macro){
      const original=scope.macro(u.path);
      if(original?.owner!==scope.macro([local])!.owner||original.name!==local)
        throw SyntaxError("unverified trace import");
      imports.push(`import { ${local}, matchTag as match } from "${flowSpecifier}";`);
    }else if(local===policy){
      if(!same(scope.find(u.path),base.info.b))throw SyntaxError("unverified conditional enum");
      imports.push(`import { ${local} } from "${provider}";`);
    }else{
      if(!same(scope.find(u.path),impl.receiver.binding!))throw SyntaxError("unverified input context");
      const spec=ctx.typeImport(scope,u.path,true);
      imports.push(`import { ${local} } from "${spec}";`);
    }
  }
  if(expected.size)throw SyntaxError("incomplete visitor imports");
  imports.push(`import * as crate from "${provider}";`);
  const first=impl.run.params[0].name,life=impl.life;
  if(first!=="_")typeName(first);
  if(new Set([name,first,body,data,item,receiver,namespace,macro,policy,"crate","match"]).size!==11)
    throw SyntaxError("conflicting visitor binding");
  const tags=cases.map(k=>namespace+"."+k.prefix+"."+k.name);
  const list=tags.join(", ");
  const run=`${impl.run.name}(${first}: ${receiver}<${life}>, ${body}: ${namespace}.${impl.data.name}<${life}>) {
    ${macro}(${pattern})?.(${body}.${source});
    for (const ${data} of ${body}.${loop.field}.${loop.borrow}()) {
        ${data}.${loop.retain}(${item} => match(${item}.${loop.discriminant},
            [${list}], ${yes}, ${no}));
    }
}`;
  const head=`export class ${name}<${life}> extends crate.${impl.trait.name}<${life}> {`;
  const ts=[...parsed.docs,...imports,"",head,indent(`readonly type_name = "${name}";`),"",indent(base.policy),
            "",indent(run),"}",...parsed.footer].join("\n")+"\n";
  publishPortions(ctx,[...graph.portions,...base.portions]);
  return ts;
}

export function filterVisitor(tokens:Row,index:()=>RecordIndex){
  if(!tokens.includes("match")||!tokens.includes("impl")||!tokens.includes("for")||!tokens.includes("struct"))return;
  const module=parse(tokens);
  if(module)return translate(module,index());
}
