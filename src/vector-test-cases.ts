// A local macro can name the cases of a table-driven test. Keep a single
// typed test function, bind each invocation with the Rust matcher, and
// verify both the called function and its output records before emission.
import {sameBinding} from "./input-shapes";
import {parts,type Row} from "./item-syntax";
import {importRules,matchCaptures} from "./macro-imports";
import {integerText} from "./package-constants";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {type RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,identifierToken} from "./rust";
import {scanProjection} from "./utf8-scan";

function need(ok:unknown):asserts ok{
  if(!ok)throw SyntaxError("unsupported vector test case");
}
function vector(row:Row,types:Row){
  need(row[0]==="vec"&&row[1]==="!"&&row[2]==="["&&groupEnd(row,2)===row.length);
  const values=parts(row.slice(3,-1)).map(p=>{
    if(types.length>1){
      need(p[0]==="("&&groupEnd(p,0)===p.length);
      p=p.slice(1,-1);
    }
    const fields=parts(p);
    need(fields.length===types.length);
    const values=fields.map((field,i)=>{
      const token=field.length===1&&integerText(field[0],types[i]);
      need(token);
      return token;
    });
    return types.length===1?values[0]:"["+values.join(", ")+"]";
  });
  return "["+values.join(", ")+"]";
}

export function vectorTestCases(tokens:Row,ctx:RecordIndex){
  const t=tokens.filter(x=>!x.startsWith("//"));
  if(t.slice(0,7).join(" ")!=="use super :: * ; macro_rules !"||t[8]!=="{")return;
  const macro=typeName(t[7]),end=groupEnd(t,8);
  if(t[9]!=="(")return;
  const arrow=groupEnd(t,9);
  if(t[arrow]!=="=>"||t[arrow+1]!=="{")return;
  const stop=groupEnd(t,arrow+1);
  if(stop+Number(t[stop]===";")!==end-1)return;
  const [rule,...rest]=importRules(t.slice(9,end-1),true);
  if(!rule||rest.length)return;
  const h=shape(rule.pattern,"@id:$@case:ident,@input:$@text:expr,@left:$@xs:expr,@right:$@ys:expr,");
  if(!h)return;
  const {scope}=ctx;
  need(shape(rule.expansion,`#[test] fn $@case(){
    let (@a,@b)=@fn($@text);
    let @expected:Vec<@p>=$@xs.into_iter().map(@p).collect();
    assert_eq!(@a,@expected);
    let @records:Vec<@record>=$@ys.into_iter().map(|(@pos,@bytes)|@record{@pos:@p(@pos),@bytes}).collect();
    assert_eq!(@b,@records);
  }`,h));
  const labels=[h.id,h.input,h.left,h.right].map(memberName);
  need(new Set(labels).size===4&&new Set([h.case,h.text,h.xs,h.ys]).size===4);
  const bindings=[macro,h.fn,h.a,h.b,h.expected,h.records,"assert_eq","testCase"].map(typeName);
  need(new Set(bindings).size===bindings.length&&h.pos!==h.bytes);
  need(["Vec","assert_eq","vec"].every(n=>scope.prelude(n)));
  const f=scope.find([h.fn]),p=scope.find([h.p]),r=scope.find([h.record]);
  need(f?.kind==="fn"&&f.owner.local&&sameBinding(scope.find(["super",h.fn]),f)&&f.name===h.fn);
  need(p?.kind==="struct"&&p.owner.local&&r?.kind==="struct"&&r.owner===p.owner&&
    sameBinding(f.owner.find([h.p]),p)&&sameBinding(f.owner.find([h.record]),r)&&
    h.p===p.name&&h.record===r.name&&sameBinding(r.owner.find([h.p]),p));
  need(["vec","Vec","Some","assert"].every(n=>f.owner.prelude(n))&&
    ["str","usize","u8"].every(n=>f.owner.primitive(n))&&["u32","u8"].every(n=>p.owner.primitive(n)));
  const api=scanProjection(f.owner.source(),p.owner.source(),h.fn);
  need(api.h.p===h.p&&api.h.record===h.record&&api.h.pos===h.pos&&api.h.bytes===h.bytes);
  const calls:Row=[],names=new Set<string>();
  for(let i=end;i<t.length;){
    need(t[i]===macro&&t[i+1]==="!"&&t[i+2]==="(");
    const after=groupEnd(t,i+2);
    need(t[after]===";");
    const captures=matchCaptures(rule.pattern,t.slice(i+3,after-1));
    const arg=(name:string)=>{
      const row=captures?.get(name);
      need(Array.isArray(row)&&row.length);
      return row;
    };
    const id=arg(h.case)[0],text=arg(h.text),value=stringToken(text[0]);
    need(identifierToken(id)&&id!=="_"&&!names.has(id)&&value!==undefined&&text.length===1);
    names.add(id);
    const values=[JSON.stringify(id),JSON.stringify(value),vector(arg(h.xs),["u32"]),vector(arg(h.ys),["u32","u8"])];
    calls.push("    "+macro+"({",...labels.map((name,j)=>"        "+name+": "+values[j]+","),"    });");
    i=after+1;
  }
  need(names.size);
  // Prefer the actual module when available. An isolated test fixture
  // can still derive the scalar implementation from its Rust parent.
  const loaded=ctx.load(f.owner);
  const signature=api.ts.split("\n").find(s=>s.startsWith("export function "+h.fn+"("));
  need(!loaded||signature&&loaded.split("\n").includes(signature));
  const spec=loaded?ctx.link(f.owner):ctx.provide(f.owner,"scan",api.ts);
  return [
    'import { '+h.fn+' } from '+JSON.stringify(spec)+';',
    'import { assert_deep_eq as assert_eq } from "@rc2ts/flow";',"",
    ...tokens.filter(x=>x.startsWith("//")),
    'export function '+macro+'(testCase: { '+h.id+': string, '+h.input+': string, '+h.left+': number[], '+h.right+': [number, number][] }) {',
    '    const { _0: '+h.a+', _1: '+h.b+' } = '+h.fn+'(testCase.'+h.input+');',
    '    const '+h.expected+' = testCase.'+h.left+';',
    '    assert_eq('+h.a+', '+h.expected+', testCase.'+h.id+');',
    '    const '+h.records+' = testCase.'+h.right+'.map((['+h.pos+', '+h.bytes+']) => ({ '+h.pos+', '+h.bytes+' }));',
    '    assert_eq('+h.b+', '+h.records+', testCase.'+h.id+');',
    '}',"","if (import.meta.main) {",...calls,"}","",
  ].join("\n");
}
