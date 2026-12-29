import {implementationItems} from "./associated-impl-syntax";
import {sameBinding} from "./input-shapes";
import {attributeComment} from "./item-attributes";
import {verifyEvent} from "./linked-schema";
import type {Row} from "./item-syntax";
import {patchEnv} from "./patch-env";
import {mergeRule,operations} from "./patch-methods";
import {indent,stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {attributes,type RecordIndex,type RecordScope} from "./record-index";
import {shape,requireShape,type Capture} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {need} from "./traversal-model";

const fields=[
  ["map","private @map = new Map<BasicBlock, Cell<TerminatorKind<$@life>>>();"],
  ["nops","private @nops: Vec<Location> = [];"],
  ["blocks","private @blocks: Vec<BasicBlockData<$@life>> = [];"],
  ["inserts","private @inserts: Vec<{loc:Location,s:StatementKind<$@life>}> = [];"],
  ["locals","private @locals: Vec<LocalDecl<$@life>> = [];"],
  ["resume","private _@resume: Option<BasicBlock> = None;"],
  ["clean","private _@clean: Option<BasicBlock> = None;"],
  ["dead","private _@dead: Option<BasicBlock> = None;"],
  ["terminate","private _@terminate: Option<[BasicBlock, UnwindTerminateReason]> = None;"],
  ["spanOf","readonly #@spanOf: Span;"],
  ["localBase","private @localBase: usize;"],
  ["blockBase","private @blockBase: usize;"],
];

function render(code:string,a:Capture,traces:string[]=[]){
  return code.replace(/@(\w+)|#(\d+)/g,(_,name,n)=>{
    if(n!==undefined){
      need(n<traces.length,"unbound trace message");
      return traces[n];
    }
    need(Object.hasOwn(a,name),"unbound patch name "+name);
    return name==="create"?memberName(a[name]):typeName(a[name]);
  });
}

function traceMessages(scope:RecordScope,row:Row){
  const messages:string[]=[];
  for(let i=0;i<row.length-2;i++)if(row[i]==="debug"&&row[i+1]==="!"&&row[i+2]==="("){
    const end=groupEnd(row,i+2),args=row.slice(i+3,end-1);
    const msg=stringToken(args[0]);
    need(msg!==undefined,"expected a trace format string");
    verifyEvent(scope,"debug",args);
    row[i+3]="trace"+messages.length;
    messages.push(JSON.stringify(msg));
    i=end-1;
  }
  return messages;
}

