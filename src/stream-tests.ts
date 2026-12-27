// Reuse the same TokenStream, TokenKind and Span as the translated lexer.
// Rust unit tests are private. Run each named function only on direct launch.
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {lexerRuntime} from "./lexer-rows";
import {unitTokens} from "./pair-factories";
import {members} from "./receiver-types";
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import type {RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import type {Suite} from "./test-module";
import {need} from "./traversal-model";
import type {Use} from "./use";

type Plan={header:Row;footer:Row;tests:Suite[];uses:Use[]};
type Kind="TokenStream"|"TokenStreamIter"|"usize"|"size_hint"|"bool";
type Value={code:string;kind:Kind};

function signatures(owner:RecordScope){
  const valid=new Set<string>();
  for(const {row,start} of owner.source().implementations){
    const open=row.indexOf("{",start),head=row.slice(start,open);
    const stream=shape(head,"impl TokenStream");
    if(!stream&&!shape(head,"impl<'@t> Iterator for TokenStreamIter<'@t>"))continue;
    for(const entry of members(row,open)){
      const d=entry.row.slice(entry.start);
      if(stream&&entry.vis==="pub"){
        if(shape(d,"fn token_alone(@kind:TokenKind,@span:Span)->TokenStream { TokenStream::new(vec![TokenTree::token_alone(@kind,@span)]) }"))
          valid.add("token_alone");
        if(shape(d,"fn len(&self)->usize {self.0.len()}"))valid.add("len");
        if(shape(d,"fn is_empty(&self)->bool {self.0.is_empty()}"))valid.add("is_empty");
        if(shape(d,"fn iter(&self)->TokenStreamIter<'_> {TokenStreamIter::new(self)}"))valid.add("iter");
      }else if(!stream&&shape(d,"fn size_hint(&self)->(usize,Option<usize>) { self.0.size_hint() }"))valid.add("size_hint");
    }
  }
  return valid;
}
function length(text:string){
  need(/^(?:0|[1-9][0-9]*)$/.test(text)&&Number.isSafeInteger(Number(text)),"expected a usize");
  return text;
}

export function streamTests(scope:RecordScope,p:Plan){
  if(!p.tests.some(t=>t.checks.some(a=>a.args[0].includes("token_alone"))))return;
  const stream=scope.find(["TokenStream"]);
  if(stream?.kind!=="struct"||stream.owner.id!=="rustc_ast::tokenstream")return;
  const span=scope.find(["DUMMY_SP"]);
  need(span?.kind==="const"&&span.name==="DUMMY_SP"&&span.owner.id==="rustc_span::span_encoding","expected the dummy span");
  const imports=new Set<string>();
  for(const u of p.uses){
    const b=scope.find(u.path);
    need(!u.glob&&b&&sameBinding(scope.find([u.local]),b)&&u.local===b.name&&
      ["DUMMY_SP","TokenKind","TokenStream"].includes(u.local)&&!imports.has(u.local),"invalid stream import");
    imports.add(u.local);
  }
  need(imports.size===3,"missing stream bindings");
  const variant=unitTokens(scope,["TokenKind"],"TokenKind"),allowed=signatures(stream.owner);
  const tests=p.tests.map(test=>{
    need(!imports.has(test.name)&&!["Some","None","assert_eq"].includes(test.name),"shadowed stream test name");
    const locals=new Map<string,Kind>();
    function read(row:Row):Value{
      const ctor=shape(row,"TokenStream::token_alone(TokenKind::@id,DUMMY_SP)");
      if(ctor){
        need(allowed.has("token_alone"),"unsupported token constructor");
        return {code:"TokenStream.token_alone("+variant(ctor.id)+", DUMMY_SP)",kind:"TokenStream"};
      }
      if(row.length===1){
        if(row[0]==="true"||row[0]==="false")return {code:row[0],kind:"bool"};
        if(locals.has(row[0]))return {code:row[0],kind:locals.get(row[0])!};
        return {code:length(row[0]),kind:"usize"};
      }
      if(row[0]==="("&&row.at(-1)===")"){
        const args=parts(row.slice(1,-1),true);
        need(args.length===2&&args[0].length===1,"expected bounds");
        const upper=args[1];
        let code:string;
        if(shape(upper,"None")){
          need(scope.prelude("None"),"expected None");imports.add("None");code="None";
        }else{
          need(upper.length===4&&upper[0]==="Some"&&upper[1]==="("&&upper[3]===")"&&scope.prelude("Some"),"expected Some");
          imports.add("Some");code="Some("+length(upper[2])+")";
        }
        return {kind:"size_hint",code:"["+length(args[0][0])+", "+code+"]"};
      }
      const call=shape(row,"@id.@method()");
      need(call&&allowed.has(call.method),"unrecognized stream operation");
      const kind=locals.get(call.id),m=call.method;
      need(kind==="TokenStream"&&["iter","len","is_empty"].includes(m)||
        kind==="TokenStreamIter"&&m==="size_hint","unexpected receiver");
      return {code:call.id+"."+m+"()",kind:m==="iter"?"TokenStreamIter":m==="len"?"usize":m==="is_empty"?"bool":"size_hint"};
    }
    const body=test.checks.flatMap(({name,binding,args,comments})=>{
      const value=read(args[0]);
      if(binding){
        const id=typeName(binding);
        need(!locals.has(id)&&!imports.has(id)&&!["Some","None","assert_eq"].includes(id),"shadowed stream binding");
        locals.set(id,value.kind);
        return [...comments,`let ${id} = ${value.code};`];
      }
      need(name==="assert_eq"&&["usize","size_hint","bool"].includes(value.kind),"unsupported stream assertion");
      imports.add(name);
      const right=read(args[1]);
      need(right.kind===value.kind,"different assertion types");
      return [...comments,`assert_eq(${value.code}, ${right.code});`];
    });
    return [...test.comments,`(function ${test.name}() {`,indent([...body,...test.footer].join("\n")),"})();"].join("\n");
  });
  return [...p.header,`import { ${[...imports].join(", ")} } from "${lexerRuntime}";`,
    "","if (import.meta.main) {",...tests.map(indent),"}",...p.footer,""].join("\n");
}
