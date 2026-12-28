// Pattern slots hold only values captured by a successful Rust match.
// Later clauses are ordinary && operands. They must not touch the graph
// until the preceding binding has succeeded, even when its index is zero.
import {implementationItems} from "./associated-impl-syntax";
import {ensure} from "./body-inputs";
import {clifInputs} from "./clif-inputs";
import {binding} from "./host-project";
import type {Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import type {RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";

const imports=["IntCC","InstructionData","Opcode","Value","ValueDef","FunctionBuilder"];
const runtime=["Imm64","bool","Option","Some","None"];
function name(s:string){
  ensure(![...imports,...runtime].includes(s),"shadowed pattern input "+s);
  return binding(s);
}

function render(row:Row,codes:string[]){
  const i=row.indexOf("{"),head=row.slice(0,i),body=new MethodSyntax(row.slice(i+1,-1));
  const pair=shape(head,"fn @fn(@cx:&mut FunctionBuilder<'_>,@arg:Value)->(Value,bool)");
  const header=pair??shape(head,"fn @fn(@cx:&FunctionBuilder<'_>,@arg:Value,@zero:bool,)->Option<bool>");
  ensure(header&&i>0&&row.at(-1)==="}","unsupported instruction predicate");
  const {cx:receiver}=header;
  const fn=name(header.fn),arg=name(header.arg),cx=name(header.cx),path=cx+".func.dfg.";
  const params=[cx,arg,...pair?[]:[name(header.zero)]],vars=new Set(params);
  ensure(params.length===vars.size,"duplicate input");
  function slot(s:string){
    const v=name(s);
    ensure(!vars.has(v),"duplicate pattern "+v);
    vars.add(v);
    return v;
  }
  function result(){
    body.need("let","ValueDef","::","Result");
    const tokens=body.group("(");
    ensure(tokens.length===3&&tokens[1]===","&&/^(0|[1-9][0-9]*)$/.test(tokens[2])&&Number.isSafeInteger(+tokens[2]),
      "invalid result index");
    const inst=slot(tokens[0]);
    body.need("=",receiver,".","func",".","dfg",".","value_def");
    const call=shape(body.group("("),"@value");
    ensure(call,"expected a single value");
    return {inst,index:tokens[2],from:call.value};
  }
  function read(inst:string){
    body.need(receiver,".","func",".","dfg",".","insts","[",inst,"]");
    return path+"insts["+inst+".i]";
  }
  function immediate(){
    body.need("InstructionData","::","UnaryImm");
    const fields=body.group("{");
    ensure(shape(fields,"opcode:Opcode::Iconst,imm"),"unsupported immediate pattern");
  }
  function bits(input:MethodSyntax,label:string){
    input.need("imm",".","bits","(",")");
    const op=input.take();
    ensure(op==="=="||op==="!=","unsupported immediate test");
    const n=input.take();
    ensure(/^(0|[1-9][0-9]*)$/.test(n)&&BigInt(n)<1n<<63n,"out of bounds i64");
    return label+".bits() "+op+"= "+n+"n";
  }
  function test(r:ReturnType<typeof result>,value:string){
    return "ValueDef.Result("+r.inst+", "+r.index+", "+path+"value_def("+value+"))";
  }

  if(pair)body.need("if");
  const first=result();
  ensure(first.from===header.arg,"unbound result");
  const cond=test(first,arg);
  if(pair){
    body.need("&&","let","InstructionData","::","IntCompare");
    const f=shape(body.group("{"),"opcode:Opcode::Icmp,cond:IntCC::@code,args:[@lhs,@rhs],");
    ensure(f&&codes.includes(f.code),"unsupported comparison");
    body.need("=");
    const input=read(first.inst),lhs=slot(f.lhs),rhs=slot(f.rhs);
    body.need("&&");
    const second=result();
    ensure(second.from===lhs||second.from===rhs,"unbound comparison value");
    body.need("&&","let");
    immediate();
    body.need("=");
    const operand=read(second.inst);
    // UnaryImm shadows the previous Value called imm. Give the output
    // capture a fresh name without changing the earlier lookup.
    let number="bits";
    while(vars.has(number))number+="_";
    body.need("&&");
    const predicate=bits(body,number);
    const yes=shape(body.group("{"),"(@val,@flag)");
    body.need("else");
    const no=shape(body.group("{"),"(@arg,@flag)",{arg:header.arg});
    body.done();
    ensure(yes&&no&&[lhs,rhs].includes(yes.val)&&yes.val!=="imm"&&
      [yes.flag,no.flag].every(s=>s==="true"||s==="false"),"invalid matched pair");
    return {fn,lines:[
      `export function ${fn}(${cx}: FunctionBuilder, ${arg}: Value): [Value, bool] {`,
      "    let "+[first.inst,lhs,rhs,second.inst].map(s=>s+" = { i: 0 }").join(", ")+", "+number+" = Imm64();",
      "    if ("+cond,
      "        && InstructionData.IntCompare({",
      `            opcode: Opcode.Icmp, cond: IntCC.${f.code}, args: [${lhs}, ${rhs}],`,
      "        }, "+input+")",
      "        && "+test(second,second.from+".i"),
      `        && InstructionData.UnaryImm({ opcode: Opcode.Iconst, imm: ${number} }, ${operand})`,
      "        && "+predicate,
      "    ) {",`        return [${yes.val}.i, ${yes.flag}];`,
      "    } else {",`        return [${arg}, ${no.flag}];`,"    }","}",
    ]};
  }
  body.need("else","{","return","None","}",";","match");
  const operand=read(first.inst);
  body.need("{");
  immediate();
  const imm=slot("imm");
  body.need("=>","{","if",header.zero);
  function some(){
    body.need("{","Some","(");
    const condition=bits(body,imm);
    body.need(")","}");
    return "return Some("+condition+");";
  }
  const yes=some();
  body.need("else");
  const no=some();
  body.need("}","_","=>","None",",","}");
  body.done();
  return {fn,lines:[
    `export function ${fn}(`,`    ${cx}: FunctionBuilder,`,`    ${arg}: Value,`,
    `    ${header.zero}: bool,`,"): Option<bool> {",
    "    let "+first.inst+" = { i: 0 };",
    "    if (!"+cond+") return None;","",
    "    let "+imm+" = Imm64();",
    `    if (InstructionData.UnaryImm({ opcode: Opcode.Iconst, imm }, ${operand})) {`,
    "        if ("+header.zero+") {","            "+yes,"        } else {","            "+no,
    "        }","    }","    return None;","}",
  ]};
}

export function clifPatterns(tokens:Row,ctx:RecordIndex){
  const p=implementationItems(tokens,["fn"],false);
  ensure(p?.items.length,"missing borrowed predicates");
  const names=p.groups.flat();
  ensure(names.length===imports.length&&names.every(({path,local,glob},i)=>
    !glob&&local===imports[i]&&path.join("::")===(i===0?"cranelift_codegen::ir::condcodes::":
      i===imports.length-1?"cranelift_frontend::":"cranelift_codegen::ir::")+local),
    "unsupported instruction imports");
  ensure(ctx.scope.primitive("bool")&&["Option","Some","None"].every(n=>ctx.scope.prelude(n)),
    "shadowed prelude");
  const {codes,provide}=clifInputs(ctx),out:Row=[],seen=new Set<string>();
  const prefix=p.notes(1);
  for(const item of p.items){
    const {row,start}=item.d;
    ensure(shape(row.slice(0,start),"pub(crate)"),"unexpected predicate visibility");
    const {fn,lines}=render(row.slice(start),codes);
    ensure(!seen.has(fn),"duplicate predicate");
    seen.add(fn);
    out.push(...p.notes(item.at+1),lines[0],...p.notes(item.at+row.length).map(line=>"    "+line),...lines.slice(1),"");
  }
  return [...prefix,'import { IntCC } from "' +provide()+'";',
    'import { InstructionData, Opcode, Imm64, Value, ValueDef, FunctionBuilder, bool, Option, Some, None } from "@rc2ts/host";',
    "",...out,...p.notes(Infinity)].join("\n");
}
