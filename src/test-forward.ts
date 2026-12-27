// A private zero-argument test can forward to a crate function. Bind the
// target lazily so importing a test module never runs the dependency.
import {attributeComment,metadataAttribute} from "./item-attributes";
import {functionHeader,type Row} from "./item-syntax";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {typeName} from "./record-fields";
import {groupEnd,identifierToken} from "./rust";
import {checkSimilarity} from "./similarity";

type Binding={owner:RecordScope;key:string;fn:string;notes:Row};
type Render=(source:string,input:Row)=>string;
function provider(ctx:RecordIndex,owner:RecordScope,names:Set<string>,render:Render){
  const parts:Row=[],source:Row=[];
  for(const name of names){
    const d=owner.source().items.get(name);
    if(!d||d.vis!=="pub"||d.attrs.some(a=>!metadataAttribute(a)))throw SyntaxError("invalid test delegate "+name);
    const fn=functionHeader(d.row,d.start);
    if(!fn||fn.name!==name||fn.params.length||fn.result.length||fn.generics.length||fn.predicates.length||
       d.row[fn.body]!=="{"||groupEnd(d.row,fn.body)!==d.row.length)
      throw SyntaxError("expected public fn "+name+"()");
    // This projection is only for self-contained bodies. References to
    // other items need their own module context and dependency checks.
    const body=d.row.slice(fn.body+1,-1);
    if(body.some((t,i)=>identifierToken(t)&&!["true","false"].includes(t)&&
        !(t==="println"&&body[i+1]==="!"&&owner.prelude(t))))throw SyntaxError("dependent test delegate "+name);
    const row=d.row.slice(d.start-1);
    source.push(row.join(" "));
    parts.push(...d.attrs.map(a=>attributeComment(["#","[",...a,"]"])),render(row.join(" "),row).trimEnd());
  }
  const code=parts.join("\n")+"\n";
  if(ctx.load(owner)!==undefined){
    for(const name of names)if(!ctx.testExport(owner,name,"export function "+name+"() {"))
      throw SyntaxError("missing test export "+name);
    return ctx.link(owner);
  }
  checkSimilarity(owner.id+" test functions",source.join("\n"),code);
  return ctx.provide(owner,"tests",code,owner.id);
}

export function forwardTests(tokens:Row,ctx:RecordIndex,render:Render){
  const row:Row=[],notes:Row=[],tests:Binding[]=[],keys=new Set<string>();
  const units=new Map<RecordScope,Set<string>>();
  for(let at=0;at<tokens.length;){
    if(tokens[at].startsWith("//")){notes.push(tokens[at++]);continue;}
    const {attrs,end}=attributes(tokens,at);
    if(attrs.length!==1||attrs[0].length!==1||attrs[0][0]!=="test")return;
    const head=functionHeader(tokens,end);
    if(!head||head.params.length||head.result.length||head.generics.length||head.predicates.length||
       head.name==="main"||typeName(head.name)!==head.name||keys.has(head.name)||tokens[head.body]!=="{")return;
    const next=groupEnd(tokens,head.body);
    const [root,sep,fn,open,close,semi,...rest]=tokens.slice(head.body+1,next-1);
    if(!root||!fn||!identifierToken(root)||!identifierToken(fn)||sep!=="::"||open!=="("||close!==")"||semi!==";"||rest.length)return;
    const b=ctx.scope.find([root,fn]);
    if(!b||b.kind!=="fn"||b.name!==fn||b.via!==b.owner||!b.owner.local||b.owner.id!==root||b.owner.file===ctx.scope.file||
       typeName(fn)!==fn||fn==="then")return;
    if(!units.has(b.owner))units.set(b.owner,new Set());
    units.get(b.owner)!.add(fn);
    keys.add(head.name);
    tests.push({owner:b.owner,key:head.name,fn,notes:notes.splice(0)});
    at=next;
  }
  if(!tests.length)return;
  const spec=new Map<RecordScope,string>();
  for(const [owner,names] of units)spec.set(owner,provider(ctx,owner,names,render));
  row.push(...tests[0].notes,"if (import.meta.main) {");
  for(const [i,test] of tests.entries()){
    if(i)row.push(...test.notes);
    row.push("    let "+test.key+" = (await import("+JSON.stringify(spec.get(test.owner))+"))."+test.fn+";",
      "    "+test.key+"();");
  }
  return [...row,"}",...notes,""].join("\n");
}
