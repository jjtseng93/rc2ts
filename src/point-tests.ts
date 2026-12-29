// Location construction and assertions in a Rust test item. Track binding
// kinds as the statements are read; block counts and assertion order are
// entirely determined by the input.
import {implementationItems} from "./associated-impl-syntax";
import {pointInputs} from "./block-points";
import {bind,inside,read,type Captures} from "./choice-head";
import {parts} from "./fragment";
import type {Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {need} from "./traversal-model";
import type {ResolveUse} from "./use";

type Kind="SourceInfo"|"BasicBlock"|"BasicBlocks"|"Location"|"Dominators";

function step(row:Row,vars:Map<string,Kind>,reserved:Set<string>){
  let m:Captures|undefined;
  function val(k:string,kind:Kind){
    const id=typeName(m![k][0]);
    need(vars.get(id)===kind,"missing "+kind+" value "+id);
    return id;
  }
  function assign(kind:Kind,value:string){
    const id=typeName(m!.id[0]);
    need(!vars.has(id)&&!reserved.has(id),"shadowed test binding "+id);
    vars.set(id,kind);
    return "let "+id+"="+value+";";
  }
  if(m=bind(row,"let @id=SourceInfo::outermost(DUMMY_SP)"))
    return assign("SourceInfo","SourceInfo.outermost(DUMMY_SP)");
  if(m=bind(row,"let @id=BasicBlock::new(@@index)")){
    const n=m.index[0];
    need(/^(0|[1-9][0-9]*)$/.test(n)&&Number.isSafeInteger(Number(n)),"invalid block index");
    return assign("BasicBlock","BasicBlock.new("+n+")");
  }
  if(m=bind(row,"let mut @id=BasicBlocks::new(IndexVec::new())"))
    return assign("BasicBlocks","BasicBlocks.new(IndexVec.new<BasicBlockData<unknown>>())");
  if(m=bind(row,`@body.as_mut().push(BasicBlockData::new(
    Terminator{@source,kind:TerminatorKind::goto(@to)},@@clean,))`)||
    bind(row,`@body.as_mut().push(BasicBlockData::new(
    Terminator{source_info:@source,kind:TerminatorKind::goto(@to)},@@clean,))`)){
    const source=val("source","SourceInfo"),clean=m.clean[0];
    need((source==="source_info"||row.includes(":")&&row.includes("source_info"))&&
      (clean==="true"||clean==="false"),"invalid terminator literal");
    return `${val("body","BasicBlocks")}.as_mut().push(BasicBlockData.new(
        Object.assign(new Terminator(),{${source==="source_info"?source:"source_info:"+source},kind:TerminatorKind.goto(${val("to","BasicBlock")})}),
        ${clean},
    ));`;
  }
  if(m=bind(row,"@body.as_mut()[@bb].statements.push(Statement::new(@source,StatementKind::Nop))"))
    return `${val("body","BasicBlocks")}.as_mut().at(${val("bb","BasicBlock")}).statements.push(Statement.new(${val("source","SourceInfo")},StatementKind.Nop));`;
  if(m=bind(row,"let @id=Location::START"))return assign("Location","Location.START");
  if(m=bind(row,"let @id=@bb.start_location()"))return assign("Location","start_location("+val("bb","BasicBlock")+")");
  if(m=bind(row,"let @id=@from.successor_within_block()"))return assign("Location",val("from","Location")+".successor_within_block()");
  if(m=bind(row,"let @id=@body.dominators()"))return assign("Dominators",val("body","BasicBlocks")+".dominators()");
  const neg=row[3]==="!";
  m=read(row,`assert!(${neg?"!":""}@from.@op(@to,@graph))`);
  const op=m.op[0];
  need(op==="strictly_dominates"||op==="dominates","untested location predicate "+op);
  return `assert(${neg?"!":""}${val("from","Location")}.${op}(${val("to","Location")},${val("graph","Dominators")}));`;
}

export function pointTests(tokens:Row,resolver:ResolveUse){
  if(!resolver.recordIndex||!["BasicBlocks","start_location","dominators","StatementKind","assert"].every(t=>tokens.includes(t)))return;
  const plan=implementationItems(tokens,["fn"],false);
  if(!plan||!plan.items.length)return;
  const imports=plan.groups.flat();
  const expected=new Set(["rustc_index::IndexVec","rustc_span::DUMMY_SP","crate::mir"]);
  for(const u of imports){
    const path=u.path.join("::");
    need(expected.delete(path)&&(u.glob?path==="crate::mir":u.path.at(-1)===u.local&&path!=="crate::mir"),"location test import "+path);
  }
  need(!expected.size,"missing location test imports");
  const index=resolver.recordIndex(),p=pointInputs(index);
  const reserved=new Set(("IndexVec DUMMY_SP BasicBlocks SourceInfo Location BasicBlockData start_location Statement "+
    "Terminator TerminatorKind StatementKind BasicBlock assert Object").split(" "));
  const out=[...plan.notes(plan.items[0].at+1),`import {IndexVec} from "${p.graph}";
import {DUMMY_SP} from "@rc2ts/token-compat";
import {BasicBlocks} from "${p.blocks}";
import {SourceInfo,Location,BasicBlockData,start_location} from "${p.location}";
import {Statement} from "${p.statement}";
import {Terminator,TerminatorKind} from "${p.terminator}";
import {StatementKind,block as BasicBlock,assert} from "${p.inputs}";`],calls:Row=[];
  for(const item of plan.items){
    const h=read(item.d.row,"#[test]fn @name()@@body"),name=typeName(h.name[0]);
    need(!reserved.has(name),"duplicate test name");reserved.add(name);
    const body=inside(h.body),vars=new Map<string,Kind>();
    let cursor=item.at+item.d.row.length-h.body.length+1;
    need(body.at(-1)===";","missing test terminator");
    out.push("",...plan.notes(cursor),"export function "+name+"(){");
    for(const row of parts(body,";")){
      cursor+=row.length+1;
      out.push("    "+step(row,vars,reserved),...plan.notes(cursor+1).map(t=>"    "+t));
    }
    out.push("}");
    calls.push(name+"();");
  }
  return out.concat(...plan.notes(Infinity),"if(import.meta.main){",...calls.map(t=>"    "+t),"}","").join("\n");
}