export function patchQueue(tokens:Row,get:()=>RecordIndex,debug:boolean){
  if(!tokens.includes("UnwindTerminateReason")||!tokens.includes("as_mut_preserves_cfg")||!tokens.includes("make_nop"))return;
  const plan=implementationItems(tokens,["struct","impl","fn"]);
  if(!plan||plan.items.map(it=>it.kind).join()!=="struct,impl,fn")return;
  const [record,impl,merge]=plan.items;
  const a=shape(record.d.row,`pub(crate) struct @owner<'@life> {
    @map: FxHashMap<BasicBlock, TerminatorKind<'@life>>,
    @nops: Vec<Location>,
    @blocks: Vec<BasicBlockData<'@life>>,
    @inserts: Vec<(Location, StatementKind<'@life>)>,
    @locals: Vec<LocalDecl<'@life>>,
    @resume: Option<BasicBlock>,
    @clean: Option<BasicBlock>,
    @dead: Option<BasicBlock>,
    @terminate: Option<(BasicBlock, UnwindTerminateReason)>,
    @spanOf: Span,
    @localBase: usize,
    @blockBase: usize,
}`);
  if(!a)return;
  const ctx=get(),scope=ctx.scope;
  const trace=scope.macro(["tracing","instrument"]);
  need(trace?.name==="instrument"&&!trace.owner.local&&trace.owner.id==="tracing_attributes","trace attribute");
  const uses=plan.groups.flat(),imports=new Set(["FxHashMap","ThinVec","Idx","Ty","Span","debug"]);
  let glob=false;
  for(const u of uses){
    if(u.glob){
      const root=scope.find(["Body"]);
      need(!glob&&root&&sameBinding(scope.find([...u.path,"Body"]),root),"invalid MIR glob");
      glob=true;
    }else{
      const local=scope.find([u.local]);
      need(!u.selfImport&&u.path.at(-1)===u.local&&imports.delete(u.local)&&local&&sameBinding(scope.find(u.path),local),
        "unexpected queue dependency "+u.local);
    }
  }
  need(glob&&!imports.size,"missing queue dependencies");
  const row=impl.d.row,open=row.indexOf("{");
  requireShape(row.slice(0,open),"impl<'@life> @owner<'@life>",a);
  requireShape(merge.d.row,mergeRule.rs,a);

  const notes=(at:number)=>plan.notes(at);
  const pre=notes(record.at+1);
  const names=new Set<string>(),layout:Row=[];
  let fieldAt=record.d.row.indexOf("{")+1;
  for(const [slot,field] of fields){
    const name=a[slot];
    need(!names.has(name),"duplicate queue field");
    names.add(name);
    fieldAt=record.d.row.indexOf(name,fieldAt);
    need(fieldAt!==-1,"missing queue field");
    layout.push(...notes(record.at+fieldAt+1),render(field,a));
    fieldAt++;
  }
  layout.push(...notes(impl.at+open+1));

  // Bind method names through both the declarations and calls. Locals stay
  // in each operation's scope and cannot leak into a sibling function.
  const known=new Set([...operations.map(it=>it.key),"merge"]);
  const pending=new Set(operations),seen=new Set<string>(),body:Row=[];
  for(let i=open+1;i<row.length-1;){
    const {attrs,end}=attributes(row,i),next=itemEnd(row,end);
    need(next>i&&next<row.length,"expected a patch method");
    const part=row.slice(i,next),traces=traceMessages(scope,part);
    let found=false;
    for(const rule of pending){
      const m=shape(part,rule.rs,{...a});
      if(!m)continue;
      const locals=new Set<string>();
      for(const [id,name] of Object.entries(m)){
        if(known.has(id))a[id]=name;
        if(!id.startsWith("var")&&!["info","cached","why","cell","pending"].includes(id))continue;
        need(!locals.has(name)&&!["self","exit","bound","compare","debug","instrument","assert"].includes(name),
          "shadowed queue variable "+name);
        locals.add(name);
      }
      const name=m[rule.key];
      need(!seen.has(name)&&name!=="constructor"&&name!=="prototype","duplicate patch method");
      seen.add(name);
      let ts=rule.ts;
      if(!debug)ts=ts.replace(/^ *debug_assert_eq\(.*\);\n/m,"");
      const comments=notes(impl.at+next);
      body.push("",...comments,...attrs.map(x=>attributeComment(["#","[",...x,"]"])),render(ts,m,traces));
      pending.delete(rule);
      found=true;break;
    }
    need(found,"unsupported patch method "+part.slice(0,8).join(" "));
    i=next;
  }
  need(!pending.size,"incomplete patch operations");
  const inputs=patchEnv(ctx);
  return [...pre,`import { Option, None, Some, Vec, Box, usize, bool, assert${debug?", debug_assert_eq":""} } from "@rc2ts/compat";
import { instrument, debug } from "@rc2ts/host";
import { Assignment, BasicBlock, Local, Statement, StatementKind, TerminatorKind, BasicBlockData, Body, LocalInfo, LocalDecl, Location, Place, Rvalue, SourceInfo, Ty, Span, UnwindTerminateReason, compare, Cell, bound, ThinVec } from "${inputs}";`,"",
    render("export class @owner<$@life> {",a),indent([...layout,...body].join("\n")),"}","",
    ...notes(Infinity),render(mergeRule.ts,a),""].join("\n");
}
